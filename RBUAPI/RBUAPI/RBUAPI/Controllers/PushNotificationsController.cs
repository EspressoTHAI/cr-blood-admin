using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using CrBloodBank.Api.Models.DTOs;
using CrBloodBank.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace CrBloodBank.Api.Controllers
{
    [ApiController]
    [Route("api/push")]
    [Authorize]
    public class PushNotificationsController : ControllerBase
    {
        private readonly IPushNotificationService _pushNotificationService;
        private readonly ILogger<PushNotificationsController> _logger;

        public PushNotificationsController(
            IPushNotificationService pushNotificationService,
            ILogger<PushNotificationsController> logger)
        {
            _pushNotificationService = pushNotificationService;
            _logger = logger;
        }

        [AllowAnonymous]
        [HttpGet("vapid-public-key")]
        public IActionResult GetVapidPublicKey()
        {
            var publicKey = _pushNotificationService.GetPublicKey();
            if (string.IsNullOrWhiteSpace(publicKey) ||
                publicKey.StartsWith("REPLACE_", StringComparison.Ordinal))
            {
                return StatusCode(StatusCodes.Status503ServiceUnavailable, new
                {
                    message = "ยังไม่ได้ตั้งค่า VAPID Public Key"
                });
            }

            return Ok(new { publicKey });
        }

        [HttpPost("subscribe")]
        public async Task<IActionResult> Subscribe(
            [FromBody] PushSubscribeRequest request,
            CancellationToken cancellationToken)
        {
            var userId = ResolveUserId(request.UserId);
            if (userId == null)
            {
                return Unauthorized(new { message = "ไม่พบผู้ใช้จาก Token" });
            }

            try
            {
                await _pushNotificationService.SubscribeAsync(
                    userId.Value,
                    request,
                    cancellationToken);
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }

            return Ok(new { message = "บันทึก Push Subscription แล้ว" });
        }

        [HttpPost("unsubscribe")]
        public async Task<IActionResult> Unsubscribe(
            [FromBody] PushUnsubscribeRequest request,
            CancellationToken cancellationToken)
        {
            var userId = ResolveUserId(request.UserId);
            if (userId == null)
            {
                return Unauthorized(new { message = "ไม่พบผู้ใช้จาก Token" });
            }

            try
            {
                await _pushNotificationService.UnsubscribeAsync(
                    userId.Value,
                    request.Endpoint,
                    cancellationToken);
            }
            catch (ArgumentException ex)
            {
                return BadRequest(new { message = ex.Message });
            }

            return Ok(new { message = "ยกเลิก Push Subscription แล้ว" });
        }

        [HttpPost("send-test")]
        public async Task<IActionResult> SendTest(
            [FromBody] PushSendTestRequest? request,
            CancellationToken cancellationToken)
        {
            var userId = ResolveUserId(request?.UserId);
            if (userId == null)
            {
                return Unauthorized(new { message = "ไม่พบผู้ใช้จาก Token" });
            }

            try
            {
                var sent = await _pushNotificationService.SendToUserAsync(
                    userId.Value,
                    string.IsNullOrWhiteSpace(request?.Title) ? "CRHRBU" : request.Title,
                    string.IsNullOrWhiteSpace(request?.Body)
                        ? "ทดสอบ Web Push Notification"
                        : request.Body,
                    request?.Url,
                    cancellationToken);

                return Ok(new
                {
                    message = sent == 0
                        ? "ยังไม่มีอุปกรณ์ที่สมัครรับ Push ของผู้ใช้นี้"
                        : $"ส่งข้อความทดสอบไปแล้ว {sent} อุปกรณ์",
                    sent
                });
            }
            catch (InvalidOperationException ex)
            {
                _logger.LogWarning(ex, "ส่ง Push ทดสอบไม่สำเร็จเพราะยังไม่ได้ตั้งค่า VAPID");
                return StatusCode(StatusCodes.Status503ServiceUnavailable, new
                {
                    message = ex.Message
                });
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                return StatusCode(StatusCodes.Status499ClientClosedRequest, new
                {
                    message = "คำขอถูกยกเลิก"
                });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "ส่ง Push ทดสอบไม่สำเร็จ | UserId: {UserId}", userId);
                return StatusCode(StatusCodes.Status502BadGateway, new
                {
                    message = "ส่ง Push ทดสอบไม่สำเร็จ กรุณาตรวจสอบ Log ของ API"
                });
            }
        }

        private int? ResolveUserId(int? requestedUserId)
        {
            var value = User.FindFirstValue(ClaimTypes.NameIdentifier)
                        ?? User.FindFirstValue(JwtRegisteredClaimNames.Sub);

            if (!int.TryParse(value, out var currentUserId))
            {
                return null;
            }

            if (requestedUserId.HasValue &&
                requestedUserId.Value != currentUserId &&
                !User.IsInRole("HUB_ADMIN"))
            {
                return currentUserId;
            }

            return requestedUserId ?? currentUserId;
        }
    }
}
