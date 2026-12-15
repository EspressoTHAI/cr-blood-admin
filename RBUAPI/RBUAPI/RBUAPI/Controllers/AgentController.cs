using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using CrBloodBank.Api.Data;
using CrBloodBank.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace CrBloodBank.Api.Controllers
{
    /// <summary>
    /// API สำหรับ HosXP agent ของ รพ.ปลายทาง (ยืนยันตัวตนด้วย API key ผูก hospital_id)
    /// ช่วงนี้เป็น "shadow" ทั้งหมด: อ่านรายการถุง / รับ heartbeat / ตรวจเทียบรายการที่ agent พบ
    /// ไม่เขียนข้อมูลเลือดใดๆ (ยังไม่มีการตัดจ่ายผ่าน agent)
    /// </summary>
    [ApiController]
    [Route("api/agent")]
    [Authorize(AuthenticationSchemes = AgentKeyAuthHandler.SchemeName, Roles = AgentKeyAuthHandler.AgentRole)]
    public class AgentController : ControllerBase
    {
        private const int MaxCandidatesPerCall = 200;
        private static readonly ConcurrentDictionary<int, (DateTime SeenAt, string? Version, string? Mode)> LastSeen = new();

        private readonly AppDbContext _context;
        private readonly ILogger<AgentController> _logger;

        public AgentController(AppDbContext context, ILogger<AgentController> logger)
        {
            _context = context;
            _logger = logger;
        }

        private int HospitalId => int.Parse(User.FindFirst("hospital_id")!.Value);

        /// <summary>ถุงที่พร้อมใช้ (Available) ในคลังของ รพ. ที่ผูกกับคีย์ — agent ใช้กรองเลขถุงที่ต้องเฝ้าดู</summary>
        [HttpGet("watchlist")]
        public async Task<IActionResult> GetWatchlist()
        {
            var hid = HospitalId;
            var bags = await _context.BloodUnits
                .AsNoTracking()
                .Where(u => u.HospitalId == hid && u.Status == "Available")
                .Select(u => new { bagNumber = u.BagNumber, productCode = u.ProductCode, bloodType = u.BloodType, expiryDate = u.ExpiryDate })
                .ToListAsync();

            return Ok(new { hospitalId = hid, count = bags.Count, bags });
        }

        public class HeartbeatDto
        {
            public string? AgentVersion { get; set; }
            public string? Mode { get; set; }
        }

        [HttpPost("heartbeat")]
        public IActionResult Heartbeat([FromBody] HeartbeatDto? dto)
        {
            var hid = HospitalId;
            LastSeen[hid] = (DateTime.Now, dto?.AgentVersion, dto?.Mode);
            return Ok(new { success = true, serverTime = DateTime.Now });
        }

        public class CandidateDto
        {
            public string? BagNumber { get; set; }
            public DateTime? EventTime { get; set; }
            public decimal? Hb { get; set; }
            public decimal? Hct { get; set; }
        }

        /// <summary>
        /// ตรวจเทียบรายการ "ถุงที่พบใน HIS" กับสถานะในระบบ CRHRBU — ไม่บันทึก/ไม่เปลี่ยนสถานะใดๆ
        /// ตอบว่ารายการไหนจะตัดจ่ายได้ (Match) หรือมีปัญหา (ถุงถูกใช้แล้ว / ไม่อยู่ใน รพ.นี้ / ไม่พบ)
        /// ไม่รับ HN/ชื่อผู้ป่วยเข้ามาในขั้นนี้ และไม่บันทึก HN ลง log
        /// </summary>
        [HttpPost("shadow-check")]
        public async Task<IActionResult> ShadowCheck([FromBody] List<CandidateDto>? candidates)
        {
            if (candidates == null || candidates.Count == 0)
                return BadRequest(new { success = false, message = "ไม่มีรายการ" });
            if (candidates.Count > MaxCandidatesPerCall)
                return BadRequest(new { success = false, message = $"ส่งได้ไม่เกิน {MaxCandidatesPerCall} รายการต่อครั้ง" });

            var hid = HospitalId;
            var bagKeys = candidates
                .Select(c => (c.BagNumber ?? string.Empty).Trim().ToUpper())
                .Where(b => b.Length > 0)
                .Distinct()
                .ToList();

            var units = await _context.BloodUnits
                .AsNoTracking()
                .Where(u => bagKeys.Contains(u.BagNumber.ToUpper()))
                .Select(u => new { Bag = u.BagNumber.ToUpper(), u.HospitalId, u.Status })
                .ToListAsync();
            var byBag = units.GroupBy(u => u.Bag).ToDictionary(g => g.Key, g => g.First());

            var results = candidates.Select(c =>
            {
                var key = (c.BagNumber ?? string.Empty).Trim().ToUpper();
                string result;
                if (key.Length == 0) result = "InvalidBag";
                else if (!byBag.TryGetValue(key, out var u)) result = "NotFound";
                else if (u.HospitalId != hid) result = "OtherHospital";
                else if (u.Status == "Transfused" || u.Status == "Used") result = "AlreadyUsed";
                else if (u.Status == "Available") result = "Match";
                else result = "NotAvailable:" + u.Status;
                return new { bagNumber = key, result };
            }).ToList();

            var summary = results.GroupBy(r => r.result).ToDictionary(g => g.Key, g => g.Count());
            _logger.LogInformation("Agent shadow-check hospital {Hospital}: {Summary}", hid,
                string.Join(", ", summary.Select(kv => $"{kv.Key}={kv.Value}")));

            return Ok(new { success = true, summary, results });
        }
    }
}
