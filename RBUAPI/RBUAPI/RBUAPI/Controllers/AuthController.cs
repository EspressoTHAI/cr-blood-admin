using CrBloodBank.Api.Data;
using CrBloodBank.Api.Services;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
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
    private readonly AuthSecurityService _authSecurity;

    public AuthController(
        AppDbContext context,
        IMemoryCache cache,
        ILogger<AuthController> logger,
        IWebHostEnvironment environment,
        IConfiguration configuration,
        AuthSecurityService authSecurity)
    {
        _context = context;
        _cache = cache;
        _logger = logger;
        _environment = environment;
        _configuration = configuration;
        _authSecurity = authSecurity;
    }

    [HttpPost("auth/login")]
    [EnableRateLimiting("auth")]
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

        if (isLocalDevelopmentBypass)
        {
            _logger.LogWarning(
                "LOCAL DEVELOPMENT LOGIN BYPASS | Username: {Username}",
                loginData.Username);

            // Development เท่านั้น: ใช้ Username/Password ตามเดิม ไม่ผูกกับขั้นที่ 1
            var devUser = await _context.Users.FirstOrDefaultAsync(u =>
                u.Username == loginData.Username.Trim() &&
                u.PasswordHash == loginData.Password);

            if (devUser == null)
            {
                return Unauthorized(new { message = "ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง" });
            }

            if (!string.Equals(devUser.ApprovalStatus, "Approved", StringComparison.OrdinalIgnoreCase))
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "This account has not been approved." });
            }

            return Ok(BuildLoginResponse(devUser));
        }

        // ============================================================
        // ชั้นที่ 1: ต้องมีผลยืนยันตัวตนของ "คนที่มีบัญชีและ Approved แล้ว"
        // ============================================================
        var step1 = await ResolveStep1Async(loginData.VerificationId, "Password");
        if (step1.Error != null) return step1.Error;

        var verificationKey = step1.VerificationKey!;
        var verification = step1.Verification!;
        var verifiedUser = step1.User!;

        // ============================================================
        // ชั้นที่ 2: Username / Password ต้องเป็นบัญชีเดียวกับคนที่ผ่านขั้นที่ 1
        // หมายเหตุ: โค้ดเดิมยังเปรียบเทียบ PasswordHash ตรง ๆ (ใช้ collation ของ DB เหมือนเดิม)
        // การย้ายไป BCrypt จะทำเป็นขั้นตอนแยก เพื่อไม่ให้ Production login พัง
        // ============================================================
        var credentialsMatch = await _context.Users.AsNoTracking().AnyAsync(u =>
            u.Id == verifiedUser.Id &&
            u.Username == loginData.Username.Trim() &&
            u.PasswordHash == loginData.Password);

        if (!credentialsMatch)
        {
            return await HandleStep2FailureAsync(
                verifiedUser.Id,
                verificationKey,
                verification.Method,
                "Password",
                "ชื่อผู้ใช้งานหรือรหัสผ่านไม่ถูกต้อง หรือไม่ใช่บัญชีของบุคลากรที่ยืนยันตัวตนในขั้นที่ 1");
        }

        return await CompleteLoginAsync(verifiedUser, verificationKey, verification.Method, "Password");
    }

    public class PinLoginDto
    {
        public string VerificationId { get; set; } = string.Empty;
        public string Pin { get; set; } = string.Empty;
    }

    // ขั้นที่ 2 แบบ PIN 6 หลัก: ไม่ต้องกรอก Username (รู้จากขั้นที่ 1)
    [HttpPost("auth/login-pin")]
    [EnableRateLimiting("auth")]
    public async Task<IActionResult> LoginWithPin([FromBody] PinLoginDto loginData)
    {
        if (loginData == null || string.IsNullOrWhiteSpace(loginData.Pin))
        {
            return BadRequest(new { message = "กรุณากรอก PIN 6 หลัก" });
        }

        var step1 = await ResolveStep1Async(loginData.VerificationId, "PIN");
        if (step1.Error != null) return step1.Error;

        var verificationKey = step1.VerificationKey!;
        var verification = step1.Verification!;
        var verifiedUser = step1.User!;

        var hasPin = await _authSecurity.HasPinAsync(verifiedUser.Id);
        if (hasPin != true)
        {
            return BadRequest(new
            {
                code = "no_pin",
                message = "บัญชีนี้ยังไม่ได้ตั้ง PIN กรุณาเข้าสู่ระบบด้วย Username + Password"
            });
        }

        var pin = loginData.Pin.Trim();
        var pinOk = pin.Length == 6 && await _authSecurity.VerifyPinAsync(verifiedUser.Id, pin);

        if (!pinOk)
        {
            return await HandleStep2FailureAsync(
                verifiedUser.Id,
                verificationKey,
                verification.Method,
                "PIN",
                "PIN ไม่ถูกต้อง");
        }

        return await CompleteLoginAsync(verifiedUser, verificationKey, verification.Method, "PIN");
    }

    private sealed record Step1Result(
        IActionResult? Error,
        string? VerificationKey,
        ProviderVerificationRecord? Verification,
        CrBloodBank.Api.Models.User? User);

    private static readonly TimeSpan Step1MaxAge = TimeSpan.FromMinutes(10);

    private async Task<Step1Result> ResolveStep1Async(string? verificationId, string step2Method)
    {
        if (string.IsNullOrWhiteSpace(verificationId))
        {
            return new Step1Result(Unauthorized(new
            {
                code = "verification_required",
                message = "กรุณายืนยันตัวตนผ่าน Provider Authentication ก่อนเข้าสู่ระบบ"
            }), null, null, null);
        }

        var verificationKey = $"provider_verification_{verificationId.Trim()}";

        if (!_cache.TryGetValue<ProviderVerificationRecord>(verificationKey, out var verification) ||
            verification == null ||
            !verification.Verified ||
            DateTime.UtcNow - verification.VerifiedAtUtc > Step1MaxAge)
        {
            return new Step1Result(Unauthorized(new
            {
                code = "verification_required",
                message = "การยืนยันตัวตนผ่าน Provider หมดอายุหรือไม่ถูกต้อง กรุณายืนยันตัวตนใหม่"
            }), null, null, null);
        }

        // คนที่ยังไม่มีบัญชี: ผลยืนยันใช้ได้เฉพาะการลงทะเบียน ห้ามใช้ล็อกอิน
        if (verification.IsNewUser || !verification.UserId.HasValue)
        {
            await _authSecurity.AuditAsync(HttpContext, null, verification.Method, step2Method, false, "step1_no_account");
            return new Step1Result(Unauthorized(new
            {
                code = "verification_required",
                message = "ไม่พบบัญชี CRHRBU ของบุคลากรที่ยืนยันตัวตน กรุณาลงทะเบียนและรอผู้ดูแลระบบอนุมัติ"
            }), null, null, null);
        }

        var user = await _context.Users.FirstOrDefaultAsync(u => u.Id == verification.UserId.Value);
        if (user == null ||
            !string.Equals(user.ApprovalStatus, "Approved", StringComparison.OrdinalIgnoreCase))
        {
            _cache.Remove(verificationKey);
            await _authSecurity.AuditAsync(HttpContext, verification.UserId, verification.Method, step2Method, false, "account_not_approved");
            return new Step1Result(StatusCode(StatusCodes.Status403Forbidden, new
            {
                code = "verification_required",
                message = "บัญชีของคุณยังไม่ได้รับอนุมัติหรือถูกระงับ กรุณาติดต่อผู้ดูแลระบบ"
            }), null, null, null);
        }

        var lockedUntil = await _authSecurity.GetLockedUntilAsync(user.Id);
        if (lockedUntil.HasValue)
        {
            _cache.Remove(verificationKey);
            await _authSecurity.AuditAsync(HttpContext, user.Id, verification.Method, step2Method, false, "locked");
            return new Step1Result(LockedResponse(lockedUntil.Value), null, null, null);
        }

        return new Step1Result(null, verificationKey, verification, user);
    }

    private async Task<IActionResult> HandleStep2FailureAsync(
        int userId,
        string verificationKey,
        string step1Method,
        string step2Method,
        string message)
    {
        var result = await _authSecurity.RegisterFailureAsync(userId);

        _logger.LogWarning(
            "CRHRBU Login ขั้นที่ 2 ผิด | UserId: {UserId} | Method: {Method} | Locked: {Locked}",
            userId, step2Method, result.Locked);

        if (result.Locked)
        {
            // ล็อกแล้วต้องเริ่มขั้นที่ 1 ใหม่
            _cache.Remove(verificationKey);
            await _authSecurity.AuditAsync(HttpContext, userId, step1Method, step2Method, false, "wrong_credentials_locked");
            return LockedResponse(result.LockedUntil ?? DateTime.UtcNow.Add(AuthSecurityService.LockDuration));
        }

        await _authSecurity.AuditAsync(HttpContext, userId, step1Method, step2Method, false, "wrong_credentials");
        return Unauthorized(new
        {
            code = "wrong_credentials",
            remainingAttempts = result.RemainingAttempts,
            message = $"{message} (เหลืออีก {result.RemainingAttempts} ครั้ง ก่อนถูกล็อก {(int)AuthSecurityService.LockDuration.TotalMinutes} นาที)"
        });
    }

    private IActionResult LockedResponse(DateTime lockedUntilUtc)
    {
        var minutes = Math.Max(1, (int)Math.Ceiling((lockedUntilUtc - DateTime.UtcNow).TotalMinutes));
        return StatusCode(StatusCodes.Status423Locked, new
        {
            code = "locked",
            lockedUntil = lockedUntilUtc,
            message = $"ใส่รหัสผ่าน/PIN ผิดเกิน {AuthSecurityService.MaxFailedAttempts} ครั้ง บัญชีถูกล็อกชั่วคราว กรุณารอประมาณ {minutes} นาที แล้วยืนยันตัวตนขั้นที่ 1 ใหม่"
        });
    }

    private async Task<IActionResult> CompleteLoginAsync(
        CrBloodBank.Api.Models.User user,
        string verificationKey,
        string step1Method,
        string step2Method)
    {
        // Consume verification หลัง Login สำเร็จ ป้องกัน replay
        _cache.Remove(verificationKey);
        await _authSecurity.ResetFailuresAsync(user.Id);
        await _authSecurity.AuditAsync(HttpContext, user.Id, step1Method, step2Method, true, "ok");

        _logger.LogInformation(
            "CRHRBU Login สำเร็จ | UserId: {UserId} | Username: {Username} | Step1: {Step1} | Step2: {Step2}",
            user.Id,
            user.Username,
            step1Method,
            step2Method);

        return Ok(BuildLoginResponse(user));
    }

    private object BuildLoginResponse(CrBloodBank.Api.Models.User user)
    {
        var token = GenerateJwtToken(user);

        return new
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
        };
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
