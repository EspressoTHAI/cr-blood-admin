using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using CrBloodBank.Api.Data;
using CrBloodBank.Api.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace CrBloodBank.Api.Services
{
    // ============================================================
    // แจ้งเตือนระบบส่งต่อผู้ป่วยเติมเลือด (Patient Refill)
    // - สร้าง Notification ในระบบ (กระดิ่ง) + ส่ง Web Push (PWA)
    // - ข้อความ Push ไม่มีชื่อ/HN/เลขบัตร/ข้อมูลผู้ป่วย (แสดงบนหน้าจอล็อกได้)
    // - กันการแจ้งซ้ำด้วยตาราง notifications (ReferenceType = PatientRefill + ReferenceId + Type)
    // - ไม่เปลี่ยน Status / Stock / Flow ของ Patient Refill
    // - ข้อผิดพลาดของ Push ไม่ทำให้งานหลักล้ม
    // ============================================================
    public class PatientRefillAlertService
    {
        public const string TypeNew = "PatientRefillNew";
        public const string TypeDueSoon = "PickupDeadlineSoon";
        public const string TypeDueToday = "PickupDeadlineToday";
        public const string TypeOverdue = "PickupOverdue";

        // แจ้ง "เลยกำหนด" เฉพาะรายการที่เลยกำหนดไม่เกินกี่วัน (กันแจ้งรายการเก่าค้างจำนวนมากตอนเริ่มใช้งาน)
        private const int OverdueLookbackDays = 7;
        private const string PushUrl = "./";

        private readonly AppDbContext _context;
        private readonly IPushNotificationService _push;
        private readonly ILogger<PatientRefillAlertService> _logger;

        public PatientRefillAlertService(
            AppDbContext context,
            IPushNotificationService push,
            ILogger<PatientRefillAlertService> logger)
        {
            _context = context;
            _push = push;
            _logger = logger;
        }

        // แจ้งโรงพยาบาลปลายทางว่ามีรายการส่งต่อผู้ป่วยมาเติมเลือดใหม่
        public async Task NotifyNewRefillAsync(RBUAPI.Models.PatientRefill refill, CancellationToken ct = default)
        {
            try
            {
                if (refill == null || refill.DestinationHospitalId <= 0) return;

                var userIds = await _context.Users.AsNoTracking()
                    .Where(u => u.HospitalId == refill.DestinationHospitalId)
                    .Select(u => u.Id)
                    .ToListAsync(ct);
                if (userIds.Count == 0) return;

                const string title = "🩸 มีรายการส่งต่อผู้ป่วยมาเติมเลือด";
                var message = $"มีรายการส่งต่อผู้ป่วยมาเติมเลือดใหม่ (รายการ #{refill.Id}) กรุณาเข้าเมนูส่งต่อผู้ป่วยเติมเลือดเพื่อรับทราบ";

                foreach (var userId in userIds)
                    _context.Notifications.Add(NewNotification(userId, refill.Id, TypeNew, title, message));
                await _context.SaveChangesAsync(ct);

                await SendPushAsync(userIds, title,
                    "มีรายการส่งต่อผู้ป่วยมาเติมเลือดใหม่ กรุณาเข้าสู่ระบบ CRHRBU เพื่อรับทราบ", ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Patient refill alert: แจ้งรายการส่งต่อใหม่ไม่สำเร็จ | RefillId: {RefillId}", refill?.Id);
            }
        }

        // ตรวจรายการที่ใกล้ถึงกำหนด / ถึงกำหนดวันนี้ / เลยกำหนดรับเลือด แล้วแจ้งเตือน
        // hospitalId = null ตรวจทุกโรงพยาบาล (ใช้จาก Background Service)
        public async Task<int> CheckPickupDeadlinesAsync(int? hospitalId = null, CancellationToken ct = default)
        {
            var today = DateTime.Today;
            var dueSoonLimit = today.AddDays(2);
            var overdueFrom = today.AddDays(-OverdueLookbackDays);

            var query = _context.PatientRefills
                .Where(r => (r.Status == "Pending" || r.Status == "Acknowledged")
                    && r.DestinationHospitalId > 0
                    && r.PickupEndDate.Date >= overdueFrom
                    && r.PickupEndDate.Date <= dueSoonLimit);
            if (hospitalId.HasValue)
            {
                if (hospitalId.Value <= 0) return 0;
                query = query.Where(r => r.DestinationHospitalId == hospitalId.Value);
            }

            var refills = await query.OrderBy(r => r.PickupEndDate).ToListAsync(ct);
            if (refills.Count == 0) return 0;

            var refillIds = refills.Select(r => r.Id).ToList();
            var alreadyNotified = (await _context.Notifications.AsNoTracking()
                    .Where(n => n.ReferenceType == "PatientRefill"
                        && n.ReferenceId.HasValue
                        && refillIds.Contains(n.ReferenceId.Value)
                        && (n.Type == TypeDueSoon || n.Type == TypeDueToday || n.Type == TypeOverdue))
                    .Select(n => new { RefillId = n.ReferenceId!.Value, n.Type })
                    .Distinct()
                    .ToListAsync(ct))
                .Select(x => $"{x.RefillId}|{x.Type}")
                .ToHashSet();

            var hospitalIds = refills.Select(r => r.DestinationHospitalId).Distinct().ToList();
            var usersByHospital = (await _context.Users.AsNoTracking()
                    .Where(u => u.HospitalId.HasValue && hospitalIds.Contains(u.HospitalId.Value))
                    .Select(u => new { u.Id, HospitalId = u.HospitalId!.Value })
                    .ToListAsync(ct))
                .GroupBy(u => u.HospitalId)
                .ToDictionary(g => g.Key, g => g.Select(u => u.Id).ToList());

            List<int>? hubAdminIds = null;
            async Task<List<int>> HubAdminIdsAsync() =>
                hubAdminIds ??= await _context.Users.AsNoTracking()
                    .Where(u => u.Role == "HUB_ADMIN")
                    .Select(u => u.Id)
                    .ToListAsync(ct);

            // จำนวนรายการต่อ (ผู้ใช้, ประเภทเหตุการณ์) เพื่อรวม Push เป็นข้อความเดียว
            var pushCounts = new Dictionary<(int UserId, string Type), int>();
            var latestDueDate = new Dictionary<int, DateTime>();
            int createdCount = 0;

            foreach (var refill in refills)
            {
                var endDate = refill.PickupEndDate.Date;
                int daysLeft = (endDate - today).Days;
                string eventType = daysLeft < 0 ? TypeOverdue : daysLeft == 0 ? TypeDueToday : TypeDueSoon;
                if (alreadyNotified.Contains($"{refill.Id}|{eventType}")) continue;

                var recipients = usersByHospital.TryGetValue(refill.DestinationHospitalId, out var ids)
                    ? new List<int>(ids)
                    : new List<int>();
                if (eventType == TypeOverdue)
                    recipients.AddRange(await HubAdminIdsAsync());
                recipients = recipients.Distinct().ToList();
                if (recipients.Count == 0) continue;

                // ข้อความในกระดิ่งคงรูปแบบเดิมของระบบ (แสดงในระบบหลัง login เท่านั้น)
                string title;
                string message;
                if (eventType == TypeOverdue)
                {
                    title = "🚨 มีเลือดของผู้ป่วยยังไม่ได้ไปรับ";
                    message = $"รายการเติมเลือด #{refill.Id} สำหรับผู้ป่วย {refill.PatientName} เลยกำหนดรับเลือดแล้ว (กำหนดรับถึง {refill.PickupEndDate:dd/MM/yyyy}) กรุณาตรวจสอบ";
                }
                else if (eventType == TypeDueToday)
                {
                    title = "🚨 วันนี้วันสุดท้ายที่รับเลือด";
                    message = $"รายการเติมเลือด #{refill.Id} สำหรับผู้ป่วย {refill.PatientName} ถึงกำหนดรับเลือดวันนี้ ({refill.PickupEndDate:dd/MM/yyyy}) กรุณามารับเลือดโดยเร็ว";
                }
                else
                {
                    title = "⏰ ใกล้ถึงกำหนดรับเลือด";
                    message = $"รายการเติมเลือด #{refill.Id} สำหรับผู้ป่วย {refill.PatientName} เหลือ {daysLeft} วัน (รับได้ถึง {refill.PickupEndDate:dd/MM/yyyy}) กรุณาเตรียมมารับเลือด";
                }

                foreach (var userId in recipients)
                {
                    _context.Notifications.Add(NewNotification(userId, refill.Id, eventType, title, message));
                    createdCount++;
                    var key = (userId, eventType);
                    pushCounts[key] = pushCounts.GetValueOrDefault(key) + 1;
                }
                alreadyNotified.Add($"{refill.Id}|{eventType}");
                if (eventType == TypeDueSoon)
                    latestDueDate[refill.Id] = endDate;
            }

            if (createdCount == 0) return 0;
            await _context.SaveChangesAsync(ct);

            // Push: ไม่มีข้อมูลผู้ป่วย รวมเป็น 1 ข้อความต่อผู้ใช้ต่อประเภทเหตุการณ์
            foreach (var group in pushCounts.GroupBy(p => p.Key.Type))
            {
                foreach (var countGroup in group.GroupBy(p => p.Value))
                {
                    int count = countGroup.Key;
                    var userIds = countGroup.Select(p => p.Key.UserId).ToList();
                    var (pushTitle, pushBody) = group.Key switch
                    {
                        TypeOverdue => ("🚨 มีเลือดของผู้ป่วยยังไม่ได้ไปรับ",
                            $"มีรายการเติมเลือดเลยกำหนดรับแล้ว {count} รายการ กรุณาตรวจสอบในระบบ CRHRBU"),
                        TypeDueToday => ("🚨 วันนี้วันสุดท้ายที่รับเลือด",
                            $"มีรายการเติมเลือดถึงกำหนดรับวันนี้ {count} รายการ กรุณาเข้าสู่ระบบ CRHRBU เพื่อตรวจสอบ"),
                        _ => ("⏰ มีเลือดของผู้ป่วยรอรับ",
                            $"มีรายการเติมเลือดใกล้ถึงกำหนดรับ {count} รายการ กรุณาเข้าสู่ระบบ CRHRBU เพื่อตรวจสอบ")
                    };
                    await SendPushAsync(userIds, pushTitle, pushBody, ct);
                }
            }

            return createdCount;
        }

        private static Notification NewNotification(int userId, int refillId, string type, string title, string message) =>
            new Notification
            {
                UserId = userId,
                ReferenceType = "PatientRefill",
                ReferenceId = refillId,
                Title = title,
                Message = message,
                Type = type,
                IsRead = false,
                CreatedAt = DateTime.Now
            };

        private async Task SendPushAsync(IEnumerable<int> userIds, string title, string body, CancellationToken ct)
        {
            foreach (var userId in userIds.Distinct())
            {
                try
                {
                    await _push.SendToUserAsync(userId, title, body, PushUrl, ct);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "Patient refill push ส่งไม่สำเร็จ | UserId: {UserId}", userId);
                }
            }
        }
    }
}
