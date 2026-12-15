using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace CrBloodBank.Api.Services
{
    /// <summary>
    /// ยืนยันตัวตน "เครื่อง agent ของ รพ." ด้วย API key (header X-Agent-Key)
    /// - ใช้เฉพาะ endpoint ที่ระบุ scheme นี้ (AgentController) ไม่มีผลกับระบบล็อกอินปกติของผู้ใช้ (JWT)
    /// - คีย์เก็บในค่าตั้งค่า AgentApi:Keys เป็น SHA-256 (ไม่เก็บคีย์จริงในระบบ) ผูกกับ hospital_id หนึ่งแห่ง
    ///   ตัวอย่าง appsettings.Production.json:
    ///   "AgentApi": { "Keys": [ { "Name": "รพ.ตัวอย่าง", "HospitalId": 5, "KeySha256": "<hex ของ SHA-256(คีย์)>" } ] }
    ///   เพิกถอนคีย์ = ลบรายการออกจากค่าตั้งค่า (ไม่มีรายการ = ไม่มีใครเข้าได้)
    /// </summary>
    public sealed class AgentKeyAuthHandler : AuthenticationHandler<AuthenticationSchemeOptions>
    {
        public const string SchemeName = "AgentKey";
        public const string HeaderName = "X-Agent-Key";
        public const string AgentRole = "AGENT";

        private readonly IConfiguration _configuration;

        public AgentKeyAuthHandler(
            IOptionsMonitor<AuthenticationSchemeOptions> options,
            ILoggerFactory logger,
            UrlEncoder encoder,
            IConfiguration configuration)
            : base(options, logger, encoder)
        {
            _configuration = configuration;
        }

        protected override Task<AuthenticateResult> HandleAuthenticateAsync()
        {
            if (!Request.Headers.TryGetValue(HeaderName, out var supplied) || string.IsNullOrWhiteSpace(supplied))
                return Task.FromResult(AuthenticateResult.NoResult());

            var suppliedHash = SHA256.HashData(Encoding.UTF8.GetBytes(supplied.ToString().Trim()));

            foreach (var entry in _configuration.GetSection("AgentApi:Keys").GetChildren())
            {
                var expectedHex = entry["KeySha256"];
                if (string.IsNullOrWhiteSpace(expectedHex) || !int.TryParse(entry["HospitalId"], out var hospitalId))
                    continue;

                byte[] expected;
                try { expected = Convert.FromHexString(expectedHex.Trim()); }
                catch (FormatException) { continue; }

                if (expected.Length != suppliedHash.Length ||
                    !CryptographicOperations.FixedTimeEquals(expected, suppliedHash))
                    continue;

                var identity = new ClaimsIdentity(new[]
                {
                    new Claim(ClaimTypes.Name, entry["Name"] ?? $"agent-{hospitalId}"),
                    new Claim(ClaimTypes.Role, AgentRole),
                    new Claim("hospital_id", hospitalId.ToString()),
                }, SchemeName);

                return Task.FromResult(AuthenticateResult.Success(
                    new AuthenticationTicket(new ClaimsPrincipal(identity), SchemeName)));
            }

            Logger.LogWarning("Agent API key ไม่ถูกต้องจาก {Ip}", Context.Connection.RemoteIpAddress);
            return Task.FromResult(AuthenticateResult.Fail("Invalid agent key"));
        }
    }
}
