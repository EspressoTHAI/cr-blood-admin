using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using CrBloodBank.Api.Data;
using CrBloodBank.Api.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace CrBloodBank.Api.Controllers
{
    // ทะเบียนแหล่งที่มาของโลหิต
    // - HUB_ADMIN เท่านั้นที่เพิ่ม/แก้ไข/ปิดใช้งานแหล่งในทะเบียนได้
    // - เจ้าหน้าที่แต่ละโรงพยาบาลเลือกเองว่าจะให้แสดงแหล่งใดในหน้าคลังของโรงพยาบาลตน
    // ต้องรัน Scripts/002_create_blood_sources.sql ก่อน ถ้ายังไม่ได้รันจะตอบ 503 และหน้าบ้านใช้ค่าเริ่มต้นแทน
    [ApiController]
    [Route("api/blood-sources")]
    [Authorize]
    public sealed class BloodSourcesController : ControllerBase
    {
        private static readonly string[] DefaultSourceCodes = { "CENTER", "RED_CROSS" };
        private static readonly string[] AllowedSourceTypes =
        {
            "HUB", "RED_CROSS", "UNIVERSITY", "PRIVATE", "GOVERNMENT", "OTHER_PROVINCE", "OTHER"
        };
        private static readonly Regex CodePattern = new("^[A-Z0-9_]{2,20}$", RegexOptions.Compiled);

        private readonly AppDbContext _context;

        public BloodSourcesController(AppDbContext context)
        {
            _context = context;
        }

        private bool IsHubAdmin => User.IsInRole("HUB_ADMIN");

        private int? CurrentHospitalId =>
            int.TryParse(User.FindFirst("hospital_id")?.Value, out var id) ? id : null;

        private int? CurrentUserId
        {
            get
            {
                var value = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value
                            ?? User.FindFirst("sub")?.Value;
                return int.TryParse(value, out var id) ? id : null;
            }
        }

        private bool CanAccessHospital(int hospitalId) =>
            IsHubAdmin || (CurrentHospitalId.HasValue && CurrentHospitalId.Value == hospitalId);

        private static bool IsMissingTable(Exception ex)
        {
            for (var e = ex; e != null; e = e.InnerException)
            {
                if (e is MySqlConnector.MySqlException mysql &&
                    mysql.ErrorCode == MySqlConnector.MySqlErrorCode.NoSuchTable)
                    return true;
            }
            return false;
        }

        private IActionResult NotInstalled() =>
            StatusCode(StatusCodes.Status503ServiceUnavailable, new
            {
                success = false,
                notInstalled = true,
                message = "ยังไม่ได้ติดตั้งตารางแหล่งที่มาของโลหิต (Scripts/002_create_blood_sources.sql)"
            });

        private static object ToDto(BloodSource s) => new
        {
            id = s.Id,
            code = s.Code,
            nameTh = s.NameTh,
            sourceType = s.SourceType,
            isActive = s.IsActive
        };

        // GET api/blood-sources?includeInactive=true
        // ทุกผู้ใช้ดูทะเบียนแหล่งที่เปิดใช้งานได้ / HUB_ADMIN ดูรวมแหล่งที่ปิดใช้งานได้
        [HttpGet]
        public async Task<IActionResult> GetSources([FromQuery] bool includeInactive, CancellationToken ct)
        {
            try
            {
                var query = _context.BloodSources.AsNoTracking();
                if (!(includeInactive && IsHubAdmin))
                    query = query.Where(s => s.IsActive);

                var rows = await query.OrderBy(s => s.Id).ToListAsync(ct);
                return Ok(new { success = true, data = rows.Select(ToDto) });
            }
            catch (Exception ex) when (IsMissingTable(ex))
            {
                return NotInstalled();
            }
        }

        public sealed class BloodSourceUpsertDto
        {
            public string? Code { get; set; }
            public string? NameTh { get; set; }
            public string? SourceType { get; set; }
            public bool? IsActive { get; set; }
        }

        // POST api/blood-sources (HUB_ADMIN)
        [HttpPost]
        [Authorize(Roles = "HUB_ADMIN")]
        public async Task<IActionResult> CreateSource([FromBody] BloodSourceUpsertDto payload, CancellationToken ct)
        {
            var code = (payload?.Code ?? string.Empty).Trim().ToUpperInvariant();
            var nameTh = (payload?.NameTh ?? string.Empty).Trim();
            var sourceType = string.IsNullOrWhiteSpace(payload?.SourceType)
                ? "OTHER"
                : payload!.SourceType!.Trim().ToUpperInvariant();

            if (!CodePattern.IsMatch(code))
                return BadRequest(new { success = false, message = "รหัสแหล่งต้องเป็น A-Z, 0-9 หรือ _ ยาว 2-20 ตัวอักษร" });
            if (nameTh.Length == 0 || nameTh.Length > 150)
                return BadRequest(new { success = false, message = "กรุณาระบุชื่อแหล่ง (ไม่เกิน 150 ตัวอักษร)" });
            if (!AllowedSourceTypes.Contains(sourceType))
                return BadRequest(new { success = false, message = "ประเภทแหล่งไม่ถูกต้อง" });

            try
            {
                if (await _context.BloodSources.AnyAsync(s => s.Code == code, ct))
                    return Conflict(new { success = false, message = $"มีรหัสแหล่ง {code} อยู่แล้ว" });

                var entity = new BloodSource
                {
                    Code = code,
                    NameTh = nameTh,
                    SourceType = sourceType,
                    IsActive = payload?.IsActive ?? true,
                    CreatedBy = CurrentUserId,
                    CreatedAt = DateTime.Now
                };
                _context.BloodSources.Add(entity);
                await _context.SaveChangesAsync(ct);
                return Ok(new { success = true, data = ToDto(entity) });
            }
            catch (Exception ex) when (IsMissingTable(ex))
            {
                return NotInstalled();
            }
        }

        // PUT api/blood-sources/{id} (HUB_ADMIN)
        // แก้ได้เฉพาะชื่อ ประเภท และสถานะ — ไม่ให้แก้รหัส เพราะรหัสถูกบันทึกอยู่ในยอดคลังและถุงเลือดแล้ว
        [HttpPut("{id:int}")]
        [Authorize(Roles = "HUB_ADMIN")]
        public async Task<IActionResult> UpdateSource(int id, [FromBody] BloodSourceUpsertDto payload, CancellationToken ct)
        {
            try
            {
                var entity = await _context.BloodSources.FirstOrDefaultAsync(s => s.Id == id, ct);
                if (entity == null)
                    return NotFound(new { success = false, message = "ไม่พบแหล่งที่มานี้" });

                if (payload?.NameTh != null)
                {
                    var nameTh = payload.NameTh.Trim();
                    if (nameTh.Length == 0 || nameTh.Length > 150)
                        return BadRequest(new { success = false, message = "กรุณาระบุชื่อแหล่ง (ไม่เกิน 150 ตัวอักษร)" });
                    entity.NameTh = nameTh;
                }

                if (payload?.SourceType != null)
                {
                    var sourceType = payload.SourceType.Trim().ToUpperInvariant();
                    if (!AllowedSourceTypes.Contains(sourceType))
                        return BadRequest(new { success = false, message = "ประเภทแหล่งไม่ถูกต้อง" });
                    entity.SourceType = sourceType;
                }

                if (payload?.IsActive.HasValue == true)
                    entity.IsActive = payload.IsActive.Value;

                entity.UpdatedAt = DateTime.Now;
                await _context.SaveChangesAsync(ct);
                return Ok(new { success = true, data = ToDto(entity) });
            }
            catch (Exception ex) when (IsMissingTable(ex))
            {
                return NotInstalled();
            }
        }

        // GET api/blood-sources/hospital/{hospitalId}
        // แหล่งที่โรงพยาบาลเลือกให้แสดง (ยังไม่เคยเลือก = ค่าเริ่มต้น CENTER + RED_CROSS)
        [HttpGet("hospital/{hospitalId:int}")]
        public async Task<IActionResult> GetHospitalSources(int hospitalId, CancellationToken ct)
        {
            if (!CanAccessHospital(hospitalId))
                return StatusCode(StatusCodes.Status403Forbidden, new { success = false, message = "ไม่มีสิทธิ์เข้าถึงข้อมูลของโรงพยาบาลนี้" });

            try
            {
                var selected = await _context.HospitalBloodSources.AsNoTracking()
                    .Where(x => x.HospitalId == hospitalId)
                    .Select(x => x.SourceCode)
                    .ToListAsync(ct);

                var isDefault = selected.Count == 0;
                var codes = (isDefault ? DefaultSourceCodes.ToList() : selected)
                    .Select(c => c.ToUpperInvariant())
                    .Distinct()
                    .ToList();

                var activeSources = await _context.BloodSources.AsNoTracking()
                    .Where(s => s.IsActive && codes.Contains(s.Code))
                    .OrderBy(s => s.Id)
                    .ToListAsync(ct);

                return Ok(new
                {
                    success = true,
                    hospitalId,
                    isDefault,
                    selectedCodes = activeSources.Select(s => s.Code),
                    data = activeSources.Select(ToDto)
                });
            }
            catch (Exception ex) when (IsMissingTable(ex))
            {
                return NotInstalled();
            }
        }

        public sealed class HospitalSourceSelectionDto
        {
            public List<string>? Codes { get; set; }
        }

        // PUT api/blood-sources/hospital/{hospitalId}
        // เจ้าหน้าที่ของโรงพยาบาลเลือกแหล่งที่จะแสดงเอง (เลือกได้เฉพาะแหล่งที่อยู่ในทะเบียนและเปิดใช้งาน)
        [HttpPut("hospital/{hospitalId:int}")]
        [Authorize(Roles = "HUB_ADMIN,NODE_ADMIN,COMMUNITY_ADMIN")]
        public async Task<IActionResult> SaveHospitalSources(int hospitalId, [FromBody] HospitalSourceSelectionDto payload, CancellationToken ct)
        {
            if (hospitalId <= 0 || !CanAccessHospital(hospitalId))
                return StatusCode(StatusCodes.Status403Forbidden, new { success = false, message = "ไม่มีสิทธิ์เข้าถึงข้อมูลของโรงพยาบาลนี้" });

            var codes = (payload?.Codes ?? new List<string>())
                .Where(c => !string.IsNullOrWhiteSpace(c))
                .Select(c => c.Trim().ToUpperInvariant())
                .Distinct()
                .ToList();

            if (codes.Count == 0)
                return BadRequest(new { success = false, message = "กรุณาเลือกแหล่งที่มาอย่างน้อย 1 แหล่ง" });

            try
            {
                var validCodes = await _context.BloodSources.AsNoTracking()
                    .Where(s => s.IsActive && codes.Contains(s.Code))
                    .Select(s => s.Code)
                    .ToListAsync(ct);

                var invalid = codes.Except(validCodes, StringComparer.OrdinalIgnoreCase).ToList();
                if (invalid.Count > 0)
                    return BadRequest(new { success = false, message = "ไม่พบแหล่งที่มา: " + string.Join(", ", invalid) });

                await using var transaction = await _context.Database.BeginTransactionAsync(ct);

                var existing = await _context.HospitalBloodSources
                    .Where(x => x.HospitalId == hospitalId)
                    .ToListAsync(ct);

                _context.HospitalBloodSources.RemoveRange(
                    existing.Where(x => !validCodes.Contains(x.SourceCode, StringComparer.OrdinalIgnoreCase)));

                var existingCodes = existing.Select(x => x.SourceCode.ToUpperInvariant()).ToHashSet();
                foreach (var code in validCodes.Where(c => !existingCodes.Contains(c.ToUpperInvariant())))
                {
                    _context.HospitalBloodSources.Add(new HospitalBloodSource
                    {
                        HospitalId = hospitalId,
                        SourceCode = code,
                        CreatedBy = CurrentUserId,
                        CreatedAt = DateTime.Now
                    });
                }

                await _context.SaveChangesAsync(ct);
                await transaction.CommitAsync(ct);

                return Ok(new { success = true, hospitalId, selectedCodes = validCodes });
            }
            catch (Exception ex) when (IsMissingTable(ex))
            {
                return NotInstalled();
            }
        }
    }
}
