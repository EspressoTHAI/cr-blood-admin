using CrBloodBank.Api.Data;
using CrBloodBank.Api.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace CrBloodBank.Api.Controllers
{
    /// <summary>
    /// ถุงเลือดที่ยังไม่ได้บันทึกการใช้งาน (ค้างกรอก) ของโรงพยาบาลตนเอง และการบันทึก "ไม่ได้ใช้ (หมดอายุ/ทิ้ง)"
    /// - GET {hospitalId}      : อ่านอย่างเดียว นับถุง Available ที่เลยวันหมดอายุ / เหลืออายุไม่เกิน 7 วัน
    /// - POST discard          : ถุงที่อยู่ในระบบ → สถานะ Discarded + ตัดยอดคลัง + ประวัติ
    /// - POST discard-offsystem: ถุงที่ไม่อยู่ในระบบ (นับเฉพาะยอดคลัง) → สร้างระเบียนถุงสถานะ Discarded + ประวัติ
    ///                           (+ ตัดยอดคลังถ้าผู้ใช้ยืนยันว่าถุงนั้นนับอยู่ในยอดแล้ว)
    /// ไม่เปลี่ยน schema: เหตุผลเก็บใน BloodUnitHistory.Remarks รูปแบบ "[รหัสเหตุผล] ...", ประวัติยอดคลังใช้ action DISCARD_*
    /// การบันทึก "ใช้งานจริง" ยังใช้ inventory/use-bag เดิม
    /// </summary>
    [ApiController]
    [Route("api/unrecorded-usage")]
    [Authorize(Roles = "HUB_ADMIN,NODE_ADMIN,COMMUNITY_ADMIN")]
    public sealed class UnrecordedUsageController : ControllerBase
    {
        private const int MaxListRows = 2000;
        private const int NearExpiryDays = 7;
        private const int MaxOffSystemBags = 100;
        private const int MaxNoteLength = 120;
        private const string DiscardedStatus = "Discarded";

        private static readonly Dictionary<string, string> ReasonLabels = new()
        {
            ["EXPIRED"] = "หมดอายุก่อนมีผู้ป่วยใช้",
            ["DAMAGED"] = "ถุงชำรุด/รั่ว",
            ["TEMPERATURE"] = "อุณหภูมิเก็บผิดปกติ",
            ["QC_RECALL"] = "ผลตรวจไม่ผ่านหรือถูกเรียกคืน",
            ["OTHER"] = "อื่นๆ",
        };

        private readonly AppDbContext _context;
        private readonly ILogger<UnrecordedUsageController> _logger;

        public UnrecordedUsageController(AppDbContext context, ILogger<UnrecordedUsageController> logger)
        {
            _context = context;
            _logger = logger;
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

        private IActionResult ForbiddenScope() =>
            StatusCode(StatusCodes.Status403Forbidden, new { success = false, message = "ไม่มีสิทธิ์เข้าถึงข้อมูลของโรงพยาบาลนี้" });

        private static string NormalizeSource(string? source) =>
            string.IsNullOrWhiteSpace(source) ? "CENTER" : source.Trim().ToUpperInvariant();

        // ตรวจเหตุผล: คืนข้อความผิดพลาด หรือ null ถ้าถูกต้อง
        private static string? ValidateReason(string? code, string? note, out string normalizedCode, out string cleanNote)
        {
            normalizedCode = (code ?? string.Empty).Trim().ToUpperInvariant();
            cleanNote = (note ?? string.Empty).Trim();
            if (!ReasonLabels.ContainsKey(normalizedCode)) return "กรุณาเลือกเหตุผลที่ไม่ได้ใช้งาน";
            if (cleanNote.Length > MaxNoteLength) return $"หมายเหตุยาวเกิน {MaxNoteLength} ตัวอักษร";
            if (normalizedCode == "OTHER" && cleanNote.Length == 0) return "กรุณาระบุเหตุผลเพิ่มเติมเมื่อเลือก \"อื่นๆ\"";
            return null;
        }

        private static string BuildRemarks(string code, string note, string? prefix = null) =>
            $"[{code}] {prefix}ไม่ได้ใช้งาน: {ReasonLabels[code]}{(note.Length > 0 ? " - " + note : string.Empty)}";

        // ------------------------------------------------------------
        // รายการถุงค้างบันทึกของ รพ. (read-only)
        // ------------------------------------------------------------
        [HttpGet("{hospitalId:int}")]
        public async Task<IActionResult> GetUnrecorded(int hospitalId, [FromQuery] bool summaryOnly, CancellationToken cancellationToken)
        {
            if (hospitalId <= 0 || !CanAccessHospital(hospitalId)) return ForbiddenScope();

            var today = DateTime.Today;
            var nearLimit = today.AddDays(NearExpiryDays + 1); // ถึงสิ้นวันที่ครบ 7 วัน

            var available = _context.BloodUnits.AsNoTracking()
                .Where(u => u.HospitalId == hospitalId && u.Status == "Available");

            var overdueCount = await available.CountAsync(u => u.ExpiryDate < today, cancellationToken);
            var nearCount = await available.CountAsync(u => u.ExpiryDate >= today && u.ExpiryDate < nearLimit, cancellationToken);

            // summaryOnly=true: ส่งเฉพาะจำนวน (ใช้กับจุดเตือนที่เมนู ไม่ต้องดึงรายการถุง)
            if (summaryOnly)
                return Ok(new { success = true, hospitalId, overdueCount, nearExpiryCount = nearCount, nearExpiryDays = NearExpiryDays });

            var rows = await available
                .Where(u => u.ExpiryDate < nearLimit)
                .OrderBy(u => u.ExpiryDate).ThenBy(u => u.BagNumber)
                .Take(MaxListRows + 1)
                .Select(u => new { u.BagNumber, u.ProductCode, u.BloodType, u.Source, u.ExpiryDate })
                .ToListAsync(cancellationToken);

            var isTruncated = rows.Count > MaxListRows;
            var items = rows.Take(MaxListRows).Select(u => new
            {
                bagNumber = u.BagNumber,
                productCode = u.ProductCode,
                bloodType = u.BloodType,
                source = u.Source,
                expiryDate = u.ExpiryDate,
                category = u.ExpiryDate < today ? "overdue" : "near",
            }).ToList();

            return Ok(new
            {
                success = true,
                hospitalId,
                overdueCount,
                nearExpiryCount = nearCount,
                nearExpiryDays = NearExpiryDays,
                limit = MaxListRows,
                isTruncated,
                items,
            });
        }

        // ------------------------------------------------------------
        // ไม่ได้ใช้งาน: ถุงที่อยู่ในระบบ
        // ------------------------------------------------------------
        public class DiscardDto
        {
            public string? BagNumber { get; set; }
            public string? ReasonCode { get; set; }
            public string? ReasonNote { get; set; }
        }

        [HttpPost("discard")]
        public async Task<IActionResult> Discard([FromBody] DiscardDto? dto)
        {
            if (dto == null || string.IsNullOrWhiteSpace(dto.BagNumber))
                return BadRequest(new { success = false, message = "กรุณาระบุหมายเลขถุงเลือด" });
            var reasonError = ValidateReason(dto.ReasonCode, dto.ReasonNote, out var code, out var note);
            if (reasonError != null) return BadRequest(new { success = false, message = reasonError });

            var bagNumber = dto.BagNumber.Trim().ToUpperInvariant();
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var unit = await _context.BloodUnits.FirstOrDefaultAsync(b => b.BagNumber.ToUpper() == bagNumber);
                if (unit == null)
                    return NotFound(new { success = false, message = $"ไม่พบถุงเลือด {bagNumber} ในระบบ (ถ้าเป็นถุงนอกระบบ ให้ใช้ \"บันทึกถุงนอกระบบ\")" });
                if (!CanAccessHospital(unit.HospitalId)) return ForbiddenScope();
                if (unit.Status != "Available")
                    return Conflict(new { success = false, message = $"ถุงเลือด {bagNumber} ไม่อยู่ในสถานะพร้อมใช้ (สถานะ: {unit.Status})" });
                if (code == "EXPIRED" && unit.ExpiryDate.Date >= DateTime.Today)
                    return BadRequest(new { success = false, message = "ถุงนี้ยังไม่หมดอายุ เลือกเหตุผล \"หมดอายุก่อนมีผู้ป่วยใช้\" ไม่ได้" });

                unit.Status = DiscardedStatus;
                _context.BloodUnitHistories.Add(new BloodUnitHistory
                {
                    BloodUnitId = unit.Id,
                    BagNumber = unit.BagNumber,
                    LocationId = unit.HospitalId,
                    UserId = CurrentUserId,
                    ActionType = "Discard",
                    OldStatus = "Available",
                    NewStatus = DiscardedStatus,
                    Remarks = BuildRemarks(code, note),
                });

                var product = string.IsNullOrWhiteSpace(unit.ProductCode) ? "PRC" : unit.ProductCode.Trim().ToUpperInvariant();
                var type = (unit.BloodType ?? string.Empty).Trim().ToUpperInvariant();
                var movements = new List<HospitalStockMovement>();
                await DeductStockAsync(unit.HospitalId, product, type, NormalizeSource(unit.Source), 1, code, movements);

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
                await TryLogMovementsAsync(movements);

                return Ok(new { success = true, message = $"บันทึกถุง {bagNumber} เป็น \"ไม่ได้ใช้งาน\" เรียบร้อยแล้ว" });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                _logger.LogError(ex, "unrecorded-usage/discard ล้มเหลว (ถุง {Bag})", bagNumber);
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการบันทึก", error = ex.Message });
            }
        }

        // ------------------------------------------------------------
        // ไม่ได้ใช้งาน: ถุงที่ไม่อยู่ในระบบ (นับเฉพาะยอดคลัง)
        // ------------------------------------------------------------
        public class OffSystemBagDto
        {
            public string? BagNumber { get; set; }
            public string? BloodType { get; set; }
            public string? ProductCode { get; set; }
            public string? Source { get; set; }
            public DateTime? ExpiryDate { get; set; }
        }

        public class DiscardOffSystemDto
        {
            public int HospitalId { get; set; }
            public string? ReasonCode { get; set; }
            public string? ReasonNote { get; set; }
            // true = ถุงเหล่านี้นับอยู่ในยอดคลังแล้ว → ตัดยอดคลังตามจำนวนถุง; false = ไม่ตัดยอด
            public bool CountedInStock { get; set; }
            public List<OffSystemBagDto>? Bags { get; set; }
        }

        [HttpPost("discard-offsystem")]
        public async Task<IActionResult> DiscardOffSystem([FromBody] DiscardOffSystemDto? dto)
        {
            if (dto == null || dto.HospitalId <= 0 || !CanAccessHospital(dto.HospitalId)) return ForbiddenScope();
            if (dto.Bags == null || dto.Bags.Count == 0)
                return BadRequest(new { success = false, message = "กรุณาเพิ่มถุงเลือดอย่างน้อย 1 ถุง" });
            if (dto.Bags.Count > MaxOffSystemBags)
                return BadRequest(new { success = false, message = $"บันทึกได้ไม่เกิน {MaxOffSystemBags} ถุงต่อครั้ง" });
            var reasonError = ValidateReason(dto.ReasonCode, dto.ReasonNote, out var code, out var note);
            if (reasonError != null) return BadRequest(new { success = false, message = reasonError });

            var today = DateTime.Today;
            var bags = new List<(string Bag, string Type, string Product, string Source, DateTime Expiry)>();
            var seen = new HashSet<string>();
            for (var i = 0; i < dto.Bags.Count; i++)
            {
                var b = dto.Bags[i];
                var row = $"รายการที่ {i + 1}";
                var bag = (b?.BagNumber ?? string.Empty).Trim().ToUpperInvariant();
                var type = (b?.BloodType ?? string.Empty).Trim().ToUpperInvariant();
                var product = string.IsNullOrWhiteSpace(b?.ProductCode) ? "PRC" : b!.ProductCode!.Trim().ToUpperInvariant();
                var source = NormalizeSource(b?.Source);
                if (bag.Length == 0 || bag.Length > 50) return BadRequest(new { success = false, message = $"{row}: หมายเลขถุงไม่ถูกต้อง" });
                if (!seen.Add(bag)) return BadRequest(new { success = false, message = $"{row}: หมายเลขถุง {bag} ซ้ำในรายการ" });
                if (!new[] { "O", "A", "B", "AB" }.Contains(type)) return BadRequest(new { success = false, message = $"{row}: หมู่เลือดไม่ถูกต้อง" });
                if (source.Length > 20) return BadRequest(new { success = false, message = $"{row}: แหล่งที่มาไม่ถูกต้อง" });
                if (!b!.ExpiryDate.HasValue) return BadRequest(new { success = false, message = $"{row}: กรุณาระบุวันหมดอายุ" });
                if (code == "EXPIRED" && b.ExpiryDate.Value.Date >= today)
                    return BadRequest(new { success = false, message = $"{row} ({bag}): ยังไม่หมดอายุ เลือกเหตุผล \"หมดอายุก่อนมีผู้ป่วยใช้\" ไม่ได้" });
                bags.Add((bag, type, product, source, b.ExpiryDate.Value.Date));
            }

            var bagKeys = bags.Select(b => b.Bag).ToList();
            var productCodes = bags.Select(b => b.Product).Distinct().ToList();
            var knownProducts = await _context.BloodProducts.AsNoTracking()
                .Where(p => productCodes.Contains(p.ProductCode)).Select(p => p.ProductCode).ToListAsync();
            var unknown = productCodes.Except(knownProducts, StringComparer.OrdinalIgnoreCase).ToList();
            if (unknown.Count > 0)
                return BadRequest(new { success = false, message = $"ไม่พบผลิตภัณฑ์ {string.Join(", ", unknown)} ในทะเบียน" });

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var existing = await _context.BloodUnits.AsNoTracking()
                    .Where(u => bagKeys.Contains(u.BagNumber.ToUpper()))
                    .Select(u => u.BagNumber).ToListAsync();
                if (existing.Count > 0)
                    return Conflict(new { success = false, message = $"ถุงต่อไปนี้อยู่ในระบบแล้ว ให้ใช้ปุ่ม \"ไม่ได้ใช้\" จากรายการถุงค้างแทน: {string.Join(", ", existing.Take(10))}" });

                var units = bags.Select(b => new BloodUnit
                {
                    BagNumber = b.Bag,
                    BloodType = b.Type,
                    ProductCode = b.Product,
                    Source = b.Source,
                    ExpiryDate = b.Expiry,
                    HospitalId = dto.HospitalId,
                    Status = DiscardedStatus,
                }).ToList();
                _context.BloodUnits.AddRange(units);
                await _context.SaveChangesAsync(); // ต้องได้ Id ถุงก่อนบันทึกประวัติ

                var remarks = BuildRemarks(code, note, $"ถุงนอกระบบ{(dto.CountedInStock ? " (นับในยอดคลัง)" : " (ไม่นับในยอดคลัง)")} • ");
                foreach (var unit in units)
                {
                    _context.BloodUnitHistories.Add(new BloodUnitHistory
                    {
                        BloodUnitId = unit.Id,
                        BagNumber = unit.BagNumber,
                        LocationId = dto.HospitalId,
                        UserId = CurrentUserId,
                        ActionType = "DiscardOffSystem",
                        OldStatus = null,
                        NewStatus = DiscardedStatus,
                        Remarks = remarks,
                    });
                }

                var movements = new List<HospitalStockMovement>();
                if (dto.CountedInStock)
                {
                    foreach (var g in bags.GroupBy(b => (b.Product, b.Type, b.Source)))
                        await DeductStockAsync(dto.HospitalId, g.Key.Product, g.Key.Type, g.Key.Source, g.Count(), code, movements);
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
                await TryLogMovementsAsync(movements);

                return Ok(new
                {
                    success = true,
                    count = units.Count,
                    stockDeducted = dto.CountedInStock,
                    message = $"บันทึกถุงนอกระบบ {units.Count} ถุงเป็น \"ไม่ได้ใช้งาน\" เรียบร้อยแล้ว" +
                              (dto.CountedInStock ? " (ตัดยอดคลังแล้ว)" : " (ไม่ตัดยอดคลัง)"),
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                _logger.LogError(ex, "unrecorded-usage/discard-offsystem ล้มเหลว");
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการบันทึก", error = ex.Message });
            }
        }

        // ------------------------------------------------------------
        // ตัดยอดคลังแบบนับจำนวน (hospital_blood_stocks) — เงื่อนไข unique เดียวกับ use-bag:
        // hospital_id + product_type + blood_group + source; ยอดไม่ติดลบ (GREATEST)
        // เก็บ movement ไว้เขียนหลัง commit (ถ้ายังไม่ได้รัน Scripts/002 จะข้ามการบันทึกประวัติ ไม่ทำให้ล้ม)
        // ------------------------------------------------------------
        private async Task DeductStockAsync(int hospitalId, string product, string bloodType, string source,
            int qty, string reasonCode, List<HospitalStockMovement> movements)
        {
            int before = 0;
            try
            {
                before = (await _context.Database.SqlQueryRaw<int>(
                    "SELECT quantity AS `Value` FROM hospital_blood_stocks WHERE hospital_id = {0} AND product_type = {1} AND blood_group = {2} AND source = {3}",
                    hospitalId, product, bloodType, source).ToListAsync()).Sum();
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "unrecorded-usage: อ่านยอดคลังก่อนตัดไม่สำเร็จ จะข้ามการบันทึกประวัติยอดคลัง");
            }

            await _context.Database.ExecuteSqlRawAsync(@"
                UPDATE hospital_blood_stocks
                SET quantity = GREATEST(0, quantity - {4}), last_updated = CURRENT_TIMESTAMP
                WHERE hospital_id = {0} AND product_type = {1} AND blood_group = {2} AND source = {3};",
                hospitalId, product, bloodType, source, qty);

            if (before > 0)
            {
                var after = Math.Max(0, before - qty);
                movements.Add(new HospitalStockMovement
                {
                    HospitalId = hospitalId,
                    ProductType = product,
                    BloodGroup = bloodType,
                    Source = source,
                    QtyBefore = before,
                    QtyAfter = after,
                    Delta = after - before,
                    Action = $"DISCARD_{reasonCode}",
                    UserId = CurrentUserId,
                    CreatedAt = DateTime.Now,
                });
            }
        }

        private async Task TryLogMovementsAsync(List<HospitalStockMovement> movements)
        {
            if (movements.Count == 0) return;
            try
            {
                _context.HospitalStockMovements.AddRange(movements);
                await _context.SaveChangesAsync();
            }
            catch (Exception ex)
            {
                foreach (var m in movements) _context.Entry(m).State = EntityState.Detached;
                _logger.LogWarning(ex, "unrecorded-usage: บันทึกประวัติยอดคลังไม่สำเร็จ ({Count} รายการ)", movements.Count);
            }
        }
    }
}
