using System.Security.Claims;
using CrBloodBank.Api.Data;
using CrBloodBank.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace CrBloodBank.Api.Controllers;

[Route("api/[controller]")]
[ApiController]
[Authorize]
public class UserController : ControllerBase
{
    private readonly AppDbContext _context;
    private readonly IPushNotificationService _push;
    private readonly ILogger<UserController> _logger;

    public UserController(
        AppDbContext context,
        IPushNotificationService push,
        ILogger<UserController> logger)
    {
        _context = context;
        _push = push;
        _logger = logger;
    }

    public class NotificationSettingDto
    {
        public string? OneplatformToken { get; set; }
        public bool IsReceiveAlert { get; set; }
    }

    public class ApproveUserDto
    {
        public string Role { get; set; } = "COMMUNITY_ADMIN";
        public int? HospitalId { get; set; }
    }

    [HttpPut("notification-settings/{userId:int}")]
    public async Task<IActionResult> UpdateNotificationSettings(
        int userId,
        [FromBody] NotificationSettingDto dto)
    {
        if (!IsCurrentUserOrHubAdmin(userId))
        {
            return Forbid();
        }

        var user = await _context.Users.FindAsync(userId);
        if (user == null)
        {
            return NotFound(new { message = "User not found." });
        }

        user.OneplatformToken = dto.OneplatformToken;
        user.IsReceiveAlert = dto.IsReceiveAlert;
        await _context.SaveChangesAsync();

        return Ok(new { message = "Notification settings updated." });
    }

    [HttpGet("pending")]
    [Authorize(Roles = "HUB_ADMIN")]
    public async Task<IActionResult> GetPendingUsers() => Ok(await _context.Users
        .Where(x => x.ApprovalStatus == "Pending")
        .OrderBy(x => x.Id)
        .Select(x => new
        {
            x.Id,
            x.FirstName,
            x.LastName,
            x.Username,
            x.ProviderId,
            x.ProviderAccountId,
            x.ProviderPosition,
            x.ProviderEmail,
            x.ProviderHcode,
            x.HospitalId,
            x.Role,
            x.ApprovalStatus
        })
        .ToListAsync());

    [HttpPut("{id:int}/approve")]
    [Authorize(Roles = "HUB_ADMIN")]
    public async Task<IActionResult> ApproveUser(int id, [FromBody] ApproveUserDto dto)
    {
        var user = await _context.Users.FindAsync(id);
        if (user == null)
        {
            return NotFound(new { message = "User not found." });
        }

        if (string.IsNullOrWhiteSpace(dto.Role))
        {
            return BadRequest(new { message = "Role is required." });
        }

        var requestedRole = dto.Role.Trim().ToUpperInvariant();
        if (requestedRole != "COMMUNITY_ADMIN" && requestedRole != "NODE_ADMIN" && requestedRole != "HUB_ADMIN")
        {
            return BadRequest(new { message = "Invalid role." });
        }

        user.Role = requestedRole;
        user.HospitalId = dto.HospitalId;
        user.ApprovalStatus = "Approved";
        await _context.SaveChangesAsync();

        // ── Push: แจ้งผู้ใช้หลังอนุมัติและบันทึกข้อมูลสำเร็จ ──
        try
        {
            await _push.SendToUserAsync(
                user.Id,
                "บัญชีของคุณได้รับการอนุมัติแล้ว",
                "คุณสามารถเข้าใช้งานระบบ CRHRBU ได้แล้ว กรุณาเข้าสู่ระบบ",
                "./");
        }
        catch (Exception ex)
        {
            // ไม่ให้การส่ง Push ที่ล้มเหลวเปลี่ยนผลการอนุมัติที่บันทึกสำเร็จแล้ว
            _logger.LogWarning(ex,
                "Push user/approve ส่งไม่สำเร็จ | UserId: {UserId}", user.Id);
        }

        return Ok(new { message = "User approved." });
    }

    [HttpPut("{id:int}/reject")]
    [Authorize(Roles = "HUB_ADMIN")]
    public async Task<IActionResult> RejectUser(int id)
    {
        var user = await _context.Users.FindAsync(id);
        if (user == null)
        {
            return NotFound(new { message = "User not found." });
        }

        user.ApprovalStatus = "Rejected";
        user.Role = "REJECTED";
        await _context.SaveChangesAsync();

        return Ok(new { message = "User rejected." });
    }

    // ตรวจว่าข้อมูลผู้ใช้ที่จำเป็นต่อการส่งใบคำขอเบิกเลือดครบหรือยัง (อ่านอย่างเดียว)
    // คืนค่าเฉพาะ true/false ไม่ส่งเลขบัตรประจำตัวประชาชนกลับไป
    [HttpGet("me/profile-status")]
    public async Task<IActionResult> GetMyProfileStatus()
    {
        var subject = User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (!int.TryParse(subject, out var currentUserId))
        {
            return Unauthorized(new { message = "Invalid session." });
        }

        var profile = await _context.Users
            .AsNoTracking()
            .Where(u => u.Id == currentUserId)
            .Select(u => new
            {
                hasHospital = u.HospitalId.HasValue,
                hasNationalId = u.NationId != null && u.NationId.Trim() != ""
            })
            .FirstOrDefaultAsync();

        if (profile == null)
        {
            return NotFound(new { message = "User not found." });
        }

        return Ok(new
        {
            profile.hasHospital,
            profile.hasNationalId,
            isComplete = profile.hasHospital && profile.hasNationalId
        });
    }

    private bool IsCurrentUserOrHubAdmin(int userId)
    {
        if (User.IsInRole("HUB_ADMIN"))
        {
            return true;
        }

        var subject = User.FindFirstValue(ClaimTypes.NameIdentifier);
        return int.TryParse(subject, out var currentUserId) && currentUserId == userId;
    }
}
