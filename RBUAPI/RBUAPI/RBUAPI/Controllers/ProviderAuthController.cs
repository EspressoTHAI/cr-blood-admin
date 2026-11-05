using CrBloodBank.Api.Data;
using CrBloodBank.Api.Models;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using System.Text.Json;

namespace RBUAPI.Controllers
{
    public sealed class ProviderVerificationRecord
    {
        public bool Verified { get; init; }
        public JsonElement Profile { get; init; }
        public DateTime VerifiedAtUtc { get; init; }
        // เพิ่มฟิลด์สำหรับเช็คว่าเป็น User ใหม่ที่ต้องกำหนด Username/Password
        public bool IsNewUser { get; init; }
    }

    // เพิ่มคลาสสำหรับรับข้อมูลลงทะเบียนใหม่
    public class ProviderRegisterRequest
    {
        public string VerificationId { get; set; } = string.Empty;
        public string Username { get; set; } = string.Empty;
        public string Password { get; set; } = string.Empty;
    }

    [ApiController]
    [Route("api/provider-auth")]
    public class ProviderAuthController : ControllerBase
    {
        private readonly IConfiguration _configuration;
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly IMemoryCache _cache;
        private readonly ILogger<ProviderAuthController> _logger;
        private readonly AppDbContext _context;

        public ProviderAuthController(
            IConfiguration configuration,
            IHttpClientFactory httpClientFactory,
            IMemoryCache cache,
            ILogger<ProviderAuthController> logger,
            AppDbContext context)
        {
            _configuration = configuration;
            _httpClientFactory = httpClientFactory;
            _cache = cache;
            _logger = logger;
            _context = context;
        }

        [HttpGet("login")]
        public IActionResult Login()
        {
            var healthIdUrl = _configuration["HealthId:Url"];
            var clientId = _configuration["HealthId:ClientId"];
            var hospitalPlatformUrl = _configuration["ProviderAuth:HospitalPlatformUrl"];
            var appName = _configuration["ProviderAuth:AppName"];

            if (string.IsNullOrWhiteSpace(healthIdUrl) ||
                string.IsNullOrWhiteSpace(clientId) ||
                string.IsNullOrWhiteSpace(hospitalPlatformUrl) ||
                string.IsNullOrWhiteSpace(appName))
            {
                return BadRequest(new { message = "Provider Authentication configuration ไม่ครบ" });
            }

            var state = Guid.NewGuid().ToString("N");

            _cache.Set($"provider_oauth_state_{state}", true, TimeSpan.FromMinutes(10));

            var redirectUri = $"{hospitalPlatformUrl.TrimEnd('/')}?redirect={Uri.EscapeDataString(appName)}";

            var authorizationUrl = $"{healthIdUrl.TrimEnd('/')}/oauth/redirect" +
                $"?client_id={Uri.EscapeDataString(clientId)}" +
                $"&redirect_uri={Uri.EscapeDataString(redirectUri)}" +
                "&response_type=code" +
                $"&state={Uri.EscapeDataString(state)}";

            _logger.LogInformation("เริ่มต้น Provider Authentication ผ่าน Hospital Platform");

            return Redirect(authorizationUrl);
        }

        [HttpGet("callback")]
        public async Task<IActionResult> Callback(
     [FromQuery(Name = "access_token")] string? accessToken,
     [FromQuery] string? state)
        {
            // ใช้ FrontendUrl โดยตรงจาก Configuration
            // เช่น https://www.crhospital.org/crhrbu
            var loginUrl = _configuration["ProviderAuth:FrontendUrl"];

            if (string.IsNullOrWhiteSpace(accessToken))
            {
                return RedirectOrBadRequest(loginUrl, "missing_access_token", "ไม่พบ access_token จาก Provider Authentication");
            }

            if (!string.IsNullOrWhiteSpace(state))
            {
                var cacheKey = $"provider_oauth_state_{state}";
                if (!_cache.TryGetValue(cacheKey, out _))
                {
                    return RedirectOrBadRequest(loginUrl, "invalid_state", "OAuth state ไม่ถูกต้องหรือหมดอายุ");
                }
                _cache.Remove(cacheKey);
            }

            try
            {
                // =====================================================
                // STEP 1: ดึงข้อมูล Provider
                // =====================================================
                var profile = await GetProviderProfile(accessToken);

                if (profile == null)
                {
                    return RedirectOrBadRequest(loginUrl, "provider_profile_failed", "ไม่สามารถตรวจสอบข้อมูลบุคลากรได้");
                }

                var providerProfile = profile.Value;
                var providerId = GetString(providerProfile, "provider_id");
                var accountId = GetString(providerProfile, "account_id");
                var hashCid = GetString(providerProfile, "hash_cid");

                // =====================================================
                // STEP 2: ค้นหา User เดิมจาก Provider Identity
                // =====================================================
                User? user = null;

                if (!string.IsNullOrWhiteSpace(providerId))
                {
                    user = await _context.Users.FirstOrDefaultAsync(x => x.ProviderId == providerId);
                }

                if (user == null && !string.IsNullOrWhiteSpace(accountId))
                {
                    user = await _context.Users.FirstOrDefaultAsync(x => x.ProviderAccountId == accountId);
                }

                if (user == null && !string.IsNullOrWhiteSpace(hashCid))
                {
                    user = await _context.Users.FirstOrDefaultAsync(x => x.ProviderHashCid == hashCid);
                }

                // =====================================================
                // STEP 3: ไม่พบ User → ส่งกลับไปตั้ง Username ที่ Frontend
                // =====================================================
                if (user == null)
                {
                    _logger.LogInformation("ไม่พบ User เดิมจาก Provider Identity ส่งกลับไปหน้าลงทะเบียน");

                    var verificationIdNew = Guid.NewGuid().ToString("N");
                    var verificationNew = new ProviderVerificationRecord
                    {
                        Verified = true,
                        Profile = providerProfile,
                        VerifiedAtUtc = DateTime.UtcNow,
                        IsNewUser = true
                    };

                    _cache.Set(
                        $"provider_verification_{verificationIdNew}",
                        verificationNew,
                        TimeSpan.FromMinutes(15));

                    if (!string.IsNullOrWhiteSpace(loginUrl))
                    {
                        return Redirect(
                            $"{loginUrl.TrimEnd('/')}?provider_verification={Uri.EscapeDataString(verificationIdNew)}"
                        );
                    }

                    return Ok(new
                    {
                        verified = true,
                        verificationId = verificationIdNew,
                        profile = providerProfile,
                        isNewUser = true
                    });
                }

                // =====================================================
                // STEP 4: พบ User แต่ยัง Pending
                // =====================================================
                if (string.Equals(user.ApprovalStatus, "Pending", StringComparison.OrdinalIgnoreCase))
                {
                    return RedirectOrBadRequest(
                        loginUrl,
                        "pending_approval",
                        "บัญชีของคุณกำลังรอผู้ดูแลระบบอนุมัติ");
                }

                // =====================================================
                // STEP 5: User ถูก Reject
                // =====================================================
                if (string.Equals(user.ApprovalStatus, "Rejected", StringComparison.OrdinalIgnoreCase))
                {
                    return RedirectOrBadRequest(
                        loginUrl,
                        "account_rejected",
                        "บัญชีของคุณไม่ได้รับการอนุมัติ กรุณาติดต่อผู้ดูแลระบบ");
                }

                // =====================================================
                // STEP 6: อนุญาตเฉพาะ Approved
                // =====================================================
                if (!string.Equals(user.ApprovalStatus, "Approved", StringComparison.OrdinalIgnoreCase))
                {
                    return RedirectOrBadRequest(
                        loginUrl,
                        "account_not_approved",
                        "บัญชีของคุณยังไม่ได้รับอนุมัติ");
                }

                // =====================================================
                // STEP 7: Approved แล้ว
                // =====================================================
                var verificationId = Guid.NewGuid().ToString("N");
                var verification = new ProviderVerificationRecord
                {
                    Verified = true,
                    Profile = providerProfile,
                    VerifiedAtUtc = DateTime.UtcNow,
                    IsNewUser = false
                };

                _cache.Set(
                    $"provider_verification_{verificationId}",
                    verification,
                    TimeSpan.FromMinutes(10));

                if (string.IsNullOrWhiteSpace(loginUrl))
                {
                    return Ok(new
                    {
                        verified = true,
                        verificationId,
                        profile = providerProfile,
                        isNewUser = false
                    });
                }

                return Redirect(
                    $"{loginUrl.TrimEnd('/')}?provider_verification={Uri.EscapeDataString(verificationId)}"
                );
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "เกิดข้อผิดพลาดระหว่าง Provider Authentication Callback");

                return RedirectOrBadRequest(
                    loginUrl,
                    "server_error",
                    "เกิดข้อผิดพลาดระหว่างตรวจสอบ Provider ID");
            }
        }
        [HttpPost("register")]
        public async Task<IActionResult> RegisterUser([FromBody] ProviderRegisterRequest request)
        {
            if (string.IsNullOrWhiteSpace(request.Username) || string.IsNullOrWhiteSpace(request.Password))
            {
                return BadRequest(new { message = "กรุณากรอกข้อมูล Username และ Password ให้ครบถ้วน" });
            }

            // 1. ตรวจสอบ Verification Session
            if (!_cache.TryGetValue<ProviderVerificationRecord>($"provider_verification_{request.VerificationId}", out var verification) || verification == null)
            {
                return BadRequest(new { message = "เซสชันการลงทะเบียนหมดอายุ หรือไม่ถูกต้อง กรุณายืนยันตัวตนใหม่" });
            }

            if (!verification.IsNewUser)
            {
                return BadRequest(new { message = "ข้อมูลไม่ถูกต้อง บัญชีนี้มีอยู่ในระบบแล้ว" });
            }

            // 2. ตรวจสอบว่า Username ซ้ำหรือไม่
            var requestedUsername = request.Username.Trim();
            if (await _context.Users.AnyAsync(x => x.Username == requestedUsername))
            {
                return BadRequest(new { message = $"Username '{requestedUsername}' มีผู้ใช้งานอื่นใช้แล้ว กรุณาตั้งใหม่" });
            }

            // 3. สร้าง User 
            var providerProfile = verification.Profile;
            var providerId = GetString(providerProfile, "provider_id");
            var accountId = GetString(providerProfile, "account_id");
            var hashCid = GetString(providerProfile, "hash_cid");

            var firstName = GetString(providerProfile, "first_name") ?? GetString(providerProfile, "firstname") ?? "";
            var lastName = GetString(providerProfile, "last_name") ?? GetString(providerProfile, "lastname") ?? "";
            var position = GetString(providerProfile, "position") ?? GetString(providerProfile, "provider_position");
            var email = GetString(providerProfile, "email");
            var hcode = GetString(providerProfile, "hcode") ?? GetString(providerProfile, "provider_hcode");

            var user = new User
            {
                Username = requestedUsername,

                // TODO: ในระบบ Production ควรใช้การ Hash รหัสผ่าน (เช่น BCrypt) ก่อนบันทึกลง DB เสมอ
                PasswordHash = request.Password,

                FirstName = firstName,
                LastName = lastName,
                Role = "PENDING",
                HospitalId = null,
                ProviderId = providerId,
                ProviderAccountId = accountId,
                ProviderHashCid = hashCid,
                AuthProvider = "Provider",
                ApprovalStatus = "Pending", // เข้าสู่สถานะรออนุมัติ
                ProviderPosition = position,
                ProviderEmail = email,
                ProviderHcode = hcode,
                IsReceiveAlert = false
            };

            _context.Users.Add(user);
            await _context.SaveChangesAsync();

            // ลบ Cache ออกเพื่อไม่ให้ทำรายการซ้ำ
            _cache.Remove($"provider_verification_{request.VerificationId}");

            return Ok(new
            {
                success = true,
                message = "สร้างบัญชีผู้ใช้งานเรียบร้อย กรุณารอผู้ดูแลระบบอนุมัติ"
            });
        }

        private IActionResult RedirectOrBadRequest(string? loginUrl, string error, string message)
        {
            if (!string.IsNullOrWhiteSpace(loginUrl))
            {
                return Redirect($"{loginUrl}?error={Uri.EscapeDataString(error)}");
            }
            return BadRequest(new { message });
        }

        private async Task<JsonElement?> GetProviderProfile(string accessToken)
        {
            var profileUrl = _configuration["ProviderAuth:ProfileUrl"];

            if (string.IsNullOrWhiteSpace(profileUrl))
                throw new InvalidOperationException("ไม่พบ ProviderAuth:ProfileUrl configuration");

            var client = _httpClientFactory.CreateClient();
            using var content = new FormUrlEncodedContent(new Dictionary<string, string> { ["access_token"] = accessToken });
            using var response = await client.PostAsync(profileUrl, content);

            if (!response.IsSuccessStatusCode)
                return null;

            var responseText = await response.Content.ReadAsStringAsync();
            using var document = JsonDocument.Parse(responseText);
            var root = document.RootElement;

            if (!root.TryGetProperty("result", out var result) || result.ValueKind != JsonValueKind.True)
                return null;
            if (!root.TryGetProperty("data", out var outerData))
                return null;

            var profile = outerData;
            if (outerData.ValueKind == JsonValueKind.Object && outerData.TryGetProperty("data", out var innerData))
            {
                profile = innerData;
            }

            var providerId = GetString(profile, "provider_id");
            var accountId = GetString(profile, "account_id");
            var hashCid = GetString(profile, "hash_cid");

            if (string.IsNullOrWhiteSpace(providerId) && string.IsNullOrWhiteSpace(accountId) && string.IsNullOrWhiteSpace(hashCid))
            {
                return null;
            }

            return profile.Clone();
        }

        private static string? GetString(JsonElement element, string propertyName)
        {
            if (element.ValueKind == JsonValueKind.Object &&
                element.TryGetProperty(propertyName, out var value) &&
                value.ValueKind == JsonValueKind.String)
            {
                return value.GetString();
            }
            return null;
        }

        [HttpGet("status/{verificationId}")]
        public IActionResult GetStatus(string verificationId)
        {
            if (!_cache.TryGetValue<ProviderVerificationRecord>($"provider_verification_{verificationId}", out var verification) || verification == null)
            {
                return NotFound(new { verified = false, message = "ไม่พบข้อมูลการยืนยัน หรือข้อมูลหมดอายุ" });
            }

            return Ok(new
            {
                verified = verification.Verified,
                verifiedAt = verification.VerifiedAtUtc,
                profile = verification.Profile,
                isNewUser = verification.IsNewUser // คืนค่ากลับไปบอก Frontend ด้วย
            });
        }

        [HttpGet("config")]
        public IActionResult GetConfig()
        {
            return Ok(new { enabled = _configuration.GetValue<bool>("ProviderAuth:Enabled") });
        }
    }
}