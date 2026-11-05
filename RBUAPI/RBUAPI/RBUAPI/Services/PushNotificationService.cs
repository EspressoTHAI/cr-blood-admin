using System.Net;
using System.Text.Json;
using CrBloodBank.Api.Data;
using CrBloodBank.Api.Models;
using CrBloodBank.Api.Models.DTOs;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using WebPush;

namespace CrBloodBank.Api.Services
{
    public class PushNotificationService : IPushNotificationService
    {
        private readonly AppDbContext _context;
        private readonly VapidOptions _vapid;
        private readonly ILogger<PushNotificationService> _logger;
        private readonly IHttpClientFactory _httpClientFactory;

        // จำกัดเวลารอ Push Service ต่ออุปกรณ์ ไม่ให้คำขอ API ค้างนาน
        private static readonly TimeSpan PushTimeout = TimeSpan.FromSeconds(10);

        private enum SendOutcome
        {
            Sent,
            Gone,
            Failed
        }

        public PushNotificationService(
            AppDbContext context,
            IOptions<VapidOptions> vapidOptions,
            ILogger<PushNotificationService> logger,
            IHttpClientFactory httpClientFactory)
        {
            _context = context;
            _vapid = vapidOptions.Value;
            _logger = logger;
            _httpClientFactory = httpClientFactory;
        }

        public string GetPublicKey() => _vapid.PublicKey;

        public async Task SubscribeAsync(
            int userId,
            PushSubscribeRequest request,
            CancellationToken cancellationToken = default)
        {
            var endpoint = request.Endpoint?.Trim() ?? string.Empty;
            var p256dh = request.ResolveP256dh();
            var auth = request.ResolveAuth();

            if (string.IsNullOrWhiteSpace(endpoint) ||
                string.IsNullOrWhiteSpace(p256dh) ||
                string.IsNullOrWhiteSpace(auth))
            {
                throw new ArgumentException(
                    "ต้องระบุ endpoint, p256dh และ auth ของ Push Subscription");
            }

            var existing = await _context.PushSubscriptions
                .FirstOrDefaultAsync(
                    x => x.UserId == userId && x.Endpoint == endpoint,
                    cancellationToken);

            if (existing == null)
            {
                _context.PushSubscriptions.Add(new PushSubscriptionEntity
                {
                    UserId = userId,
                    Endpoint = endpoint,
                    P256dh = p256dh,
                    Auth = auth,
                    DeviceInfo = Truncate(request.ResolveDeviceInfo(), 255),
                    CreatedAt = DateTime.Now
                });
            }
            else
            {
                existing.P256dh = p256dh;
                existing.Auth = auth;
                existing.DeviceInfo = Truncate(request.ResolveDeviceInfo(), 255)
                    ?? existing.DeviceInfo;
            }

            // เครื่องหนึ่ง (endpoint เดียว) รับแจ้งเตือนได้แค่ผู้ใช้คนล่าสุด
            // ลบแถวของผู้ใช้อื่นที่ใช้ endpoint เดียวกันใน SaveChanges ครั้งเดียวกัน
            var otherUsersRows = await _context.PushSubscriptions
                .Where(x => x.Endpoint == endpoint && x.UserId != userId)
                .ToListAsync(cancellationToken);

            if (otherUsersRows.Count > 0)
            {
                _context.PushSubscriptions.RemoveRange(otherUsersRows);
            }

            await _context.SaveChangesAsync(cancellationToken);

            if (otherUsersRows.Count > 0)
            {
                _logger.LogInformation(
                    "ย้าย Push Subscription ของอุปกรณ์มาที่ผู้ใช้ล่าสุด | UserId: {UserId} | ลบของผู้ใช้อื่น: {Count} แถว",
                    userId,
                    otherUsersRows.Count);
            }
        }

        public async Task UnsubscribeAsync(
            int userId,
            string endpoint,
            CancellationToken cancellationToken = default)
        {
            if (string.IsNullOrWhiteSpace(endpoint))
            {
                throw new ArgumentException("ต้องระบุ endpoint ที่ต้องการยกเลิก");
            }

            var subscriptions = await _context.PushSubscriptions
                .Where(x => x.UserId == userId && x.Endpoint == endpoint.Trim())
                .ToListAsync(cancellationToken);

            if (subscriptions.Count == 0)
            {
                return;
            }

            _context.PushSubscriptions.RemoveRange(subscriptions);
            await _context.SaveChangesAsync(cancellationToken);
        }

        public async Task<int> SendToUserAsync(
            int userId,
            string title,
            string body,
            string? url = null,
            CancellationToken cancellationToken = default)
        {
            EnsureVapidConfigured();

            var subscriptions = await _context.PushSubscriptions
                .Where(x => x.UserId == userId)
                .ToListAsync(cancellationToken);

            if (subscriptions.Count == 0)
            {
                return 0;
            }

            var payload = JsonSerializer.Serialize(new
            {
                title,
                body,
                url,
                data = new { url }
            });

            var vapidDetails = new VapidDetails(
                NormalizeSubject(_vapid.Subject),
                _vapid.PublicKey,
                _vapid.PrivateKey);

            // HttpClient จาก Factory (Program.cs มี AddHttpClient()) พร้อม Timeout 10 วินาที
            var httpClient = _httpClientFactory.CreateClient(nameof(PushNotificationService));
            httpClient.Timeout = PushTimeout;

            using var client = new WebPushClient(httpClient);

            // ส่งทุกอุปกรณ์พร้อมกัน แต่ละอุปกรณ์ดัก error ของตัวเอง
            // ระหว่างส่งไม่แตะ DbContext เพราะ DbContext ไม่รองรับการใช้งานพร้อมกัน
            var results = await Task.WhenAll(subscriptions.Select(async subscription =>
                (Subscription: subscription,
                 Outcome: await SendToDeviceAsync(client, subscription, payload, vapidDetails, userId))));

            var sent = results.Count(r => r.Outcome == SendOutcome.Sent);
            var stale = results
                .Where(r => r.Outcome == SendOutcome.Gone)
                .Select(r => r.Subscription)
                .ToList();

            if (stale.Count > 0)
            {
                try
                {
                    _context.PushSubscriptions.RemoveRange(stale);
                    await _context.SaveChangesAsync(CancellationToken.None);
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(
                        ex,
                        "ลบ Push Subscription ที่หมดอายุไม่สำเร็จ | UserId: {UserId} | จำนวน: {Count}",
                        userId,
                        stale.Count);

                    // ไม่ให้ entity ที่ค้างสถานะ Deleted ไปปนกับ SaveChanges ถัดไปของคำขอเดียวกัน
                    foreach (var entity in stale)
                    {
                        var entry = _context.Entry(entity);
                        if (entry.State == EntityState.Deleted)
                        {
                            entry.State = EntityState.Detached;
                        }
                    }
                }
            }

            return sent;
        }

        /// <summary>
        /// ส่ง Push ไปอุปกรณ์เดียว ห้าม throw ออกไป (ผลลัพธ์บอกด้วย SendOutcome)
        /// ใช้ CancellationToken.None ให้แจ้งเตือนไปถึงแม้ผู้ใช้ปิดหน้าเว็บ เวลารอถูกจำกัดด้วย HttpClient.Timeout
        /// </summary>
        private async Task<SendOutcome> SendToDeviceAsync(
            WebPushClient client,
            PushSubscriptionEntity subscription,
            string payload,
            VapidDetails vapidDetails,
            int userId)
        {
            try
            {
                var pushSubscription = new PushSubscription(
                    subscription.Endpoint,
                    subscription.P256dh,
                    subscription.Auth);

                await client.SendNotificationAsync(
                    pushSubscription,
                    payload,
                    vapidDetails,
                    CancellationToken.None);

                return SendOutcome.Sent;
            }
            catch (WebPushException ex) when (IsGone(ex))
            {
                _logger.LogInformation(
                    "ลบ Push Subscription ที่หมดอายุ | UserId: {UserId} | SubscriptionId: {SubscriptionId} | Status: {Status}",
                    userId,
                    subscription.Id,
                    (int)ex.StatusCode);

                return SendOutcome.Gone;
            }
            catch (WebPushException ex) when (IsVapidMismatch(ex))
            {
                // ไม่ลบ Subscription: อาจตั้งค่า VAPID ผิดชั่วคราว แก้ค่าแล้วจะกลับมาส่งได้
                _logger.LogWarning(
                    "ส่ง Web Push ไม่สำเร็จ: VAPID key ไม่ตรงกับตอนสมัคร | UserId: {UserId} | SubscriptionId: {SubscriptionId} | Status: {Status}",
                    userId,
                    subscription.Id,
                    (int)ex.StatusCode);

                return SendOutcome.Failed;
            }
            catch (WebPushException ex)
            {
                _logger.LogWarning(
                    "ส่ง Web Push ไม่สำเร็จ | UserId: {UserId} | SubscriptionId: {SubscriptionId} | Status: {Status} | {Message}",
                    userId,
                    subscription.Id,
                    (int)ex.StatusCode,
                    ex.Message);

                return SendOutcome.Failed;
            }
            catch (OperationCanceledException)
            {
                // HttpClient.Timeout หมดเวลา (TaskCanceledException)
                _logger.LogWarning(
                    "ส่ง Web Push หมดเวลา ({TimeoutSeconds} วินาที) | UserId: {UserId} | SubscriptionId: {SubscriptionId}",
                    PushTimeout.TotalSeconds,
                    userId,
                    subscription.Id);

                return SendOutcome.Failed;
            }
            catch (HttpRequestException ex)
            {
                _logger.LogWarning(
                    "เชื่อมต่อ Push Service ไม่ได้ | UserId: {UserId} | SubscriptionId: {SubscriptionId} | {Message}",
                    userId,
                    subscription.Id,
                    ex.Message);

                return SendOutcome.Failed;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(
                    ex,
                    "ส่ง Web Push ไม่สำเร็จ | UserId: {UserId} | SubscriptionId: {SubscriptionId}",
                    userId,
                    subscription.Id);

                return SendOutcome.Failed;
            }
        }

        private void EnsureVapidConfigured()
        {
            if (string.IsNullOrWhiteSpace(_vapid.PublicKey) ||
                string.IsNullOrWhiteSpace(_vapid.PrivateKey) ||
                string.IsNullOrWhiteSpace(_vapid.Subject) ||
                _vapid.PublicKey.StartsWith("REPLACE_", StringComparison.Ordinal))
            {
                throw new InvalidOperationException(
                    "ยังไม่ได้ตั้งค่า Vapid:PublicKey, Vapid:PrivateKey และ Vapid:Subject ใน Configuration");
            }
        }

        private static string NormalizeSubject(string subject)
        {
            var value = subject.Trim();
            if (value.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase) ||
                value.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            {
                return value;
            }

            return $"mailto:{value}";
        }

        private static bool IsGone(WebPushException ex)
        {
            return ex.StatusCode is HttpStatusCode.NotFound
                or HttpStatusCode.Gone;
        }

        private static bool IsVapidMismatch(WebPushException ex)
        {
            return ex.StatusCode is HttpStatusCode.Unauthorized
                or HttpStatusCode.Forbidden;
        }

        private static string? Truncate(string? value, int maxLength)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                return null;
            }

            var trimmed = value.Trim();
            return trimmed.Length <= maxLength
                ? trimmed
                : trimmed[..maxLength];
        }
    }
}
