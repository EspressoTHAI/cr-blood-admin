using System.Security.Claims;
using CrBloodBank.Api.Data;
using CrBloodBank.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace CrBloodBank.Api.Controllers;

/// <summary>
/// ตั้ง / เปลี่ยน / ยกเลิก PIN 6 หลัก สำหรับการเข้าสู่ระบบขั้นที่ 2
/// (ขั้นที่ 1 ยังบังคับทุกครั้ง PIN ใช้แทน Username + Password เท่านั้น)
/// </summary>
[ApiController]
[Route("api/auth/pin")]
[Authorize]
public class AuthPinController : ControllerBase
{
    private readonly AppDbContext _context;
    private readonly AuthSecurityService _authSecurity;
    private readonly ILogger<AuthPinController> _logger;

    public AuthPinController(
        AppDbContext context,
        AuthSecurityService authSecurity,
        ILogger<AuthPinController> logger)
    {
        _context = context;
        _authSecurity = authSecurity;
        _logger = logger;
    }

    public class SetPinDto
    {
        public string CurrentPassword { get; set; } = string.Empty;
        public string Pin { get; set; } = string.Empty;
    }

    [HttpGet("status")]
    public async Task<IActionResult> GetStatus()
    {
        if (!TryGetCurrentUserId(out var userId)) return Unauthorized(new { message = "Invalid session." });

        var hasPin = await _authSecurity.HasPinAsync(userId);
        return Ok(new
        {
            available = hasPin != null, // false = ยังไม่ได้รัน Scripts/004_create_auth_pins.sql
            hasPin = hasPin == true
        });
    }

    // ตั้งหรือเปลี่ยน PIN: ต้องมี JWT + ยืนยันรหัสผ่านปัจจุบัน
    [HttpPut]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> SetPin([FromBody] SetPinDto dto)
    {
        if (!TryGetCurrentUserId(out var userId)) return Unauthorized(new { message = "Invalid session." });

        if (dto == null || string.IsNullOrEmpty(dto.CurrentPassword))
        {
            return BadRequest(new { message = "กรุณากรอกรหัสผ่านปัจจุบัน" });
        }

        var pinError = AuthSecurityService.ValidatePin(dto.Pin?.Trim());
        if (pinError != null) return BadRequest(new { message = pinError });

        var lockedUntil = await _authSecurity.GetLockedUntilAsync(userId);
        if (lockedUntil.HasValue)
        {
            return StatusCode(StatusCodes.Status423Locked, new
            {
                code = "locked",
                message = "ใส่รหัสผ่าน/PIN ผิดหลายครั้ง กรุณารอสักครู่แล้วลองใหม่"
            });
        }

        // เปรียบเทียบใน DB แบบเดียวกับการล็อกอิน (รหัสผ่านเดิมยังเก็บแบบเดิม)
        var passwordOk = await _context.Users.AsNoTracking()
            .AnyAsync(u => u.Id == userId && u.PasswordHash == dto.CurrentPassword);

        if (!passwordOk)
        {
            var failure = await _authSecurity.RegisterFailureAsync(userId);
            await _authSecurity.AuditAsync(HttpContext, userId, null, "PIN-SET", false, failure.Locked ? "wrong_password_locked" : "wrong_password");
            return BadRequest(new
            {
                message = failure.Locked
                    ? "ใส่รหัสผ่านผิดหลายครั้ง บัญชีถูกล็อกการเข้าสู่ระบบชั่วคราว 15 นาที"
                    : $"รหัสผ่านปัจจุบันไม่ถูกต้อง (เหลืออีก {failure.RemainingAttempts} ครั้ง)"
            });
        }

        var error = await _authSecurity.SetPinAsync(userId, dto.Pin!.Trim());
        if (error != null) return BadRequest(new { message = error });

        await _authSecurity.ResetFailuresAsync(userId);
        await _authSecurity.AuditAsync(HttpContext, userId, null, "PIN-SET", true, "ok");
        _logger.LogInformation("ตั้ง PIN สำเร็จ | UserId: {UserId}", userId);

        return Ok(new { message = "บันทึก PIN เรียบร้อย ครั้งหน้าเลือก \"PIN\" ในขั้นตอนที่ 2 ได้" });
    }

    // ยกเลิก PIN ของตัวเอง (กลับไปใช้ Username + Password อย่างเดียว)
    [HttpDelete]
    public async Task<IActionResult> RemoveMyPin()
    {
        if (!TryGetCurrentUserId(out var userId)) return Unauthorized(new { message = "Invalid session." });

        if (!await _authSecurity.RemovePinAsync(userId, resetLock: false))
        {
            return StatusCode(StatusCodes.Status500InternalServerError, new { message = "ยกเลิก PIN ไม่สำเร็จ" });
        }

        await _authSecurity.AuditAsync(HttpContext, userId, null, "PIN-REMOVE", true, "self");
        return Ok(new { message = "ยกเลิก PIN แล้ว" });
    }

    // Admin ล้าง PIN + ปลดล็อก: HUB_ADMIN ได้ทุกคน, NODE_ADMIN เฉพาะผู้ใช้ใน รพ.ตัวเอง
    [HttpDelete("users/{targetUserId:int}")]
    [Authorize(Roles = "HUB_ADMIN,NODE_ADMIN")]
    public async Task<IActionResult> ResetUserPin(int targetUserId)
    {
        if (!TryGetCurrentUserId(out var adminUserId)) return Unauthorized(new { message = "Invalid session." });

        var target = await _context.Users.AsNoTracking()
            .Where(u => u.Id == targetUserId)
            .Select(u => new { u.Id, u.HospitalId, u.Username })
            .FirstOrDefaultAsync();

        if (target == null) return NotFound(new { message = "ไม่พบผู้ใช้งาน" });

        if (!User.IsInRole("HUB_ADMIN"))
        {
            var hospitalClaim = User.FindFirstValue("hospital_id");
            if (!int.TryParse(hospitalClaim, out var adminHospitalId) || target.HospitalId != adminHospitalId)
            {
                return Forbid();
            }
        }

        if (!await _authSecurity.RemovePinAsync(targetUserId, resetLock: true))
        {
            return StatusCode(StatusCodes.Status500InternalServerError, new { message = "ล้าง PIN ไม่สำเร็จ" });
        }

        await _authSecurity.AuditAsync(HttpContext, targetUserId, null, "PIN-RESET", true, $"by_admin_{adminUserId}");
        _logger.LogInformation("Admin ล้าง PIN | AdminId: {AdminId} | TargetUserId: {TargetUserId}", adminUserId, targetUserId);

        return Ok(new { message = $"ล้าง PIN และปลดล็อกการเข้าสู่ระบบของ {target.Username} แล้ว" });
    }

    private bool TryGetCurrentUserId(out int userId)
    {
        var subject = User.FindFirstValue(ClaimTypes.NameIdentifier);
        return int.TryParse(subject, out userId);
    }
}
