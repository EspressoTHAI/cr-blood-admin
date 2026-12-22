using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;

namespace CrBloodBank.Api.Services
{
    /// <summary>
    /// ยืนยันตัวตนขั้นที่ 1 ด้วยแอป ThaiD (กรมการปกครอง) แบบ OpenID Connect Authorization Code (+ PKCE)
    /// - อ่าน endpoint / JWKS จาก discovery document
    /// - ตรวจ id_token: ลายเซ็น (JWKS), iss, aud, exp, nonce
    /// - คืนเลขประจำตัวประชาชนจาก claim ที่กำหนด (ค่าเริ่มต้น "pid") เพื่อเทียบกับ users.national_id
    /// ปิดอยู่จนกว่าจะตั้ง ThaiD:Enabled=true และใส่ ClientId / ClientSecret / RedirectUri
    /// </summary>
    public sealed class ThaiDOidcService
    {
        public const string HttpClientName = "ThaiD";
        public const string DefaultDiscoveryUrl = "https://imauth.bora.dopa.go.th/.well-known/openid-configuration";

        private readonly IConfiguration _configuration;
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly ILogger<ThaiDOidcService> _logger;
        private readonly object _managerLock = new();
        private ConfigurationManager<OpenIdConnectConfiguration>? _configurationManager;
        private string? _configurationManagerUrl;

        public ThaiDOidcService(
            IConfiguration configuration,
            IHttpClientFactory httpClientFactory,
            ILogger<ThaiDOidcService> logger)
        {
            _configuration = configuration;
            _httpClientFactory = httpClientFactory;
            _logger = logger;
        }

        private string? Setting(string key) => _configuration[$"ThaiD:{key}"]?.Trim();

        public string DiscoveryUrl => string.IsNullOrWhiteSpace(Setting("DiscoveryUrl")) ? DefaultDiscoveryUrl : Setting("DiscoveryUrl")!;
        public string? ClientId => Setting("ClientId");
        private string? ClientSecret => Setting("ClientSecret");
        public string? RedirectUri => Setting("RedirectUri");
        public string Scope => string.IsNullOrWhiteSpace(Setting("Scope")) ? "openid pid given_name family_name" : Setting("Scope")!;
        public string PidClaim => string.IsNullOrWhiteSpace(Setting("PidClaim")) ? "pid" : Setting("PidClaim")!;
        public bool UsePkce => _configuration.GetValue("ThaiD:UsePkce", true);
        // client_secret_basic (ค่าเริ่มต้น) หรือ client_secret_post
        private bool UseClientSecretPost => string.Equals(Setting("TokenEndpointAuthMethod"), "client_secret_post", StringComparison.OrdinalIgnoreCase);

        /// <summary>
        /// พร้อมใช้งานเมื่อเปิด Enabled และตั้งค่าครบ (ปุ่ม ThaiD จะแสดงเฉพาะกรณีนี้)
        /// </summary>
        public bool IsConfigured =>
            _configuration.GetValue<bool>("ThaiD:Enabled") &&
            !string.IsNullOrWhiteSpace(ClientId) &&
            !string.IsNullOrWhiteSpace(ClientSecret) &&
            !string.IsNullOrWhiteSpace(RedirectUri);

        public static string CreateRandomToken(int bytes = 32) =>
            Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(bytes));

        public static string CreateCodeChallenge(string codeVerifier) =>
            Base64UrlEncoder.Encode(SHA256.HashData(Encoding.ASCII.GetBytes(codeVerifier)));

        private ConfigurationManager<OpenIdConnectConfiguration> GetConfigurationManager()
        {
            var url = DiscoveryUrl;
            lock (_managerLock)
            {
                if (_configurationManager == null || _configurationManagerUrl != url)
                {
                    var retriever = new HttpDocumentRetriever(_httpClientFactory.CreateClient(HttpClientName))
                    {
                        RequireHttps = url.StartsWith("https://", StringComparison.OrdinalIgnoreCase)
                    };
                    _configurationManager = new ConfigurationManager<OpenIdConnectConfiguration>(
                        url,
                        new OpenIdConnectConfigurationRetriever(),
                        retriever);
                    _configurationManagerUrl = url;
                }
                return _configurationManager;
            }
        }

        private Task<OpenIdConnectConfiguration> GetOidcConfigurationAsync(CancellationToken ct) =>
            GetConfigurationManager().GetConfigurationAsync(ct);

        public async Task<string> BuildAuthorizeUrlAsync(string state, string nonce, string? codeVerifier, CancellationToken ct)
        {
            var oidc = await GetOidcConfigurationAsync(ct);
            if (string.IsNullOrWhiteSpace(oidc.AuthorizationEndpoint))
                throw new InvalidOperationException("ThaiD discovery ไม่มี authorization_endpoint");

            var query = new Dictionary<string, string>
            {
                ["response_type"] = "code",
                ["client_id"] = ClientId!,
                ["redirect_uri"] = RedirectUri!,
                ["scope"] = Scope,
                ["state"] = state,
                ["nonce"] = nonce
            };

            if (UsePkce && !string.IsNullOrWhiteSpace(codeVerifier))
            {
                query["code_challenge"] = CreateCodeChallenge(codeVerifier);
                query["code_challenge_method"] = "S256";
            }

            var separator = oidc.AuthorizationEndpoint.Contains('?') ? "&" : "?";
            var queryString = string.Join("&", query.Select(kv => $"{Uri.EscapeDataString(kv.Key)}={Uri.EscapeDataString(kv.Value)}"));
            return $"{oidc.AuthorizationEndpoint}{separator}{queryString}";
        }

        /// <summary>
        /// แลก code เป็น token แล้วตรวจ id_token ก่อนคืนเลขประจำตัวประชาชน
        /// ผลลัพธ์ที่ผิดพลาดจะคืน Error เป็นรหัสสั้น ๆ (ไม่ส่งรายละเอียดภายในกลับไปหน้าบ้าน)
        /// </summary>
        public async Task<ThaiDIdentityResult> CompleteAsync(string code, string expectedNonce, string? codeVerifier, CancellationToken ct)
        {
            var oidc = await GetOidcConfigurationAsync(ct);
            if (string.IsNullOrWhiteSpace(oidc.TokenEndpoint))
                throw new InvalidOperationException("ThaiD discovery ไม่มี token_endpoint");

            var form = new Dictionary<string, string>
            {
                ["grant_type"] = "authorization_code",
                ["code"] = code,
                ["redirect_uri"] = RedirectUri!
            };
            if (UsePkce && !string.IsNullOrWhiteSpace(codeVerifier)) form["code_verifier"] = codeVerifier;

            using var request = new HttpRequestMessage(HttpMethod.Post, oidc.TokenEndpoint);
            if (UseClientSecretPost)
            {
                form["client_id"] = ClientId!;
                form["client_secret"] = ClientSecret!;
            }
            else
            {
                // RFC 6749 2.3.1: client_id / secret ต้อง form-urlencode ก่อนทำ Basic
                var basic = Convert.ToBase64String(Encoding.UTF8.GetBytes(
                    $"{Uri.EscapeDataString(ClientId!)}:{Uri.EscapeDataString(ClientSecret!)}"));
                request.Headers.Authorization = new AuthenticationHeaderValue("Basic", basic);
            }
            request.Content = new FormUrlEncodedContent(form);
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));

            using var response = await _httpClientFactory.CreateClient(HttpClientName).SendAsync(request, ct);
            var body = await response.Content.ReadAsStringAsync(ct);
            if (!response.IsSuccessStatusCode)
            {
                _logger.LogWarning("ThaiD token endpoint ตอบ {Status}", (int)response.StatusCode);
                return ThaiDIdentityResult.Fail("token_request_failed");
            }

            string? idToken = null;
            try
            {
                using var json = JsonDocument.Parse(body);
                if (json.RootElement.TryGetProperty("id_token", out var idTokenElement) &&
                    idTokenElement.ValueKind == JsonValueKind.String)
                {
                    idToken = idTokenElement.GetString();
                }
            }
            catch (JsonException)
            {
                return ThaiDIdentityResult.Fail("token_response_invalid");
            }

            if (string.IsNullOrWhiteSpace(idToken))
            {
                _logger.LogWarning("ThaiD token response ไม่มี id_token (ต้องขอ scope openid)");
                return ThaiDIdentityResult.Fail("id_token_missing");
            }

            var validation = await ValidateIdTokenAsync(idToken, oidc, ct);
            if (!validation.IsValid)
            {
                _logger.LogWarning(validation.Exception, "ThaiD id_token ไม่ผ่านการตรวจสอบ");
                return ThaiDIdentityResult.Fail("id_token_invalid");
            }

            var claims = validation.Claims;
            var nonce = claims.TryGetValue("nonce", out var nonceValue) ? nonceValue?.ToString() : null;
            if (string.IsNullOrEmpty(nonce) ||
                !CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(nonce), Encoding.UTF8.GetBytes(expectedNonce)))
            {
                return ThaiDIdentityResult.Fail("nonce_mismatch");
            }

            var pid = claims.TryGetValue(PidClaim, out var pidValue) ? pidValue?.ToString()?.Trim() : null;
            if (!IsValidThaiNationalId(pid))
            {
                _logger.LogWarning("ThaiD id_token ไม่มี claim {Claim} ที่เป็นเลขประจำตัวประชาชน 13 หลัก", PidClaim);
                return ThaiDIdentityResult.Fail("pid_invalid");
            }

            string? Claim(string name) => claims.TryGetValue(name, out var v) ? v?.ToString()?.Trim() : null;
            var fullName = string.Join(" ", new[] { Claim("given_name"), Claim("family_name") }.Where(s => !string.IsNullOrWhiteSpace(s)));
            if (string.IsNullOrWhiteSpace(fullName)) fullName = Claim("name") ?? string.Empty;

            return ThaiDIdentityResult.Ok(pid!, fullName);
        }

        private async Task<TokenValidationResult> ValidateIdTokenAsync(string idToken, OpenIdConnectConfiguration oidc, CancellationToken ct)
        {
            var handler = new JsonWebTokenHandler();

            TokenValidationParameters BuildParameters(OpenIdConnectConfiguration config) => new()
            {
                ValidateIssuer = true,
                ValidIssuer = config.Issuer,
                ValidateAudience = true,
                ValidAudience = ClientId,
                ValidateLifetime = true,
                RequireExpirationTime = true,
                RequireSignedTokens = true,
                ValidateIssuerSigningKey = true,
                IssuerSigningKeys = config.SigningKeys,
                ClockSkew = TimeSpan.FromMinutes(2)
            };

            var result = await handler.ValidateTokenAsync(idToken, BuildParameters(oidc));

            // ThaiD เปลี่ยนกุญแจ (key rotation): โหลด JWKS ใหม่แล้วตรวจอีกครั้ง
            if (!result.IsValid && result.Exception is SecurityTokenSignatureKeyNotFoundException)
            {
                var manager = GetConfigurationManager();
                manager.RequestRefresh();
                var refreshed = await manager.GetConfigurationAsync(ct);
                result = await handler.ValidateTokenAsync(idToken, BuildParameters(refreshed));
            }

            return result;
        }

        /// <summary>
        /// เลขประจำตัวประชาชน 13 หลัก พร้อมตรวจหลักสุดท้าย (check digit)
        /// </summary>
        public static bool IsValidThaiNationalId(string? value)
        {
            if (string.IsNullOrWhiteSpace(value) || value.Length != 13 || !value.All(char.IsAsciiDigit)) return false;

            var sum = 0;
            for (var i = 0; i < 12; i++) sum += (value[i] - '0') * (13 - i);
            var check = (11 - (sum % 11)) % 10;
            return check == value[12] - '0';
        }
    }

    public sealed record ThaiDIdentityResult(bool Success, string? Pid, string DisplayName, string? Error)
    {
        public static ThaiDIdentityResult Ok(string pid, string displayName) => new(true, pid, displayName, null);
        public static ThaiDIdentityResult Fail(string error) => new(false, null, string.Empty, error);
    }
}
