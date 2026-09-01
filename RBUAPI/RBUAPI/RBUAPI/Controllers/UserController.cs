using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using System.Threading.Tasks;
using CrBloodBank.Api.Data;
using CrBloodBank.Api.Models;

namespace CrBloodBank.Api.Controllers
{
    [Route("api/[controller]")]
    [ApiController]
    public class UserController : ControllerBase
    {
        private readonly AppDbContext _context;

        public UserController(AppDbContext context)
        {
            _context = context;
        }

        public class NotificationSettingDto
        {
            public string OneplatformToken { get; set; }
            public bool IsReceiveAlert { get; set; }
        }

        [HttpPut("notification-settings/{userId}")]
        public async Task<IActionResult> UpdateNotificationSettings(int userId, [FromBody] NotificationSettingDto dto)
        {
            var user = await _context.Users.FindAsync(userId);
            if (user == null) return NotFound(new { message = "ไม่พบผู้ใช้งาน" });

            user.OneplatformToken = dto.OneplatformToken;
            user.IsReceiveAlert = dto.IsReceiveAlert;

            await _context.SaveChangesAsync();
            return Ok(new { message = "อัปเดตการตั้งค่าการแจ้งเตือนสำเร็จ" });
        }
    }
}