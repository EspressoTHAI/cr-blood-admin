using CrBloodBank.Api.Data;
using CrBloodBank.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace RBUAPI.Controllers
{
    /// <summary>
    /// ขั้นที่ 1 ด้วย QR ThaiD (กรมการปกครอง)
    /// - ใช้ได้เฉพาะคนที่มีบัญชี CRHRBU แล้ว (เทียบเลขประจำตัวประชาชนกับ users.national_id) และ Approved
    /// - ไม่สมัครสมาชิกผ่าน ThaiD
    /// - ผลยืนยันเก็บเป็น ProviderVerificationRecord (Method = "ThaiD") แล้วไปขั้นที่ 2 (Password / PIN) ตามปกติ
    /// </summary>
    [ApiController]
    [Route("api/thaid")]
    [EnableRateLimiting("provider-auth")]
    public class ThaiDAuthController : ControllerBase
    {
        private static readonly TimeSpan AuthRequestLifetime = TimeSpan.FromMinutes(10);
        private static readonly TimeSpan VerificationLifetime = TimeSpan.FromMinutes(10);

        private readonly ThaiDOidcService _thaiD;
        private readonly IMemoryCache _cache;
        private readonly AppDbContext _context;
        private readonly AuthSecurityService _authSecurity;
        private readonly IConfiguration _configuration;
        private readonly ILogger<ThaiDAuthController> _logger;

        public ThaiDAuthController(
            ThaiDOidcService thaiD,
            IMemoryCache cache,
            AppDbContext context,
            AuthSecurityService authSecurity,
            IConfiguration configuration,
            ILogger<ThaiDAuthController> logger)
        {
            _thaiD = thaiD;
            _cache = cache;
            _context = context;
            _authSecurity = authSecurity;
            _configuration = configuration;
            _logger = logger;
        }

        private sealed record ThaiDAuthRequest(string Nonce, string CodeVerifier, DateTime CreatedAtUtc);

        // หน้าบ้านใช้ตัดสินใจว่าจะแสดงปุ่ม "สแกน QR ด้วยแอป ThaiD" หรือไม่
        [HttpGet("config")]
        public IActionResult GetConfig() => Ok(new { enabled = _thaiD.IsConfigured });

        [HttpGet("login")]
        public async Task<IActionResult> Login(CancellationToken ct)
        {
            if (!_thaiD.IsConfigured)
            {
                return RedirectToLogin("thaid_disabled", "ยังไม่เปิดใช้งานการยืนยันตัวตนด้วย ThaiD");
            }

            var state = ThaiDOidcService.CreateRandomToken();
            var nonce = ThaiDOidcService.CreateRandomToken();
            var codeVerifier = ThaiDOidcService.CreateRandomToken(48);

            try
            {
                var authorizeUrl = await _thaiD.BuildAuthorizeUrlAsync(state, nonce, codeVerifier, ct);
                _cache.Set(StateKey(state), new ThaiDAuthRequest(nonce, codeVerifier, DateTime.UtcNow), AuthRequestLifetime);
                return Redirect(authorizeUrl);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "เปิดหน้ายืนยันตัวตน ThaiD ไม่สำเร็จ (ตรวจ ThaiD:DiscoveryUrl / เครือข่าย)");
                return RedirectToLogin("thaid_failed", "เชื่อมต่อ ThaiD ไม่สำเร็จ กรุณาลองใหม่");
            }
        }

        [HttpGet("callback")]
        public async Task<IActionResult> Callback(
            [FromQuery] string? code,
            [FromQuery] string? state,
            [FromQuery] string? error,
            CancellationToken ct)
        {
            if (!_thaiD.IsConfigured)
            {
                return RedirectToLogin("thaid_disabled", "ยังไม่เปิดใช้งานการยืนยันตัวตนด้วย ThaiD");
            }

            // state ใช้ได้ครั้งเดียว: ดึงแล้วลบทันที (กันการนำ callback เดิมมาใช้ซ้ำ)
            if (string.IsNullOrWhiteSpace(state) ||
                !_cache.TryGetValue<ThaiDAuthRequest>(StateKey(state), out var authRequest) ||
                authRequest == null)
            {
                await _authSecurity.AuditAsync(HttpContext, null, "ThaiD", null, false, "thaid_invalid_state");
                return RedirectToLogin("invalid_state", "คำขอยืนยันตัวตนหมดอายุหรือไม่ถูกต้อง กรุณาลองใหม่");
            }
            _cache.Remove(StateKey(state));

            if (!string.IsNullOrWhiteSpace(error))
            {
                _logger.LogInformation("ThaiD ส่งกลับมาพร้อม error {Error}", error);
                return RedirectToLogin("thaid_cancelled", "ยกเลิกหรือไม่ได้ยืนยันตัวตนในแอป ThaiD");
            }

            if (string.IsNullOrWhiteSpace(code))
            {
                return RedirectToLogin("thaid_failed", "ไม่ได้รับรหัสยืนยันจาก ThaiD");
            }

            ThaiDIdentityResult identity;
            try
            {
                identity = await _thaiD.CompleteAsync(code, authRequest.Nonce, authRequest.CodeVerifier, ct);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "เกิดข้อผิดพลาดระหว่างแลก token กับ ThaiD");
                return RedirectToLogin("thaid_failed", "ยืนยันตัวตนด้วย ThaiD ไม่สำเร็จ กรุณาลองใหม่");
            }

            if (!identity.Success)
            {
                await _authSecurity.AuditAsync(HttpContext, null, "ThaiD", null, false, $"thaid_{identity.Error}");
                return RedirectToLogin("thaid_failed", "ยืนยันตัวตนด้วย ThaiD ไม่สำเร็จ กรุณาลองใหม่");
            }

            // เทียบเลขประจำตัวประชาชนกับบัญชีที่มีอยู่ (ไม่บันทึกเลขลง log)
            var user = await _context.Users.AsNoTracking()
                .Where(u => u.NationId == identity.Pid)
                .Select(u => new { u.Id, u.FirstName, u.LastName, u.ApprovalStatus })
                .FirstOrDefaultAsync(ct);

            if (user == null)
            {
                await _authSecurity.AuditAsync(HttpContext, null, "ThaiD", null, false, "thaid_no_account");
                return RedirectToLogin("thaid_no_account", "ไม่พบบัญชี CRHRBU ที่ตรงกับเลขประจำตัวประชาชนนี้");
            }

            if (string.Equals(user.ApprovalStatus, "Pending", StringComparison.OrdinalIgnoreCase))
            {
                await _authSecurity.AuditAsync(HttpContext, user.Id, "ThaiD", null, false, "pending_approval");
                return RedirectToLogin("pending_approval", "บัญชีของคุณกำลังรอผู้ดูแลระบบอนุมัติ");
            }

            if (string.Equals(user.ApprovalStatus, "Rejected", StringComparison.OrdinalIgnoreCase))
            {
                await _authSecurity.AuditAsync(HttpContext, user.Id, "ThaiD", null, false, "account_rejected");
                return RedirectToLogin("account_rejected", "บัญชีของคุณไม่ได้รับการอนุมัติ");
            }

            if (!string.Equals(user.ApprovalStatus, "Approved", StringComparison.OrdinalIgnoreCase))
            {
                await _authSecurity.AuditAsync(HttpContext, user.Id, "ThaiD", null, false, "account_not_approved");
                return RedirectToLogin("account_not_approved", "บัญชีของคุณยังไม่ได้รับอนุมัติ");
            }

            var displayName = $"{user.FirstName} {user.LastName}".Trim();
            if (string.IsNullOrWhiteSpace(displayName)) displayName = identity.DisplayName;

            var verificationId = Guid.NewGuid().ToString("N");
            _cache.Set(
                $"provider_verification_{verificationId}",
                new ProviderVerificationRecord
                {
                    Verified = true,
                    VerifiedAtUtc = DateTime.UtcNow,
                    IsNewUser = false,
                    UserId = user.Id,
                    Method = "ThaiD",
                    DisplayName = displayName
                },
                VerificationLifetime);

            _logger.LogInformation("ThaiD ยืนยันตัวตนสำเร็จ | UserId: {UserId}", user.Id);

            var loginUrl = FrontendUrl;
            if (string.IsNullOrWhiteSpace(loginUrl))
            {
                return Ok(new { verified = true, verificationId, displayName, isNewUser = false });
            }

            return Redirect($"{loginUrl.TrimEnd('/')}?provider_verification={Uri.EscapeDataString(verificationId)}");
        }

        private static string StateKey(string state) => $"thaid_auth_{state}";

        // ใช้ ThaiD:FrontendUrl ถ้ามี ไม่งั้นใช้ค่าเดียวกับ Provider
        private string? FrontendUrl =>
            string.IsNullOrWhiteSpace(_configuration["ThaiD:FrontendUrl"])
                ? _configuration["ProviderAuth:FrontendUrl"]
                : _configuration["ThaiD:FrontendUrl"];

        private IActionResult RedirectToLogin(string error, string message)
        {
            var loginUrl = FrontendUrl;
            if (!string.IsNullOrWhiteSpace(loginUrl))
            {
                return Redirect($"{loginUrl.TrimEnd('/')}?error={Uri.EscapeDataString(error)}");
            }
            return BadRequest(new { code = error, message });
        }
    }
}
