using CrBloodBank.Api.Data;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using System.Threading.Tasks;

[ApiController]
[Route("api")]
public class AuthController : ControllerBase
{
    private readonly AppDbContext _context; // เปลี่ยนเป็นชื่อ DbContext ของคุณ

    public AuthController(AppDbContext context)
    {
        _context = context;
    }

    [HttpPost("auth/login")]
    public async Task<IActionResult> Login([FromBody] LoginDto loginData)
    {
        // 1. ตรวจสอบข้อมูลนำเข้าเบื้องต้น
        if (loginData == null || string.IsNullOrEmpty(loginData.Username) || string.IsNullOrEmpty(loginData.Password))
        {
            return BadRequest(new { message = "กรุณากรอก Username และ Password" });
        }

        // 2. ค้นหา User ในระบบ (แนะนำให้ใช้การตรวจสอบ PasswordHash ในระบบจริง)
        var user = await _context.Users
            .FirstOrDefaultAsync(u => u.Username == loginData.Username && u.PasswordHash == loginData.Password);

        if (user == null)
        {
            return Unauthorized(new { message = "ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง" });
        }

        // 3. ส่งข้อมูลกลับไปให้หน้าบ้าน React นำไปใช้งานต่อ
        // ไฮไลท์สำคัญ: ส่ง HospitalId กลับไปด้วยเสมอ
        return Ok(new
        {
            id = user.Id,
            username = user.Username,
            firstName = user.FirstName,
            lastName = user.LastName,
            role = user.Role,
            hospitalId = user.HospitalId // React จะเซฟค่านี้ไว้ส่งคู่กับใบเบิกเลือด
        });
    }
}