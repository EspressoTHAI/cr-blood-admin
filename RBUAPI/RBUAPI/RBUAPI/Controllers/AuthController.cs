using CrBloodBank.Api.Data;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.IdentityModel.Tokens;
using RBUAPI.Controllers;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;

[ApiController]
[Route("api")]
public class AuthController : ControllerBase
{
    private readonly AppDbContext _context;
    private readonly IMemoryCache _cache;
    private readonly ILogger<AuthController> _logger;
    private readonly IWebHostEnvironment _environment;
    private readonly IConfiguration _configuration;

    public AuthController(
        AppDbContext context,
        IMemoryCache cache,
        ILogger<AuthController> logger,
        IWebHostEnvironment environment,
        IConfiguration configuration)
    {
        _context = context;
        _cache = cache;
        _logger = logger;
        _environment = environment;
        _configuration = configuration;
    }

    [HttpPost("auth/login")]
    public async Task<IActionResult> Login([FromBody] LoginDto loginData)
    {
        if (loginData == null ||
            string.IsNullOrWhiteSpace(loginData.Username) ||
            string.IsNullOrWhiteSpace(loginData.Password))
        {
            return BadRequest(new
            {
                message = "กรุณากรอก Username และ Password"
            });
        }

        // ============================================================
        // ชั้นที่ 1: Provider Verification
        // LOCAL-DEV อนุญาตเฉพาะ Development เท่านั้น
        // ============================================================
        var isLocalDevelopmentBypass =
            _environment.IsDevelopment() &&
            string.Equals(
                loginData.VerificationId?.Trim(),
                "LOCAL-DEV",
                StringComparison.Ordinal);

        if (!isLocalDevelopmentBypass)
        {
            if (string.IsNullOrWhiteSpace(loginData.VerificationId))
            {
                return Unauthorized(new
                {
                    message =
                        "กรุณายืนยันตัวตนผ่าน Provider Authentication ก่อนเข้าสู่ระบบ"
                });
            }

            var verificationKey =
                $"provider_verification_{loginData.VerificationId.Trim()}";

            if (!_cache.TryGetValue<ProviderVerificationRecord>(
                    verificationKey,
                    out var verification) ||
                verification == null ||
                !verification.Verified)
            {
                return Unauthorized(new
                {
                    message =
                        "การยืนยันตัวตนผ่าน Provider หมดอายุหรือไม่ถูกต้อง กรุณายืนยันตัวตนใหม่"
                });
            }

            // Consume verification หลัง Login สำเร็จ ป้องกัน replay
            _cache.Remove(verificationKey);
        }
        else
        {
            _logger.LogWarning(
                "LOCAL DEVELOPMENT LOGIN BYPASS | Username: {Username}",
                loginData.Username);
        }

        // ============================================================
        // ชั้นที่ 2: Username / Password ของ CRHRBU
        // หมายเหตุ: โค้ดเดิมยังเปรียบเทียบ PasswordHash ตรง ๆ
        // การย้ายไป BCrypt จะทำเป็นขั้นตอนแยก เพื่อไม่ให้ Production login พัง
        // ============================================================
        var user = await _context.Users.FirstOrDefaultAsync(u =>
            u.Username == loginData.Username.Trim() &&
            u.PasswordHash == loginData.Password);

        if (user == null)
        {
            return Unauthorized(new
            {
                message = "ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง"
            });
        }

        // ============================================================
        // สร้าง JWT หลัง Authentication สำเร็จ
        // ============================================================
        if (!string.Equals(user.ApprovalStatus, "Approved", StringComparison.OrdinalIgnoreCase))
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = "This account has not been approved." });
        }

        var token = GenerateJwtToken(user);

        _logger.LogInformation(
            "CRHRBU Login สำเร็จ | UserId: {UserId} | Username: {Username}",
            user.Id,
            user.Username);

        return Ok(new
        {
            token = token.AccessToken,
            tokenType = "Bearer",
            expiresAt = token.ExpiresAt,

            user = new
            {
                id = user.Id,
                username = user.Username,
                firstName = user.FirstName,
                lastName = user.LastName,
                role = user.Role,
                hospitalId = user.HospitalId
            }
        });
    }

    private (string AccessToken, DateTime ExpiresAt) GenerateJwtToken(
        CrBloodBank.Api.Models.User user)
    {
        var jwtKey = _configuration["Jwt:Key"]
            ?? throw new InvalidOperationException("ไม่พบ Jwt:Key");

        var issuer = _configuration["Jwt:Issuer"]
            ?? throw new InvalidOperationException("ไม่พบ Jwt:Issuer");

        var audience = _configuration["Jwt:Audience"]
            ?? throw new InvalidOperationException("ไม่พบ Jwt:Audience");

        var expireMinutes =
            _configuration.GetValue<int?>("Jwt:ExpireMinutes") ?? 60;

        if (expireMinutes < 1 || expireMinutes > 480)
        {
            expireMinutes = 60;
        }

        var now = DateTime.UtcNow;
        var expiresAt = now.AddMinutes(expireMinutes);

        var claims = new List<Claim>
        {
            new(JwtRegisteredClaimNames.Sub, user.Id.ToString()),
            new(ClaimTypes.NameIdentifier, user.Id.ToString()),
            new(ClaimTypes.Name, user.Username),
            new(ClaimTypes.Role, user.Role ?? string.Empty),
            new("username", user.Username),
            new(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString())
        };

        if (user.HospitalId.HasValue)
        {
            claims.Add(
                new Claim("hospital_id", user.HospitalId.Value.ToString()));
        }

        var key = new SymmetricSecurityKey(
            Encoding.UTF8.GetBytes(jwtKey));

        var credentials = new SigningCredentials(
            key,
            SecurityAlgorithms.HmacSha256);

        var tokenDescriptor = new SecurityTokenDescriptor
        {
            Subject = new ClaimsIdentity(claims),
            Issuer = issuer,
            Audience = audience,
            NotBefore = now,
            Expires = expiresAt,
            SigningCredentials = credentials
        };

        var tokenHandler = new JwtSecurityTokenHandler();
        var securityToken = tokenHandler.CreateToken(tokenDescriptor);

        return (
            tokenHandler.WriteToken(securityToken),
            expiresAt
        );
    }
}
