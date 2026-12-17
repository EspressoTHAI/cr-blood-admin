using Microsoft.AspNetCore.Authorization;
using System;
using System.Collections.Generic;
using System.Data;
using System.Data.Common;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading.Tasks;
using BloodBankSystem.Models;
using CrBloodBank.Api.Data;
using CrBloodBank.Api.Models;
using CrBloodBank.Api.Models.DTOs;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RBUAPI.Models;

namespace CrBloodBank.Api.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    [Authorize]
    public class BloodBankController : ControllerBase
    {
        private readonly AppDbContext _context;
        private readonly CrBloodBank.Api.Services.IPushNotificationService _push;
        private readonly ILogger<BloodBankController> _logger;
        //private readonly IOneplatformService _oneplatform;

        public BloodBankController(
            AppDbContext context,
            CrBloodBank.Api.Services.IPushNotificationService push,
            ILogger<BloodBankController> logger
            /* ,IOneplatformService oneplatform*/)
        {
            _context = context;
            _push = push;
            _logger = logger;
            //_oneplatform = oneplatform;
        }

        // ============================================================
        // Push Notification helper
        // เรียกหลังบันทึก/Commit สำเร็จ และ await ให้ Scoped service
        // ไม่ถูกใช้งานหลัง HTTP request จบ; ข้อผิดพลาด Push ไม่ย้อนผลธุรกิจ
        // ============================================================
        private async Task FirePushToUsersAsync(
            IEnumerable<int> userIds,
            string title,
            string body,
            string? url = null,
            CancellationToken cancellationToken = default)
        {
            var ids = userIds.Distinct().ToList();
            foreach (var uid in ids)
            {
                try
                {
                    await _push.SendToUserAsync(uid, title, body, url, cancellationToken);
                }
                catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
                {
                    throw;
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex,
                        "Push Notification ส่งไม่สำเร็จ | UserId: {UserId}", uid);
                }
            }
        }

        // ============================================================
        // JWT identity / authorization helpers
        // ============================================================
        private int? CurrentUserId
        {
            get
            {
                var value = User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value
                            ?? User.FindFirst("sub")?.Value;
                return int.TryParse(value, out var id) ? id : null;
            }
        }

        private int? CurrentHospitalId
        {
            get
            {
                var value = User.FindFirst("hospital_id")?.Value;
                return int.TryParse(value, out var id) ? id : null;
            }
        }

        private bool IsHubAdmin => User.IsInRole("HUB_ADMIN");

        private bool CanAccessHospital(int hospitalId)
        {
            return IsHubAdmin || (CurrentHospitalId.HasValue && CurrentHospitalId.Value == hospitalId);
        }

        private bool CanAccessUser(int userId)
        {
            return IsHubAdmin || (CurrentUserId.HasValue && CurrentUserId.Value == userId);
        }

        private IActionResult ForbiddenScope()
        {
            return StatusCode(StatusCodes.Status403Forbidden, new
            {
                success = false,
                message = "ไม่มีสิทธิ์เข้าถึงข้อมูลของผู้ใช้งานหรือโรงพยาบาลนี้"
            });
        }

        #region Phase 3.3 - Helper Method สำหรับบันทึก Audit Timeline Logs
        private async Task AddTimelineLogAsync(int requestId, string status, string? description, int? userId = null, string? nameSuffix = null)
        {
            string userName = "ระบบ";
            string? userIdStr = null;

            if (userId.HasValue && userId.Value > 0)
            {
                userIdStr = userId.Value.ToString();
                var user = await _context.Users.FindAsync(userId.Value);
                if (user != null)
                {
                    userName = $"{user.FirstName} {user.LastName}".Trim();
                    if (string.IsNullOrEmpty(userName)) userName = user.Username;
                }
            }
            if (!string.IsNullOrEmpty(nameSuffix) && userName != "ระบบ")
                userName = $"{userName}{nameSuffix}";

            // คอลัมน์ description ยาวได้ 500 ตัวอักษร (เหตุผลการแก้ไขยาวได้ถึง 500) — ตัดให้พอดีกันบันทึกล้ม
            if (description != null && description.Length > 500)
                description = description[..497] + "...";

            var log = new RequestStatusLog
            {
                RequestId = requestId,
                Status = status,
                Description = description,
                ActionByUserId = userIdStr,
                ActionByName = userName,
                CreatedAt = DateTime.Now
            };

            await _context.RequestStatusLogs.AddAsync(log);
        }

        // ============================================================
        // Blood Request Status - Single Source of Truth
        // กฎสำคัญ:
        // 1) OutstandingQuantity = Amount - ApprovedQuantity
        // 2) ถ้ายังมี Outstanding ห้ามเป็น Completed
        // 3) Completed ได้เมื่อ Outstanding = 0 และรับจริงครบ Amount
        // ============================================================
        private async Task RecalculateBloodRequestStatusAsync(int requestId)
        {
            var request = await _context.BloodRequests
                .FirstOrDefaultAsync(r => r.Id == requestId);

            if (request == null)
                return;

            int requestedQuantity = request.Amount;
            int approvedQuantity = request.ApprovedQuantity ?? 0;
            int outstandingQuantity = Math.Max(0, requestedQuantity - approvedQuantity);

            int receivedQuantity = await _context.BloodUnits
                .CountAsync(b => b.BloodRequestId == requestId && b.Status == "Available");

            request.OutstandingQuantity = outstandingQuantity;

            // Outstanding is authoritative only after some quantity has actually been approved.
            if (approvedQuantity > 0 && outstandingQuantity > 0)
            {
                request.Status = "Outstanding";
                return;
            }

            // Approved/Shipping/Received workflow continues until all requested units are received.
            // Deadline is a warning, not a status override.
            if (receivedQuantity < requestedQuantity)
            {
                if (request.Status == "Expired" || request.Status == "Completed")
                    request.Status = "Approved";
                return;
            }

            if (approvedQuantity >= requestedQuantity && receivedQuantity >= requestedQuantity)
            {
                if (request.Status != "Completed")
                {
                    request.Status = "Completed";
                    await AddTimelineLogAsync(
                        requestId,
                        "Completed",
                        $"รับโลหิตครบตามจำนวนที่ขอ {receivedQuantity}/{requestedQuantity} Unit ปิดงานคำขอเรียบร้อยแล้ว",
                        CurrentUserId,
                        " (ปิดงานอัตโนมัติ)"
                    );
                }
            }
        }
        #endregion

        #region Phase 3.5 - API GET Timeline Logs สำหรับ Modal
        [HttpGet("requests/{id}/timeline")]
        public async Task<IActionResult> GetRequestTimeline(int id)
        {
            try
            {
                var logs = await _context.RequestStatusLogs
                    .Where(l => l.RequestId == id)
                    .OrderBy(l => l.CreatedAt)
                    .Select(l => new
                    {
                        l.Id,
                        l.RequestId,
                        l.Status,
                        l.Description,
                        l.ActionByUserId,
                        l.ActionByName,
                        CreatedAt = l.CreatedAt.ToString("yyyy-MM-dd HH:mm:ss")
                    })
                    .ToListAsync();

                return Ok(logs);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "เกิดข้อผิดพลาดในการดึงข้อมูล Timeline", error = ex.Message });
            }
        }
        #endregion

        [HttpPost("test-stock-alerts")]
        [Authorize(Roles = "HUB_ADMIN")]
        public async Task<IActionResult> TriggerStockAlertsManual()
        {
            try
            {
                var activeUsers = await _context.Users
                    .Where(u => u.IsReceiveAlert && !string.IsNullOrEmpty(u.OneplatformToken))
                    .ToListAsync();

                if (!activeUsers.Any())
                {
                    return Ok(new { success = false, message = "ℹ️ ไม่สามารถส่งทดสอบได้ เนื่องจากไม่พบผู้ใช้งานที่เปิดระบบรับแจ้งเตือนหรือผูก Token ไว้" });
                }

                var hospitals = await _context.Hospitals.ToListAsync();
                var minStocks = await _context.HospitalMinStocks.ToListAsync();

                var stockList = new List<StockQuantityUpdateDto>();
                var connection = _context.Database.GetDbConnection();
                bool wasClosed = connection.State == ConnectionState.Closed;
                if (wasClosed) await connection.OpenAsync();
                try
                {
                    using var command = connection.CreateCommand();
                    command.CommandText = "SELECT hospital_id, product_type, blood_group, quantity FROM hospital_blood_stocks";
                    using var reader = await command.ExecuteReaderAsync();
                    while (await reader.ReadAsync())
                    {
                        stockList.Add(new StockQuantityUpdateDto
                        {
                            HospitalId = reader.GetInt32(reader.GetOrdinal("hospital_id")),
                            ProductType = reader.GetString(reader.GetOrdinal("product_type")),
                            BloodGroup = reader.GetString(reader.GetOrdinal("blood_group")),
                            Quantity = reader.GetInt32(reader.GetOrdinal("quantity"))
                        });
                    }
                }
                finally
                {
                    if (wasClosed) await connection.CloseAsync();
                }

                int minStockAlertCount = 0;
                foreach (var h in hospitals)
                {
                    var hospitalMins = minStocks.Where(m => m.HospitalId == h.id).ToList();
                    var hospitalStocks = stockList.Where(s => s.HospitalId == h.id).ToList();

                    foreach (var min in hospitalMins)
                    {
                        if (string.IsNullOrEmpty(min.ProductCode)) continue;
                        string pCode = min.ProductCode.ToUpper();

                        int cO = hospitalStocks.Where(s => s.ProductType.ToUpper() == pCode && s.BloodGroup.ToUpper() == "O").Sum(s => s.Quantity);
                        int cA = hospitalStocks.Where(s => s.ProductType.ToUpper() == pCode && s.BloodGroup.ToUpper() == "A").Sum(s => s.Quantity);
                        int cB = hospitalStocks.Where(s => s.ProductType.ToUpper() == pCode && s.BloodGroup.ToUpper() == "B").Sum(s => s.Quantity);
                        int cAB = hospitalStocks.Where(s => s.ProductType.ToUpper() == pCode && s.BloodGroup.ToUpper() == "AB").Sum(s => s.Quantity);

                        string alert = "";
                        if (cO <= min.MinO && min.MinO > 0) alert += $" หมู่ O ({cO}/{min.MinO})";
                        if (cA <= min.MinA && min.MinA > 0) alert += $" หมู่ A ({cA}/{min.MinA})";
                        if (cB <= min.MinB && min.MinB > 0) alert += $" หมู่ B ({cB}/{min.MinB})";
                        if (cAB <= min.MinAb && min.MinAb > 0) alert += $" หมู่ AB ({cAB}/{min.MinAb})";

                        if (!string.IsNullOrEmpty(alert))
                        {
                            var targetUsers = activeUsers.Where(u => u.HospitalId == h.id).ToList();
                            string msg = $"⚠️ [แจ้งเตือนคลังเลือดต่ำ]\nรพ.{h.name}\nผลิตภัณฑ์ {min.ProductCode} ต่ำกว่าเกณฑ์:{alert}";

                            foreach (var user in targetUsers)
                            {
                                //await _oneplatform.SendToUserAsync(user.OneplatformToken, msg, user.OneplatformToken);
                                minStockAlertCount++;
                            }
                        }
                    }
                }

                int expiredAlertCount = 0;
                var targetDate = DateTime.Today.AddDays(7);
                var expiringUnits = await _context.BloodUnits
                    .Where(b => b.Status == "Available" && b.ExpiryDate.Date <= targetDate && b.ExpiryDate.Date >= DateTime.Today)
                    .ToListAsync();

                var groupedByHospital = expiringUnits.GroupBy(b => b.HospitalId);
                foreach (var group in groupedByHospital)
                {
                    var targetUsers = activeUsers.Where(u => u.HospitalId == group.Key).ToList();
                    if (targetUsers.Any())
                    {
                        string msg = $"⏳ [เลือดใกล้หมดอายุ]\nโรงพยาบาลของคุณมีเลือดใกล้หมดอายุภายใน 7 วัน จำนวน {group.Count()} ยูนิต โปรดตรวจสอบคลัง";
                        foreach (var user in targetUsers)
                        {
                            //await _oneplatform.SendToUserAsync(user.OneplatformToken, msg, user.OneplatformToken);
                            expiredAlertCount++;
                        }
                    }
                }

                return Ok(new
                {
                    success = true,
                    message = "🚀 ประมวลผลและยิงสัญญาณแจ้งเตือนแมนนวลเสร็จสิ้น!",
                    details = $"ยิงแจ้งเตือนคลังต่ำเกณฑ์ {minStockAlertCount} ครั้ง และเลือดใกล้หมดอายุ {expiredAlertCount} ครั้ง"
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, error = ex.Message });
            }
        }

        [HttpGet("hospitals")]
        public async Task<ActionResult<IEnumerable<Hospital>>> GetHospitals()
        {
            return await _context.Hospitals.ToListAsync();
        }

        [HttpPost("hospitals/create")]
        public async Task<ActionResult<Hospital>> CreateHospital([FromBody] Hospital hospital)
        {
            if (hospital == null) return BadRequest("ข้อมูลโรงพยาบาลไม่ถูกต้อง");

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                _context.Hospitals.Add(hospital);
                await _context.SaveChangesAsync();

                var activeProducts = await _context.BloodProducts.ToListAsync();
                foreach (var product in activeProducts)
                {
                    _context.HospitalMinStocks.Add(new HospitalMinStock
                    {
                        HospitalId = hospital.id,
                        ProductCode = product.ProductCode,
                        MinO = 0,
                        LimitO = 0,
                        MinA = 0,
                        LimitA = 0,
                        MinB = 0,
                        LimitB = 0,
                        MinAb = 0,
                        LimitAb = 0
                    });
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
                return Ok(hospital);
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, $"เกิดข้อผิดพลาดในการเพิ่มโรงพยาบาล: {ex.Message}");
            }
        }

        [HttpGet("stock/summary")]
        public async Task<IActionResult> GetHospitalsStock()
        {
            try
            {
                var hospitals = await _context.Hospitals.ToListAsync();
                var minStocks = await _context.HospitalMinStocks.ToListAsync();

                var stockList = new List<(int HospitalId, string ProductType, string BloodGroup, string Source, int Quantity)>();
                var connection = _context.Database.GetDbConnection();
                bool wasClosed = connection.State == ConnectionState.Closed;

                if (wasClosed) await connection.OpenAsync();
                try
                {
                    using var command = connection.CreateCommand();
                    command.CommandText = "SELECT hospital_id, product_type, blood_group, source, quantity FROM hospital_blood_stocks";
                    using var reader = await command.ExecuteReaderAsync();
                    while (await reader.ReadAsync())
                    {
                        stockList.Add((
                            HospitalId: reader.GetInt32(reader.GetOrdinal("hospital_id")),
                            ProductType: reader.GetString(reader.GetOrdinal("product_type")),
                            BloodGroup: reader.GetString(reader.GetOrdinal("blood_group")),
                            Source: reader.IsDBNull(reader.GetOrdinal("source")) ? "CENTER" : reader.GetString(reader.GetOrdinal("source")),
                            Quantity: reader.GetInt32(reader.GetOrdinal("quantity"))
                        ));
                    }
                }
                finally
                {
                    if (wasClosed) await connection.CloseAsync();
                }

                var result = hospitals.Select(h => {
                    var hospitalMins = minStocks.Where(m => m.HospitalId == h.id).ToList();
                    var hospitalStocks = stockList.Where(s => s.HospitalId == h.id).ToList();

                    var productTypes = hospitalStocks.Select(s => s.ProductType.ToUpper()).Distinct().ToList();
                    var currentStockDict = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);

                    foreach (var pType in productTypes)
                    {
                        var pStocks = hospitalStocks.Where(s => s.ProductType.Equals(pType, StringComparison.OrdinalIgnoreCase)).ToList();
                        var activeSources = pStocks.Select(s => s.Source.ToUpper()).Distinct().ToList();
                        var sourceStockMap = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);

                        foreach (var src in activeSources)
                        {
                            var srcStocks = pStocks.Where(s => s.Source.Equals(src, StringComparison.OrdinalIgnoreCase)).ToList();
                            sourceStockMap[src] = new
                            {
                                O = srcStocks.Where(x => x.BloodGroup.ToUpper() == "O").Sum(x => x.Quantity),
                                A = srcStocks.Where(x => x.BloodGroup.ToUpper() == "A").Sum(x => x.Quantity),
                                B = srcStocks.Where(x => x.BloodGroup.ToUpper() == "B").Sum(x => x.Quantity),
                                AB = srcStocks.Where(x => x.BloodGroup.ToUpper() == "AB").Sum(x => x.Quantity)
                            };
                        }

                        currentStockDict[pType] = sourceStockMap;
                    }

                    var minStockDict = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
                    foreach (var m in hospitalMins)
                    {
                        if (!string.IsNullOrEmpty(m.ProductCode))
                        {
                            string code = m.ProductCode.Trim().ToUpper();
                            minStockDict[code] = new
                            {
                                O = m.MinO,
                                LimitO = m.LimitO,
                                A = m.MinA,
                                LimitA = m.LimitA,
                                B = m.MinB,
                                LimitB = m.LimitB,
                                AB = m.MinAb,
                                LimitAb = m.LimitAb
                            };
                        }
                    }

                    return new
                    {
                        HospitalId = h.id,
                        HospitalName = h.name,
                        HospitalType = h.type,
                        CurrentStock = currentStockDict,
                        MinStock = minStockDict
                    };
                }).ToList();

                return Ok(result);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "เกิดข้อผิดพลาดภายในระบบหลังบ้าน", error = ex.Message });
            }
        }

        // ============================================================
        // ประวัติการเปลี่ยนยอดคลังแบบนับจำนวน (hospital_stock_movements)
        // ออกแบบให้ "ไม่ทำให้การบันทึกยอดล้ม": อ่านยอดก่อนเปิด transaction และเขียน log หลัง commit
        // ถ้ายังไม่ได้รัน Scripts/002_create_blood_sources.sql จะข้ามการบันทึก log แล้วเขียน warning แทน
        // ============================================================
        private static string StockKey(int hospitalId, string productType, string bloodGroup, string source) =>
            $"{hospitalId}|{(productType ?? string.Empty).Trim().ToUpperInvariant()}|" +
            $"{(bloodGroup ?? string.Empty).Trim().ToUpperInvariant()}|{(source ?? string.Empty).Trim().ToUpperInvariant()}";

        private HospitalStockMovement NewStockMovement(int hospitalId, string productType, string bloodGroup,
            string source, int before, int after, string action) => new HospitalStockMovement
        {
            HospitalId = hospitalId,
            ProductType = productType ?? string.Empty,
            BloodGroup = bloodGroup ?? string.Empty,
            Source = source ?? "CENTER",
            QtyBefore = before,
            QtyAfter = after,
            Delta = after - before,
            Action = action,
            UserId = CurrentUserId,
            CreatedAt = DateTime.Now
        };

        private async Task<Dictionary<string, int>?> TryReadStockQuantitiesAsync(IEnumerable<int> hospitalIds)
        {
            var ids = hospitalIds.Where(id => id > 0).Distinct().ToList();
            if (ids.Count == 0) return null;

            var connection = _context.Database.GetDbConnection();
            var wasClosed = connection.State == ConnectionState.Closed;
            try
            {
                if (wasClosed) await connection.OpenAsync();
                using var command = connection.CreateCommand();
                var paramNames = new List<string>();
                for (var i = 0; i < ids.Count; i++)
                {
                    var p = command.CreateParameter();
                    p.ParameterName = $"@h{i}";
                    p.Value = ids[i];
                    command.Parameters.Add(p);
                    paramNames.Add(p.ParameterName);
                }
                command.CommandText =
                    "SELECT hospital_id, product_type, blood_group, source, quantity FROM hospital_blood_stocks " +
                    $"WHERE hospital_id IN ({string.Join(",", paramNames)})";

                var result = new Dictionary<string, int>();
                using var reader = await command.ExecuteReaderAsync();
                while (await reader.ReadAsync())
                {
                    var source = reader.IsDBNull(3) ? "CENTER" : reader.GetString(3);
                    var key = StockKey(reader.GetInt32(0), reader.GetString(1), reader.GetString(2), source);
                    result[key] = (result.TryGetValue(key, out var existing) ? existing : 0) + reader.GetInt32(4);
                }
                return result;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Stock movement log: อ่านยอดคลังก่อนบันทึกไม่สำเร็จ จะข้ามการบันทึกประวัติ");
                return null;
            }
            finally
            {
                if (wasClosed) await connection.CloseAsync();
            }
        }

        private async Task TryLogStockMovementsAsync(List<HospitalStockMovement> movements)
        {
            if (movements == null || movements.Count == 0) return;
            try
            {
                _context.HospitalStockMovements.AddRange(movements);
                await _context.SaveChangesAsync();
            }
            catch (Exception ex)
            {
                foreach (var m in movements)
                    _context.Entry(m).State = EntityState.Detached;
                _logger.LogWarning(ex, "Stock movement log: บันทึกประวัติยอดคลังไม่สำเร็จ ({Count} รายการ)", movements.Count);
            }
        }

        [HttpPost("inventory/update-quantity")]
        [Authorize(Roles = "HUB_ADMIN,NODE_ADMIN,COMMUNITY_ADMIN")]
        public async Task<IActionResult> UpdateStockQuantity([FromBody] List<StockQuantityUpdateDto> payload)
        {
            if (payload == null || !payload.Any())
                return BadRequest(new { status = "error", message = "No payload data." });

            // HUB_ADMIN จัดการยอดคลังของโรงพยาบาลใดก็ได้
            // NODE_ADMIN / COMMUNITY_ADMIN จัดการได้เฉพาะโรงพยาบาลที่ผูกกับ JWT ของตนเอง
            if (!IsHubAdmin && !CurrentHospitalId.HasValue)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    status = "error",
                    message = "ไม่พบ Hospital ID ของผู้ใช้งาน จึงไม่สามารถบันทึกยอดคลังเลือดได้"
                });
            }

            if (payload.Any(item => item == null || item.HospitalId <= 0))
            {
                return BadRequest(new
                {
                    status = "error",
                    message = "ข้อมูล Hospital ID ไม่ถูกต้อง"
                });
            }

            foreach (var item in payload)
            {
                if (!CanAccessHospital(item.HospitalId))
                    return ForbiddenScope();
            }

            // อ่านยอดก่อนแก้ไว้สำหรับบันทึกประวัติ (ไม่กระทบการบันทึกยอดถ้าอ่านไม่สำเร็จ)
            var stockBefore = await TryReadStockQuantitiesAsync(payload.Select(p => p.HospitalId));
            var movements = new List<HospitalStockMovement>();

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                foreach (var item in payload)
                {
                    var source = string.IsNullOrWhiteSpace(item.Source) ? "CENTER" : item.Source.ToUpper();

                    string sql = @"
                INSERT INTO hospital_blood_stocks (hospital_id, product_type, blood_group, source, quantity, last_updated)
                VALUES ({0}, {1}, {2}, {3}, {4}, CURRENT_TIMESTAMP)
                ON DUPLICATE KEY UPDATE
                    quantity = VALUES(quantity),
                    last_updated = CURRENT_TIMESTAMP;";

                    await _context.Database.ExecuteSqlRawAsync(sql, item.HospitalId, item.ProductType, item.BloodGroup, source, item.Quantity);

                    if (stockBefore != null)
                    {
                        var key = StockKey(item.HospitalId, item.ProductType, item.BloodGroup, source);
                        var before = stockBefore.TryGetValue(key, out var q) ? q : 0;
                        stockBefore[key] = item.Quantity;
                        if (item.Quantity != before)
                            movements.Add(NewStockMovement(item.HospitalId, item.ProductType, item.BloodGroup, source, before, item.Quantity, "ADJUST"));
                    }
                }
                await transaction.CommitAsync();
                await TryLogStockMovementsAsync(movements);
                return Ok(new { status = "success", message = "อัปเดตยอดคลังเลือดเรียบร้อยแล้ว" });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { status = "error", message = "Database error: " + ex.Message });
            }
        }

        // Quick Update: เพิ่มจำนวนจากยอดเดิม โดยแยกจาก update-quantity
        // ซึ่งใช้บันทึกยอดรวมแบบกำหนดค่าโดยตรงจากหน้า Dashboard
        [HttpPost("inventory/quick-add")]
        [Authorize(Roles = "HUB_ADMIN,NODE_ADMIN,COMMUNITY_ADMIN")]
        public async Task<IActionResult> QuickAddStockQuantity([FromBody] List<StockQuantityUpdateDto> payload)
        {
            if (payload == null || payload.Count == 0)
                return BadRequest(new { status = "error", message = "ไม่มีข้อมูลจำนวนเลือดที่ต้องการเพิ่ม" });

            if (!IsHubAdmin && !CurrentHospitalId.HasValue)
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    status = "error",
                    message = "ไม่พบ Hospital ID ของผู้ใช้งาน"
                });

            if (payload.Any(item => item == null || item.HospitalId <= 0 ||
                                    string.IsNullOrWhiteSpace(item.ProductType) ||
                                    string.IsNullOrWhiteSpace(item.BloodGroup) ||
                                    item.Quantity < 0))
                return BadRequest(new { status = "error", message = "ข้อมูลจำนวนเลือดไม่ถูกต้อง" });

            foreach (var item in payload)
            {
                if (!CanAccessHospital(item.HospitalId))
                    return ForbiddenScope();
            }

            // อ่านยอดก่อนเพิ่มไว้สำหรับบันทึกประวัติ (ไม่กระทบการบันทึกยอดถ้าอ่านไม่สำเร็จ)
            var stockBefore = await TryReadStockQuantitiesAsync(payload.Select(p => p.HospitalId));
            var movements = new List<HospitalStockMovement>();

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                foreach (var item in payload)
                {
                    var source = string.IsNullOrWhiteSpace(item.Source)
                        ? "CENTER"
                        : item.Source.Trim().ToUpperInvariant();

                    if (stockBefore != null && item.Quantity > 0)
                    {
                        var key = StockKey(item.HospitalId, item.ProductType, item.BloodGroup, source);
                        var before = stockBefore.TryGetValue(key, out var q) ? q : 0;
                        var after = before + item.Quantity;
                        stockBefore[key] = after;
                        movements.Add(NewStockMovement(item.HospitalId, item.ProductType.Trim().ToUpperInvariant(),
                            item.BloodGroup.Trim().ToUpperInvariant(), source, before, after, "QUICK_ADD"));
                    }

                    string sql = @"
                        INSERT INTO hospital_blood_stocks
                            (hospital_id, product_type, blood_group, source, quantity, last_updated)
                        VALUES ({0}, {1}, {2}, {3}, {4}, CURRENT_TIMESTAMP)
                        ON DUPLICATE KEY UPDATE
                            quantity = quantity + VALUES(quantity),
                            last_updated = CURRENT_TIMESTAMP;";

                    await _context.Database.ExecuteSqlRawAsync(
                        sql,
                        item.HospitalId,
                        item.ProductType.Trim().ToUpperInvariant(),
                        item.BloodGroup.Trim().ToUpperInvariant(),
                        source,
                        item.Quantity);
                }

                await transaction.CommitAsync();
                await TryLogStockMovementsAsync(movements);
                return Ok(new { status = "success", message = "เพิ่มจำนวนถุงเลือดเข้าคลังเรียบร้อยแล้ว" });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { status = "error", message = "Database error: " + ex.Message });
            }
        }

        [HttpGet("inventory")]
        public async Task<ActionResult<IEnumerable<BloodUnit>>> GetInventory()
        {
            // HUB เห็นทุกโรงพยาบาล / ผู้ใช้อื่นเห็นเฉพาะถุงในคลังของโรงพยาบาลตนเอง
            if (IsHubAdmin)
                return await _context.BloodUnits.AsNoTracking().ToListAsync();
            if (!CurrentHospitalId.HasValue)
                return new List<BloodUnit>();
            var hospitalId = CurrentHospitalId.Value;
            return await _context.BloodUnits.AsNoTracking().Where(u => u.HospitalId == hospitalId).ToListAsync();
        }

        // 🔍 API สำหรับตรวจสอบสถานะและข้อมูลถุงเลือดก่อนตัดจ่ายหน้างาน
        [HttpGet("inventory/check-bag/{bagNumber}")]
        public async Task<IActionResult> CheckBagDetails(string bagNumber, [FromQuery] int hospitalId)
        {
            var cleanBagNum = bagNumber.Trim().ToUpper();
            var bloodUnit = await _context.BloodUnits.FirstOrDefaultAsync(bu => bu.BagNumber.ToUpper() == cleanBagNum);

            if (bloodUnit == null)
            {
                return NotFound(new { message = $"❌ ไม่พบหมายเลขถุงเลือด {cleanBagNum} ในระบบ" });
            }

            if (hospitalId > 0 && bloodUnit.HospitalId != hospitalId)
            {
                return BadRequest(new { message = $"⚠️ ถุงเลือด {cleanBagNum} อยู่ที่โรงพยาบาลอื่น ไม่สามารถตัดจ่ายในคลังนี้ได้" });
            }

            if (bloodUnit.Status == "Transfused" || bloodUnit.Status == "Used")
            {
                return BadRequest(new { message = $"⚠️ ไม่สามารถจ่ายถุงเลือดนี้ได้ ถุงเลือดเลขที่ {cleanBagNum} ถูกบันทึกการใช้งานแล้ว" });
            }

            if (bloodUnit.Status != "Available")
            {
                return BadRequest(new { message = $"⚠️ ถุงเลือด {cleanBagNum} อยู่ในสถานะ {bloodUnit.Status} ไม่พร้อมสำหรับการตัดจ่าย" });
            }

            BloodRequest? linkedRequest = null;
            if (bloodUnit.BloodRequestId.HasValue && bloodUnit.BloodRequestId.Value > 0)
            {
                linkedRequest = await _context.BloodRequests.FindAsync(bloodUnit.BloodRequestId.Value);
            }

            bool isPatientRequest = linkedRequest != null && string.Equals(linkedRequest.RequestType, "Patient", StringComparison.OrdinalIgnoreCase);

            return Ok(new
            {
                bagNumber = bloodUnit.BagNumber,
                bloodType = bloodUnit.BloodType,
                productCode = bloodUnit.ProductCode,
                status = bloodUnit.Status,
                hospitalId = bloodUnit.HospitalId,
                isPatientRequest = isPatientRequest,
                requestId = linkedRequest?.Id,
                patientName = isPatientRequest ? linkedRequest?.PatientName : "",
                hn = isPatientRequest ? linkedRequest?.PatientName : "",
                diagnosis = isPatientRequest ? linkedRequest?.Diagnosis : "",
                requestHb = isPatientRequest ? linkedRequest?.HbLevel : null,
                requestHct = isPatientRequest ? linkedRequest?.HctLevel : null
            });
        }

        // 🎯 1. API สแกนรับถุงเลือดเข้าคลัง
        [HttpPost("inventory/add-batch")]
        [Authorize(Roles = "HUB_ADMIN,NODE_ADMIN,COMMUNITY_ADMIN")]
        public async Task<IActionResult> AddBloodUnitBatch([FromBody] List<BloodUnit> units)
        {
            if (units == null || !units.Any())
            {
                return BadRequest(new { message = "ไม่มีข้อมูลถุงเลือดที่ส่งมา" });
            }

            // HUB_ADMIN สามารถรับเข้าคลังให้โรงพยาบาลใดก็ได้ตาม HospitalId ที่ส่งมา
            // NODE_ADMIN / COMMUNITY_ADMIN ต้องรับเข้าคลังของโรงพยาบาลตนเองเท่านั้น
            if (!IsHubAdmin && !CurrentHospitalId.HasValue)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    message = "ไม่พบ Hospital ID ของผู้ใช้งาน ไม่สามารถรับถุงเลือดเข้าคลังได้"
                });
            }

            var normalizedIncomingBags = units
                .Where(u => !string.IsNullOrWhiteSpace(u.BagNumber))
                .Select(u => u.BagNumber.Trim().ToUpperInvariant())
                .ToList();
            if (normalizedIncomingBags.Count != units.Count ||
                normalizedIncomingBags.Distinct(StringComparer.OrdinalIgnoreCase).Count() != normalizedIncomingBags.Count)
            {
                return BadRequest(new { message = "พบหมายเลขถุงเลือดว่างหรือซ้ำกันในรายการรับเข้า" });
            }

            foreach (var unit in units)
            {
                unit.BagNumber = unit.BagNumber.Trim().ToUpperInvariant();
                if (unit.HospitalId <= 0)
                {
                    if (IsHubAdmin)
                    {
                        unit.HospitalId = 1;
                    }
                    else
                    {
                        return BadRequest(new
                        {
                            message = "กรุณาระบุ Hospital ID ของคลังที่จะรับถุงเลือด"
                        });
                    }
                }

                if (!CanAccessHospital(unit.HospitalId))
                {
                    return StatusCode(StatusCodes.Status403Forbidden, new
                    {
                        message = "ไม่มีสิทธิ์รับถุงเลือดเข้าคลังของโรงพยาบาลนี้"
                    });
                }

                if (string.IsNullOrWhiteSpace(unit.BagNumber))
                {
                    return BadRequest(new { message = "หมายเลขถุงเลือดห้ามเป็นค่าว่าง" });
                }
            }

            // อ่านยอดคลังก่อนเปิด transaction สำหรับบันทึก EXCHANGE_IN ของถุงแลกเปลี่ยน
            var intakeStockBefore = await TryReadStockQuantitiesAsync(units.Select(u => u.HospitalId).Distinct());
            var intakeMovements = new List<HospitalStockMovement>();

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var processedUnits = new List<BloodUnit>();

                foreach (var unit in units)
                {
                    string source = string.IsNullOrWhiteSpace(unit.Source) ? "CENTER" : unit.Source.Trim().ToUpper();
                    string pCode = string.IsNullOrWhiteSpace(unit.ProductCode) ? "PRC" : unit.ProductCode.Trim().ToUpper();
                    string bType = string.IsNullOrWhiteSpace(unit.BloodType) ? "O" : unit.BloodType.Trim().ToUpper();
                    int targetHospitalId = unit.HospitalId;

                    int? requestId = (unit.BloodRequestId.HasValue && unit.BloodRequestId.Value > 0)
                        ? unit.BloodRequestId.Value
                        : null;

                    var existingUnit = await _context.BloodUnits
                        .FirstOrDefaultAsync(b => b.BagNumber == unit.BagNumber);

                    BloodUnit currentUnit;

                    // ถุงที่อยู่ในคลังโรงพยาบาลอื่น: รับเข้าได้เฉพาะถุงที่จับคู่แลกเปลี่ยนมาให้โรงพยาบาลนี้และกำลังขนส่ง
                    // (เดิมสแกนเลขถุงของโรงพยาบาลอื่นแล้วระบบย้ายถุงมาเป็นของตนได้ โดยต้นทางไม่ถูกตัดยอด)
                    BloodExchangePost? receivingExchangePost = null;
                    if (existingUnit != null && existingUnit.HospitalId != targetHospitalId)
                    {
                        receivingExchangePost = await _context.BloodExchangePosts.FirstOrDefaultAsync(p =>
                            p.BagNumber == unit.BagNumber && p.Status == "MATCHED" && p.TargetHospitalId == targetHospitalId);
                        if (receivingExchangePost == null ||
                            !string.Equals(existingUnit.Status, "InTransit", StringComparison.OrdinalIgnoreCase))
                        {
                            return BadRequest(new { message = $"ถุง {unit.BagNumber} อยู่ในคลังของโรงพยาบาลอื่น ไม่สามารถรับเข้าได้ (รับได้เฉพาะถุงที่จับคู่แลกเปลี่ยนมาให้โรงพยาบาลนี้)" });
                        }
                        // ถุงแลกเปลี่ยนใช้ข้อมูลของถุงจริง ป้องกันข้อมูลถุงและยอดคลังผิดจากค่าที่กรอกตอนสแกน
                        var exType = (existingUnit.BloodType ?? string.Empty).Trim().ToUpperInvariant();
                        var exProduct = (existingUnit.ProductCode ?? "PRC").Trim().ToUpperInvariant();
                        if (!string.Equals(bType, exType, StringComparison.OrdinalIgnoreCase) ||
                            !string.Equals(pCode, exProduct, StringComparison.OrdinalIgnoreCase))
                        {
                            return BadRequest(new { message = $"ถุง {unit.BagNumber} เป็นถุงแลกเปลี่ยน {exProduct} หมู่ {exType} แต่ข้อมูลที่กรอกเป็น {pCode} หมู่ {bType} กรุณาตรวจสอบถุงและแก้ไขข้อมูลให้ตรงก่อนรับเข้า" });
                        }
                        bType = exType;
                        pCode = exProduct;
                        source = NormalizeStockSource(existingUnit.Source);
                        receivingExchangePost.Status = "COMPLETED";
                    }

                    if (existingUnit != null && existingUnit.HospitalId == targetHospitalId &&
                        string.Equals(existingUnit.Status, "Available", StringComparison.OrdinalIgnoreCase))
                    {
                        return BadRequest(new { message = $"ถุง {unit.BagNumber} มีอยู่ในคลังนี้และพร้อมใช้งานแล้ว ไม่สามารถรับซ้ำเพื่อเพิ่มยอดได้" });
                    }

                    // ถุงที่อยู่ในสถานะ InTransit สามารถสแกนรับเข้าคลังจากหน้านี้ได้โดยตรง
                    // ไม่ต้องผ่านเมนู "รอตรวจรับเลือด" ตาม workflow ที่กำหนด
                    // แต่ถ้ายังเป็น Approved (ยังไม่ถูกส่งออก) ให้ปฏิเสธการรับเข้าคลัง
                    if (existingUnit != null && existingUnit.BloodRequestId.HasValue &&
                        string.Equals(existingUnit.Status, "Approved", StringComparison.OrdinalIgnoreCase))
                    {
                        return BadRequest(new { message = $"ถุง {unit.BagNumber} ผูกกับใบจ่าย #{existingUnit.BloodRequestId.Value} แต่ยังไม่อยู่ในสถานะ Transit จึงยังรับเข้าคลังไม่ได้" });
                    }

                    string? previousStatus = existingUnit?.Status;
                    if (existingUnit != null)
                    {
                        existingUnit.Status = "Available";
                        existingUnit.HospitalId = targetHospitalId;
                        existingUnit.BloodType = bType;
                        existingUnit.ProductCode = pCode;
                        existingUnit.Source = source;
                        if (requestId.HasValue) existingUnit.BloodRequestId = requestId;

                        currentUnit = existingUnit;
                    }
                    else
                    {
                        unit.Id = 0;
                        unit.Status = "Available";
                        unit.HospitalId = targetHospitalId;
                        unit.BloodType = bType;
                        unit.ProductCode = pCode;
                        unit.Source = source;
                        unit.BloodRequestId = requestId;

                        _context.BloodUnits.Add(unit);
                        currentUnit = unit;
                    }

                    processedUnits.Add(currentUnit);

                    string sqlUpsert = @"
                        INSERT INTO hospital_blood_stocks (hospital_id, product_type, blood_group, source, quantity, last_updated) 
                        VALUES ({0}, {1}, {2}, {3}, 1, CURRENT_TIMESTAMP) 
                        ON DUPLICATE KEY UPDATE 
                            quantity = quantity + 1, 
                            last_updated = CURRENT_TIMESTAMP;";

                    await _context.Database.ExecuteSqlRawAsync(sqlUpsert, targetHospitalId, pCode, bType, source);

                    // ถุงแลกเปลี่ยน: บันทึกประวัติยอดคลัง EXCHANGE_IN (นับต่อเนื่องถ้าสแกนหลายถุงชุดเดียวกัน)
                    if (receivingExchangePost != null && intakeStockBefore != null)
                    {
                        var key = StockKey(targetHospitalId, pCode, bType, source);
                        var qty = intakeStockBefore.TryGetValue(key, out var q) ? q : 0;
                        intakeStockBefore[key] = qty + 1;
                        intakeMovements.Add(NewStockMovement(targetHospitalId, pCode, bType, source, qty, qty + 1, "EXCHANGE_IN"));
                    }
                }

                await _context.SaveChangesAsync();

                foreach (var unit in processedUnits)
                {
                    _context.BloodUnitHistories.Add(new BloodUnitHistory
                    {
                        BloodUnitId = unit.Id,
                        BagNumber = unit.BagNumber,
                        LocationId = unit.HospitalId,
                        UserId = CurrentUserId,
                        ActionType = "Receive",
                        OldStatus = "InTransit",
                        NewStatus = "Available",
                        Remarks = $"สแกนรับถุงโลหิตเข้าคลังเรียบร้อย (แหล่งที่มา: {unit.Source})"
                    });

                    if (unit.BloodRequestId.HasValue && unit.BloodRequestId.Value > 0)
                    {
                        int reqId = unit.BloodRequestId.Value;
                        await AddTimelineLogAsync(reqId, "Received", $"รพ.ปลายทางสแกนรับถุงเลือด {unit.BagNumber} เข้าคลังแล้ว", CurrentUserId);

                        // ใช้ Business Rule กลางในการคำนวณ Outstanding / Completed
                        // ห้ามใช้จำนวน BloodUnit ที่ผูกกับ Request เป็นตัวตัดสิน Completed
                        await RecalculateBloodRequestStatusAsync(reqId);
                    }
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
                await TryLogStockMovementsAsync(intakeMovements);

                return Ok(new { message = "✅ บันทึกถุงเลือดเข้าคลัง อัปเดตสถานะขนส่งสำเร็จ และลง Timeline เรียบร้อย" });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                string detailError = ex.InnerException != null ? ex.InnerException.Message : ex.Message;
                return StatusCode(500, new { message = $"เกิดข้อผิดพลาด: {ex.Message}", detail = detailError });
            }
        }

        // ============================================================
        // แก้ไขข้อมูลถุงที่สแกนรับเข้าคลังผิด (เลขถุง / ผลิตภัณฑ์ / หมู่เลือด / แหล่งที่มา / วันหมดอายุ)
        // - แก้ได้: รพ.เจ้าของคลัง หรือ HUB, ถุงสถานะ Available, ไม่ผูกใบคำขอ, ไม่เคยส่งขนส่ง/ใช้
        // - เปลี่ยนผลิตภัณฑ์/หมู่เลือด/แหล่งที่มา → ย้ายยอดคลัง (เดิม −1 / ใหม่ +1) ใน transaction เดียว
        //   และบันทึก hospital_stock_movements (CORRECTION_OUT / CORRECTION_IN)
        // - บันทึก bloodunithistories ActionType = "IntakeCorrection" (ค่าเดิม/ค่าใหม่ + เหตุผล + ผู้แก้)
        // ============================================================
        private static readonly string[] IntakeCorrectionBloodTypes = { "O", "A", "B", "AB" };
        private static readonly string[] HubAllocationActionTypes = { "ApproveAllocation", "ApproveOutstandingAllocation" };

        // ถุงที่ HUB เคยจัดสรรในใบคำขอ แต่ปัจจุบันอยู่ที่คลังปลายทาง (รวมถุงที่ระบบตรวจ Pickup Deadline รุ่นเก่าปลดออกจากใบ)
        // แก้ข้อมูลรับเข้าที่ปลายทางไม่ได้ — ถุงที่กลับมาอยู่คลัง HUB แล้วยังแก้ได้
        [HttpGet("inventory/units/hub-allocated")]
        public async Task<IActionResult> GetHubAllocatedUnitIds([FromQuery] int hospitalId)
        {
            if (hospitalId <= 0)
                return BadRequest(new { success = false, message = "กรุณาระบุ Hospital ID" });
            if (!CanAccessHospital(hospitalId))
                return ForbiddenScope();
            if (hospitalId == HubStockHospitalId)
                return Ok(new { success = true, unitIds = Array.Empty<int>() });

            var unitIds = await (
                from unit in _context.BloodUnits.AsNoTracking()
                where unit.HospitalId == hospitalId && unit.Status == "Available"
                where _context.BloodUnitHistories.Any(h => h.BloodUnitId == unit.Id && HubAllocationActionTypes.Contains(h.ActionType))
                select unit.Id).ToListAsync();

            return Ok(new { success = true, unitIds });
        }

        [HttpPut("inventory/units/{id:int}/correct")]
        [Authorize(Roles = "HUB_ADMIN,NODE_ADMIN,COMMUNITY_ADMIN")]
        public async Task<IActionResult> CorrectIntakeUnit(int id, [FromBody] IntakeCorrectionDto? dto)
        {
            if (dto == null)
                return BadRequest(new { success = false, message = "ข้อมูลไม่ถูกต้อง" });
            if (!CurrentUserId.HasValue)
                return Unauthorized(new { success = false, message = "ไม่พบข้อมูลผู้ใช้งานจาก Token" });

            var reason = NormalizeCorrectionReason(dto.Reason);
            if (reason == null)
                return BadRequest(new { success = false, message = "กรุณาระบุเหตุผลการแก้ไข" });

            var unit = await _context.BloodUnits.AsNoTracking().FirstOrDefaultAsync(u => u.Id == id);
            if (unit == null)
                return NotFound(new { success = false, message = "ไม่พบถุงเลือด" });
            if (!CanAccessHospital(unit.HospitalId))
                return ForbiddenScope();
            if (!string.Equals(unit.Status, "Available", StringComparison.OrdinalIgnoreCase))
                return BadRequest(new { success = false, message = $"แก้ไขได้เฉพาะถุงที่อยู่ในคลัง (Available) — ถุงนี้สถานะ {unit.Status}" });
            if (unit.BloodRequestId.HasValue && unit.BloodRequestId.Value > 0)
                return BadRequest(new { success = false, message = $"ถุงนี้รับเข้าจากใบจ่าย #{unit.BloodRequestId.Value} ของโรงพยาบาลศูนย์ แก้ไขที่คลังปลายทางไม่ได้ กรุณาติดต่อโรงพยาบาลศูนย์" });

            bool everShippedOrUsed = await _context.BloodUnitHistories.AsNoTracking()
                .AnyAsync(h => h.BloodUnitId == id && (h.ActionType == "Shipping" || h.ActionType == "Transfuse"));
            if (everShippedOrUsed)
                return BadRequest(new { success = false, message = "ถุงนี้เคยถูกส่งขนส่งหรือบันทึกใช้แล้ว จึงแก้ไขข้อมูลรับเข้าไม่ได้" });

            if (unit.HospitalId != HubStockHospitalId &&
                await _context.BloodUnitHistories.AsNoTracking()
                    .AnyAsync(h => h.BloodUnitId == id && HubAllocationActionTypes.Contains(h.ActionType)))
                return BadRequest(new { success = false, message = "ถุงนี้เป็นถุงที่โรงพยาบาลศูนย์จ่ายมาในใบคำขอ แก้ไขที่คลังปลายทางไม่ได้ กรุณาติดต่อโรงพยาบาลศูนย์" });

            // ---------- ค่าใหม่ ----------
            var newBag = (dto.BagNumber ?? string.Empty).Trim().ToUpperInvariant();
            var newProduct = (dto.ProductCode ?? string.Empty).Trim().ToUpperInvariant();
            var newType = (dto.BloodType ?? string.Empty).Trim().ToUpperInvariant();
            var newSource = (dto.Source ?? string.Empty).Trim().ToUpperInvariant();
            if (string.IsNullOrEmpty(newBag) || newBag.Length > 100)
                return BadRequest(new { success = false, message = "หมายเลขถุงเลือดไม่ถูกต้อง" });
            if (!IntakeCorrectionBloodTypes.Contains(newType))
                return BadRequest(new { success = false, message = "หมู่เลือดไม่ถูกต้อง" });
            if (string.IsNullOrEmpty(newSource) || newSource.Length > 20)
                return BadRequest(new { success = false, message = "แหล่งที่มาไม่ถูกต้อง" });
            if (!dto.ExpiryDate.HasValue || dto.ExpiryDate.Value.Year < 2000)
                return BadRequest(new { success = false, message = "กรุณาระบุวันหมดอายุ" });
            var newExpiry = dto.ExpiryDate.Value.Date;

            var oldBag = (unit.BagNumber ?? string.Empty).Trim().ToUpperInvariant();
            var oldProduct = (unit.ProductCode ?? "PRC").Trim().ToUpperInvariant();
            var oldType = (unit.BloodType ?? string.Empty).Trim().ToUpperInvariant();
            var oldSource = NormalizeStockSource(unit.Source);
            var oldExpiry = unit.ExpiryDate.Date;

            var changes = new List<object>();
            var changedLabels = new List<string>();
            void Track(string field, string label, object? before, object? after)
            {
                if (Equals(before, after)) return;
                changes.Add(new { field, label, oldValue = before, newValue = after });
                changedLabels.Add(label);
            }
            Track("bagNumber", "หมายเลขถุง", oldBag, newBag);
            Track("productCode", "ผลิตภัณฑ์", oldProduct, newProduct);
            Track("bloodType", "หมู่เลือด", oldType, newType);
            Track("source", "แหล่งที่มา", oldSource, newSource);
            Track("expiryDate", "วันหมดอายุ",
                oldExpiry.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture),
                newExpiry.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture));
            if (changes.Count == 0)
                return BadRequest(new { success = false, message = "ไม่มีข้อมูลที่เปลี่ยนแปลง" });

            if (newProduct != oldProduct && !await _context.BloodProducts.AnyAsync(p => p.ProductCode == newProduct))
                return BadRequest(new { success = false, message = $"ไม่พบผลิตภัณฑ์ {newProduct} ในระบบ" });

            if (newSource != oldSource)
            {
                bool sourceOk;
                try
                {
                    sourceOk = await _context.BloodSources.AnyAsync(s => s.Code == newSource);
                }
                catch (Exception ex)
                {
                    // ยังไม่ติดตั้งตาราง blood_sources → ใช้ค่า fallback
                    _logger.LogWarning(ex, "Intake correction: อ่าน blood_sources ไม่สำเร็จ ใช้ค่า fallback CENTER / RED_CROSS");
                    sourceOk = newSource is "CENTER" or "RED_CROSS";
                }
                if (!sourceOk)
                    return BadRequest(new { success = false, message = $"ไม่พบแหล่งที่มา {newSource} ในทะเบียน" });
            }

            if (newBag != oldBag && await _context.BloodUnits.AnyAsync(u => u.Id != id && u.BagNumber.ToUpper() == newBag))
                return BadRequest(new { success = false, message = $"หมายเลขถุง {newBag} มีอยู่ในระบบแล้ว" });

            bool stockKeyChanged = newProduct != oldProduct || newType != oldType || newSource != oldSource;
            var stockBefore = stockKeyChanged ? await TryReadStockQuantitiesAsync(new[] { unit.HospitalId }) : null;
            var movements = new List<HospitalStockMovement>();

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                // อัปเดตแบบมีเงื่อนไข: ถ้าถุงถูกจ่าย/ใช้/แก้ไประหว่างนี้ จะไม่มีแถวถูกแก้
                var affected = await _context.BloodUnits
                    .Where(u => u.Id == id && u.Status == "Available" && u.HospitalId == unit.HospitalId &&
                                u.BloodRequestId == null && u.BagNumber == unit.BagNumber)
                    .ExecuteUpdateAsync(setters => setters
                        .SetProperty(u => u.BagNumber, newBag)
                        .SetProperty(u => u.ProductCode, newProduct)
                        .SetProperty(u => u.BloodType, newType)
                        .SetProperty(u => u.Source, newSource)
                        .SetProperty(u => u.ExpiryDate, newExpiry));
                if (affected == 0)
                {
                    await transaction.RollbackAsync();
                    return Conflict(new { success = false, message = "ข้อมูลถุงเปลี่ยนไประหว่างแก้ไข กรุณาโหลดรายการใหม่แล้วลองอีกครั้ง" });
                }

                if (stockKeyChanged)
                {
                    await _context.Database.ExecuteSqlRawAsync(@"
                        UPDATE hospital_blood_stocks
                        SET quantity = GREATEST(0, quantity - 1), last_updated = CURRENT_TIMESTAMP
                        WHERE hospital_id = {0} AND product_type = {1} AND blood_group = {2} AND source = {3} AND quantity > 0;",
                        unit.HospitalId, oldProduct, oldType, oldSource);
                    await _context.Database.ExecuteSqlRawAsync(@"
                        INSERT INTO hospital_blood_stocks (hospital_id, product_type, blood_group, source, quantity, last_updated)
                        VALUES ({0}, {1}, {2}, {3}, 1, CURRENT_TIMESTAMP)
                        ON DUPLICATE KEY UPDATE quantity = quantity + 1, last_updated = CURRENT_TIMESTAMP;",
                        unit.HospitalId, newProduct, newType, newSource);

                    if (stockBefore != null)
                    {
                        var oldKey = StockKey(unit.HospitalId, oldProduct, oldType, oldSource);
                        var newKey = StockKey(unit.HospitalId, newProduct, newType, newSource);
                        var oldBefore = stockBefore.TryGetValue(oldKey, out var q1) ? q1 : 0;
                        var oldAfter = Math.Max(0, oldBefore - 1);
                        if (oldAfter != oldBefore)
                            movements.Add(NewStockMovement(unit.HospitalId, oldProduct, oldType, oldSource, oldBefore, oldAfter, "CORRECTION_OUT"));
                        var newBefore = stockBefore.TryGetValue(newKey, out var q2) ? q2 : 0;
                        movements.Add(NewStockMovement(unit.HospitalId, newProduct, newType, newSource, newBefore, newBefore + 1, "CORRECTION_IN"));
                    }
                }

                _context.BloodUnitHistories.Add(new BloodUnitHistory
                {
                    BloodUnitId = id,
                    BagNumber = newBag,
                    LocationId = unit.HospitalId,
                    UserId = CurrentUserId,
                    ActionType = "IntakeCorrection",
                    OldStatus = unit.Status,
                    NewStatus = unit.Status,
                    Remarks = JsonSerializer.Serialize(new
                    {
                        schemaVersion = 1,
                        reason,
                        changes
                    }, CorrectionLogJsonOptions)
                });

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
                await TryLogStockMovementsAsync(movements);

                var labels = string.Join(", ", changedLabels);
                return Ok(new
                {
                    success = true,
                    bagNumber = newBag,
                    stockMoved = stockKeyChanged,
                    message = $"✅ แก้ไขข้อมูลถุง {newBag} แล้ว ({labels})" + (stockKeyChanged ? " และย้ายยอดคลังให้แล้ว" : string.Empty)
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการแก้ไขข้อมูลถุง", error = ex.Message });
            }
        }

        // 🎯 2. API ตัดจ่ายใช้โลหิตหน้างาน (รองรับทั้ง Patient Request และ Stock Request)
        [HttpPost("inventory/use-bag/{bagNumber}")]
        public async Task<IActionResult> UseBloodBag(string bagNumber, [FromBody] UseBagPayload payload)
        {
            var cleanBagNum = bagNumber.Trim().ToUpper();
            var bloodUnit = await _context.BloodUnits.FirstOrDefaultAsync(bu => bu.BagNumber.ToUpper() == cleanBagNum);

            if (bloodUnit == null)
            {
                return NotFound(new { message = $"❌ ไม่พบหมายเลขถุงเลือด {cleanBagNum} ในระบบ" });
            }

            if (bloodUnit.Status == "Transfused" || bloodUnit.Status == "Used")
            {
                return BadRequest(new { message = $"⚠️ ไม่สามารถจ่ายถุงเลือดนี้ได้ ถุงเลือดเลขที่ {cleanBagNum} ถูกบันทึกการใช้งานแล้ว" });
            }

            if (bloodUnit.Status != "Available")
            {
                return BadRequest(new { message = $"⚠️ ไม่สามารถจ่ายถุงเลือด {cleanBagNum} ได้ เนื่องจากอยู่ในสถานะ {bloodUnit.Status}" });
            }

            // บันทึกใช้ได้เฉพาะถุงในคลังของโรงพยาบาลผู้ใช้ (HUB ทำแทนได้)
            if (!CanAccessHospital(bloodUnit.HospitalId))
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { message = $"⚠️ ถุงเลือด {cleanBagNum} อยู่ในคลังของโรงพยาบาลอื่น ไม่สามารถบันทึกใช้ได้" });
            }

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                string oldStatus = bloodUnit.Status;
                bloodUnit.Status = "Transfused";

                BloodRequest? linkedRequest = null;
                if (bloodUnit.BloodRequestId.HasValue && bloodUnit.BloodRequestId.Value > 0)
                {
                    linkedRequest = await _context.BloodRequests.FindAsync(bloodUnit.BloodRequestId.Value);
                }

                bool isStockRequest = linkedRequest == null || string.Equals(linkedRequest.RequestType, "Stock", StringComparison.OrdinalIgnoreCase);

                string finalHn = payload?.PatientId ?? "";
                string finalPatientName = payload?.PatientName ?? "";
                string finalDiagnosis = payload?.Diagnosis ?? "";

                if (!isStockRequest && linkedRequest != null)
                {
                    finalHn = !string.IsNullOrWhiteSpace(finalHn) ? finalHn : (linkedRequest.PatientName ?? "-");
                    finalPatientName = !string.IsNullOrWhiteSpace(finalPatientName) ? finalPatientName : (linkedRequest.PatientName ?? "-");
                    finalDiagnosis = !string.IsNullOrWhiteSpace(finalDiagnosis) ? finalDiagnosis : (linkedRequest.Diagnosis ?? "-");
                }

                // หากมาจาก Stock Request ให้บันทึกเข้าตาราง blood_unit_patient_assignments (Post-Patient Assignment)
                if (isStockRequest && !string.IsNullOrWhiteSpace(finalHn))
                {
                    string sqlAssign = @"
                        INSERT INTO blood_unit_patient_assignments 
                            (blood_unit_id, blood_request_id, hn, patient_name, diagnosis, hb_level, hct_level, assigned_by, assigned_at)
                        VALUES ({0}, {1}, {2}, {3}, {4}, {5}, {6}, {7}, CURRENT_TIMESTAMP)
                        ON DUPLICATE KEY UPDATE 
                            hn = VALUES(hn), patient_name = VALUES(patient_name), diagnosis = VALUES(diagnosis),
                            hb_level = VALUES(hb_level), hct_level = VALUES(hct_level), assigned_at = CURRENT_TIMESTAMP;";

                    int assignedBy = payload?.UserId ?? 0;
                    await _context.Database.ExecuteSqlRawAsync(sqlAssign, bloodUnit.Id, bloodUnit.BloodRequestId, finalHn, finalPatientName, finalDiagnosis, payload?.HbLevel, payload?.HctLevel, assignedBy);
                }

                string labText = "";
                if (payload?.HbLevel.HasValue == true || payload?.HctLevel.HasValue == true)
                {
                    labText = $" | Hb ก่อนใช้: {payload?.HbLevel?.ToString() ?? "-"} g/dL, Hct ก่อนใช้: {payload?.HctLevel?.ToString() ?? "-"}%";
                }

                _context.BloodUnitHistories.Add(new BloodUnitHistory
                {
                    BloodUnitId = bloodUnit.Id,
                    BagNumber = bloodUnit.BagNumber,
                    LocationId = bloodUnit.HospitalId,
                    UserId = CurrentUserId,
                    ActionType = "Transfuse",
                    OldStatus = oldStatus,
                    NewStatus = "Transfused",
                    Remarks = $"ตัดจ่ายใช้งานจริงหน้างานให้ HN: {finalHn} ({finalPatientName}) วอร์ด: {payload?.Ward ?? "-"}{labText}"
                });

                string source = string.IsNullOrWhiteSpace(bloodUnit.Source) ? "CENTER" : bloodUnit.Source.ToUpper();
                string pCode = string.IsNullOrWhiteSpace(bloodUnit.ProductCode) ? "PRC" : bloodUnit.ProductCode.ToUpper();

                string sqlDeduct = @"
                    UPDATE hospital_blood_stocks 
                    SET quantity = GREATEST(0, quantity - 1), 
                        last_updated = CURRENT_TIMESTAMP 
                    WHERE hospital_id = {0} 
                        AND product_type = {1} 
                        AND blood_group = {2} 
                        AND source = {3};";

                await _context.Database.ExecuteSqlRawAsync(sqlDeduct, bloodUnit.HospitalId, pCode, bloodUnit.BloodType, source);

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                return Ok(new { success = true, message = $"🎯 บันทึกหักยอดและจ่ายถุงเลือด {cleanBagNum} สำหรับ HN {finalHn} สำเร็จ" });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { message = $"❌ เกิดข้อผิดพลาดในการตัดยอดคลัง: {ex.Message}" });
            }
        }

        [HttpGet("inventory/transfusion-logs")]
        public async Task<IActionResult> GetTransfusionLogs([FromQuery] int hospitalId)
        {
            try
            {
                // ผู้ใช้ที่ไม่ใช่ HUB เห็นเฉพาะโรงพยาบาลตนเอง (ไม่ยอมให้ส่ง hospitalId=0 หรือของโรงพยาบาลอื่น)
                if (!IsHubAdmin)
                {
                    if (!CurrentHospitalId.HasValue) return ForbiddenScope();
                    if (hospitalId > 0 && hospitalId != CurrentHospitalId.Value) return ForbiddenScope();
                    hospitalId = CurrentHospitalId.Value;
                }

                var query = _context.BloodUnitHistories.AsNoTracking()
                    .Where(h => h.ActionType == "Transfuse");

                if (hospitalId > 0)
                {
                    query = query.Where(h => h.LocationId == hospitalId);
                }

                var rawLogs = await (
                    from h in query
                    join unit in _context.BloodUnits.AsNoTracking() on h.BloodUnitId equals unit.Id into unitJoin
                    from unit in unitJoin.DefaultIfEmpty()
                    orderby h.Id descending
                    select new
                    {
                        h.Id,
                        h.BagNumber,
                        h.CreatedAt,
                        h.Remarks,
                        h.BloodUnitId,
                        BloodType = unit != null ? unit.BloodType : null,
                        UnitStatus = unit != null ? unit.Status : null
                    })
                    .Take(20)
                    .ToListAsync();

                var now = DateTime.Now;
                var logs = rawLogs.Select(h => new
                {
                    id = h.Id,
                    bagNumber = h.BagNumber,
                    usedAt = h.CreatedAt,
                    patientId = h.Remarks != null && h.Remarks.Contains("HN:")
                        ? h.Remarks.Split(new[] { "HN:" }, StringSplitOptions.None)[1].Trim().Split(' ')[0]
                        : "-",
                    bloodType = h.BloodType ?? "-",
                    // ยกเลิกการบันทึกใช้ได้ภายใน 24 ชม. และถุงยังเป็น Transfused
                    canUndo = string.Equals(h.UnitStatus, "Transfused", StringComparison.OrdinalIgnoreCase) &&
                              now - h.CreatedAt <= TimeSpan.FromHours(TransfuseUndoHours)
                }).ToList();

                return Ok(logs);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "เกิดข้อผิดพลาดในการดึงประวัติ", error = ex.Message });
            }
        }

        [HttpGet("inventory/transfusion-log/{id}")]
        public async Task<IActionResult> GetTransfusionLogDetail(int id)
        {
            try
            {
                var history = await _context.BloodUnitHistories
                    .FirstOrDefaultAsync(h => h.Id == id && h.ActionType == "Transfuse");

                if (history == null)
                    return NotFound(new { message = "ไม่พบประวัติการจ่ายโลหิตรายการนี้" });
                if (!CanAccessHospital(history.LocationId))
                    return ForbiddenScope();

                var bloodUnit = await _context.BloodUnits
                    .FirstOrDefaultAsync(b => b.Id == history.BloodUnitId);

                BloodRequest? request = null;
                if (bloodUnit?.BloodRequestId.HasValue == true && bloodUnit.BloodRequestId.Value > 0)
                {
                    request = await _context.BloodRequests
                        .FirstOrDefaultAsync(r => r.Id == bloodUnit.BloodRequestId.Value);
                }

                var hospital = await _context.Hospitals
                    .FirstOrDefaultAsync(h => h.id == history.LocationId);

                string remarks = history.Remarks ?? "";

                string ExtractBetween(string source, string start, string end)
                {
                    var startIndex = source.IndexOf(start, StringComparison.OrdinalIgnoreCase);
                    if (startIndex < 0) return "";
                    startIndex += start.Length;
                    var endIndex = source.IndexOf(end, startIndex, StringComparison.OrdinalIgnoreCase);
                    if (endIndex < 0) return source[startIndex..].Trim();
                    return source[startIndex..endIndex].Trim();
                }

                string patientId = history.PatientId ?? "";
                if (string.IsNullOrWhiteSpace(patientId))
                {
                    var hnIndex = remarks.IndexOf("HN:", StringComparison.OrdinalIgnoreCase);
                    if (hnIndex >= 0)
                    {
                        var hnText = remarks[(hnIndex + 3)..].TrimStart();
                        var spaceIndex = hnText.IndexOf(' ');
                        patientId = spaceIndex >= 0 ? hnText[..spaceIndex].Trim() : hnText.Trim();
                    }
                }

                string patientName = ExtractBetween(remarks, "(", ")");
                string ward = ExtractBetween(remarks, "วอร์ด:", "|");
                if (string.IsNullOrWhiteSpace(ward))
                    ward = ExtractBetween(remarks, "วอร์ด:", "");

                // Stock Request: the actual patient/clinical data is stored in
                // blood_unit_patient_assignments, not in BloodRequest.
                // Read the assignment by BloodUnitId so the detail modal shows
                // the exact patient data recorded at the time of transfusion.
                string assignmentHn = "";
                string assignmentPatientName = "";
                string assignmentDiagnosis = "";
                decimal? assignmentHbLevel = null;
                decimal? assignmentHctLevel = null;

                var dbConnection = _context.Database.GetDbConnection();
                var shouldCloseConnection = dbConnection.State != System.Data.ConnectionState.Open;
                if (shouldCloseConnection)
                    await dbConnection.OpenAsync();

                try
                {
                    using var assignmentCommand = dbConnection.CreateCommand();
                    assignmentCommand.CommandText = @"
                        SELECT hn, patient_name, diagnosis, hb_level, hct_level
                        FROM blood_unit_patient_assignments
                        WHERE blood_unit_id = @bloodUnitId
                        LIMIT 1;";

                    var bloodUnitIdParameter = assignmentCommand.CreateParameter();
                    bloodUnitIdParameter.ParameterName = "@bloodUnitId";
                    bloodUnitIdParameter.Value = history.BloodUnitId;
                    assignmentCommand.Parameters.Add(bloodUnitIdParameter);

                    using var assignmentReader = await assignmentCommand.ExecuteReaderAsync();
                    if (await assignmentReader.ReadAsync())
                    {
                        assignmentHn = assignmentReader["hn"]?.ToString() ?? "";
                        assignmentPatientName = assignmentReader["patient_name"]?.ToString() ?? "";
                        assignmentDiagnosis = assignmentReader["diagnosis"]?.ToString() ?? "";

                        if (assignmentReader["hb_level"] != DBNull.Value)
                            assignmentHbLevel = Convert.ToDecimal(assignmentReader["hb_level"]);

                        if (assignmentReader["hct_level"] != DBNull.Value)
                            assignmentHctLevel = Convert.ToDecimal(assignmentReader["hct_level"]);
                    }
                }
                finally
                {
                    if (shouldCloseConnection)
                        await dbConnection.CloseAsync();
                }

                if (!string.IsNullOrWhiteSpace(assignmentHn))
                    patientId = assignmentHn;

                if (!string.IsNullOrWhiteSpace(assignmentPatientName))
                    patientName = assignmentPatientName;

                string diagnosis = !string.IsNullOrWhiteSpace(assignmentDiagnosis)
                    ? assignmentDiagnosis
                    : (request?.Diagnosis ?? "");

                if (string.IsNullOrWhiteSpace(diagnosis))
                    diagnosis = ExtractBetween(remarks, "Diagnosis:", "|");

                decimal? hbLevel = assignmentHbLevel ?? request?.HbLevel;
                decimal? hctLevel = assignmentHctLevel ?? request?.HctLevel;

                var hbMatch = System.Text.RegularExpressions.Regex.Match(
                    remarks,
                    @"Hb\s*ก่อนใช้:\s*([0-9]+(?:[.,][0-9]+)?)",
                    System.Text.RegularExpressions.RegexOptions.IgnoreCase);

                var hctMatch = System.Text.RegularExpressions.Regex.Match(
                    remarks,
                    @"Hct\s*ก่อนใช้:\s*([0-9]+(?:[.,][0-9]+)?)",
                    System.Text.RegularExpressions.RegexOptions.IgnoreCase);

                if (hbMatch.Success &&
                    decimal.TryParse(
                        hbMatch.Groups[1].Value.Replace(',', '.'),
                        System.Globalization.NumberStyles.Any,
                        System.Globalization.CultureInfo.InvariantCulture,
                        out var parsedHb))
                {
                    hbLevel = parsedHb;
                }

                if (hctMatch.Success &&
                    decimal.TryParse(
                        hctMatch.Groups[1].Value.Replace(',', '.'),
                        System.Globalization.NumberStyles.Any,
                        System.Globalization.CultureInfo.InvariantCulture,
                        out var parsedHct))
                {
                    hctLevel = parsedHct;
                }

                return Ok(new
                {
                    id = history.Id,
                    usedAt = history.CreatedAt,
                    patientId = string.IsNullOrWhiteSpace(patientId) ? "-" : patientId,
                    patientName = string.IsNullOrWhiteSpace(patientName) ? "-" : patientName,
                    ward = string.IsNullOrWhiteSpace(ward) ? "-" : ward,
                    diagnosis = string.IsNullOrWhiteSpace(diagnosis) ? "-" : diagnosis,
                    hbLevel,
                    hctLevel,
                    bagNumber = history.BagNumber,
                    bloodType = bloodUnit?.BloodType ?? "-",
                    productCode = bloodUnit?.ProductCode ?? "-",
                    source = bloodUnit?.Source ?? "-",
                    hospitalName = hospital?.name ?? $"รพ. รหัส #{history.LocationId}",
                    status = history.NewStatus ?? "Transfused",
                    remarks,
                    request = request == null ? null : new
                    {
                        id = request.Id,
                        requestType = request.RequestType,
                        amount = request.Amount,
                        status = request.Status
                    }
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new
                {
                    message = "เกิดข้อผิดพลาดในการดึงรายละเอียดการจ่ายเลือด",
                    error = ex.Message
                });
            }
        }

        // ============================================================
        // แก้ไข / ยกเลิกบันทึกการใช้เลือด (Transfuse)
        // - แก้ไข: HN ชื่อ วอร์ด Hb Hct — เขียนข้อความประวัติ Transfuse ใหม่ในรูปแบบเดิม (รายงานยังอ่านได้)
        //   และเพิ่มประวัติ TransfuseCorrection เก็บค่าเดิม/ค่าใหม่ + เหตุผล + ผู้แก้ (ไม่จำกัดเวลา)
        // - ยกเลิก (ยิงผิดถุง): ภายใน 24 ชม. ถุงกลับเป็น Available, ยอดคลัง +1,
        //   ประวัติ Transfuse เดิมเปลี่ยนเป็น TransfuseUndone (รายงานจะไม่นับเป็นการใช้) + เพิ่ม TransfuseUndo
        // ผู้ทำได้: โรงพยาบาลเจ้าของคลัง หรือ HUB
        // ============================================================
        private const int TransfuseUndoHours = 24;

        private sealed record TransfuseRemarkData(string Hn, string PatientName, string Ward, decimal? Hb, decimal? Hct);

        private static TransfuseRemarkData ParseTransfuseRemarks(string? remarks)
        {
            var text = remarks ?? string.Empty;
            string hn = string.Empty, name = string.Empty, ward = string.Empty;
            var head = System.Text.RegularExpressions.Regex.Match(text, @"HN:\s*(\S*)\s*\((.*?)\)\s*วอร์ด:\s*([^|]*)");
            if (head.Success)
            {
                hn = head.Groups[1].Value.Trim();
                name = head.Groups[2].Value.Trim();
                ward = head.Groups[3].Value.Trim();
            }
            decimal? ReadNumber(string pattern)
            {
                var m = System.Text.RegularExpressions.Regex.Match(text, pattern);
                return m.Success && decimal.TryParse(m.Groups[1].Value.Replace(',', '.'),
                    System.Globalization.NumberStyles.Any, System.Globalization.CultureInfo.InvariantCulture, out var v) ? v : null;
            }
            return new TransfuseRemarkData(hn, name, ward,
                ReadNumber(@"Hb\s*ก่อนใช้:\s*([0-9]+(?:[.,][0-9]+)?)"),
                ReadNumber(@"Hct\s*ก่อนใช้:\s*([0-9]+(?:[.,][0-9]+)?)"));
        }

        // รูปแบบเดียวกับที่ use-bag เขียน
        private static string BuildTransfuseRemarks(TransfuseRemarkData d)
        {
            string labText = "";
            if (d.Hb.HasValue || d.Hct.HasValue)
                labText = $" | Hb ก่อนใช้: {d.Hb?.ToString() ?? "-"} g/dL, Hct ก่อนใช้: {d.Hct?.ToString() ?? "-"}%";
            var ward = string.IsNullOrWhiteSpace(d.Ward) ? "-" : d.Ward;
            return $"ตัดจ่ายใช้งานจริงหน้างานให้ HN: {d.Hn} ({d.PatientName}) วอร์ด: {ward}{labText}";
        }

        [HttpPut("inventory/transfusion-log/{id:int}/correct")]
        [Authorize(Roles = "HUB_ADMIN,NODE_ADMIN,COMMUNITY_ADMIN")]
        public async Task<IActionResult> CorrectTransfusionLog(int id, [FromBody] TransfusionCorrectionDto? dto)
        {
            if (dto == null)
                return BadRequest(new { success = false, message = "ข้อมูลไม่ถูกต้อง" });
            if (!CurrentUserId.HasValue)
                return Unauthorized(new { success = false, message = "ไม่พบข้อมูลผู้ใช้งานจาก Token" });
            var reason = NormalizeCorrectionReason(dto.Reason);
            if (reason == null)
                return BadRequest(new { success = false, message = "กรุณาระบุเหตุผลการแก้ไข" });

            var hn = (dto.PatientId ?? string.Empty).Trim();
            var name = (dto.PatientName ?? string.Empty).Trim();
            var ward = (dto.Ward ?? string.Empty).Trim();
            if (string.IsNullOrEmpty(hn) || string.IsNullOrEmpty(name))
                return BadRequest(new { success = false, message = "กรุณาระบุ HN และชื่อผู้ป่วย" });
            if (hn.Contains(' ') || name.Contains('(') || name.Contains(')') || ward.Contains('|'))
                return BadRequest(new { success = false, message = "HN ห้ามมีช่องว่าง ชื่อห้ามมีวงเล็บ และวอร์ดห้ามมีเครื่องหมาย |" });
            if (hn.Length > 50 || name.Length > 150 || ward.Length > 100)
                return BadRequest(new { success = false, message = "ข้อมูลยาวเกินกำหนด" });
            if (dto.HbLevel.HasValue && (dto.HbLevel < 0 || dto.HbLevel > 25))
                return BadRequest(new { success = false, message = "ค่า Hb ต้องอยู่ระหว่าง 0 - 25 g/dL" });
            if (dto.HctLevel.HasValue && (dto.HctLevel < 0 || dto.HctLevel > 80))
                return BadRequest(new { success = false, message = "ค่า Hct ต้องอยู่ระหว่าง 0 - 80 %" });

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var history = await _context.BloodUnitHistories.FirstOrDefaultAsync(h => h.Id == id && h.ActionType == "Transfuse");
                if (history == null)
                    return NotFound(new { success = false, message = "ไม่พบบันทึกการใช้เลือดรายการนี้ (อาจถูกยกเลิกไปแล้ว)" });
                if (!CanAccessHospital(history.LocationId))
                    return ForbiddenScope();

                var before = ParseTransfuseRemarks(history.Remarks);
                var after = new TransfuseRemarkData(hn, name, ward, dto.HbLevel, dto.HctLevel);

                var changes = new List<object>();
                var labels = new List<string>();
                void Track(string field, string label, object? o, object? n)
                {
                    if (Equals(o, n)) return;
                    changes.Add(new { field, label, oldValue = o, newValue = n });
                    labels.Add(label);
                }
                Track("patientId", "HN", before.Hn, after.Hn);
                Track("patientName", "ชื่อผู้ป่วย", before.PatientName, after.PatientName);
                Track("ward", "วอร์ด", string.IsNullOrWhiteSpace(before.Ward) || before.Ward == "-" ? "" : before.Ward, after.Ward);
                Track("hbLevel", "Hb", before.Hb, after.Hb);
                Track("hctLevel", "Hct", before.Hct, after.Hct);
                if (changes.Count == 0)
                    return BadRequest(new { success = false, message = "ไม่มีข้อมูลที่เปลี่ยนแปลง" });

                history.Remarks = BuildTransfuseRemarks(after);

                // ใบสำรองคลัง: ข้อมูลผู้ป่วยหลังใช้เก็บใน blood_unit_patient_assignments ด้วย
                await _context.Database.ExecuteSqlRawAsync(@"
                    UPDATE blood_unit_patient_assignments
                    SET hn = {0}, patient_name = {1}, hb_level = {2}, hct_level = {3}
                    WHERE blood_unit_id = {4};",
                    hn, name, dto.HbLevel, dto.HctLevel, history.BloodUnitId);

                _context.BloodUnitHistories.Add(new BloodUnitHistory
                {
                    BloodUnitId = history.BloodUnitId,
                    BagNumber = history.BagNumber,
                    LocationId = history.LocationId,
                    UserId = CurrentUserId,
                    ActionType = "TransfuseCorrection",
                    OldStatus = "Transfused",
                    NewStatus = "Transfused",
                    Remarks = JsonSerializer.Serialize(new
                    {
                        schemaVersion = 1,
                        transfuseHistoryId = id,
                        reason,
                        changes
                    }, CorrectionLogJsonOptions)
                });

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
                return Ok(new { success = true, message = $"✅ แก้ไขบันทึกการใช้ถุง {history.BagNumber} แล้ว ({string.Join(", ", labels)})" });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการแก้ไขบันทึกการใช้เลือด", error = ex.Message });
            }
        }

        [HttpPut("inventory/transfusion-log/{id:int}/undo")]
        [Authorize(Roles = "HUB_ADMIN,NODE_ADMIN,COMMUNITY_ADMIN")]
        public async Task<IActionResult> UndoTransfusionLog(int id, [FromBody] BagCorrectionReasonDto? dto)
        {
            if (!CurrentUserId.HasValue)
                return Unauthorized(new { success = false, message = "ไม่พบข้อมูลผู้ใช้งานจาก Token" });
            var reason = NormalizeCorrectionReason(dto?.Reason);
            if (reason == null)
                return BadRequest(new { success = false, message = "กรุณาระบุเหตุผลการยกเลิก" });

            var history = await _context.BloodUnitHistories.AsNoTracking().FirstOrDefaultAsync(h => h.Id == id && h.ActionType == "Transfuse");
            if (history == null)
                return NotFound(new { success = false, message = "ไม่พบบันทึกการใช้เลือดรายการนี้ (อาจถูกยกเลิกไปแล้ว)" });
            if (!CanAccessHospital(history.LocationId))
                return ForbiddenScope();
            if (DateTime.Now - history.CreatedAt > TimeSpan.FromHours(TransfuseUndoHours))
                return BadRequest(new { success = false, message = $"ยกเลิกการบันทึกใช้ได้ภายใน {TransfuseUndoHours} ชั่วโมงหลังบันทึกเท่านั้น" });

            var unit = await _context.BloodUnits.AsNoTracking().FirstOrDefaultAsync(u => u.Id == history.BloodUnitId);
            if (unit == null)
                return NotFound(new { success = false, message = "ไม่พบถุงเลือด" });
            if (!string.Equals(unit.Status, "Transfused", StringComparison.OrdinalIgnoreCase) || unit.HospitalId != history.LocationId)
                return Conflict(new { success = false, message = $"ถุง {unit.BagNumber} สถานะเปลี่ยนไปแล้ว ({unit.Status}) ไม่สามารถยกเลิกได้" });

            var product = (unit.ProductCode ?? "PRC").Trim().ToUpperInvariant();
            var bloodType = (unit.BloodType ?? string.Empty).Trim().ToUpperInvariant();
            var source = NormalizeStockSource(unit.Source);
            var stockBefore = await TryReadStockQuantitiesAsync(new[] { unit.HospitalId });

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var affected = await _context.BloodUnits
                    .Where(u => u.Id == unit.Id && u.Status == "Transfused" && u.HospitalId == history.LocationId)
                    .ExecuteUpdateAsync(setters => setters.SetProperty(u => u.Status, "Available"));
                var historyAffected = await _context.BloodUnitHistories
                    .Where(h => h.Id == id && h.ActionType == "Transfuse")
                    .ExecuteUpdateAsync(setters => setters.SetProperty(h => h.ActionType, "TransfuseUndone"));
                if (affected == 0 || historyAffected == 0)
                {
                    await transaction.RollbackAsync();
                    return Conflict(new { success = false, message = "ข้อมูลเปลี่ยนไประหว่างยกเลิก กรุณาโหลดรายการใหม่" });
                }

                await _context.Database.ExecuteSqlRawAsync(@"
                    INSERT INTO hospital_blood_stocks (hospital_id, product_type, blood_group, source, quantity, last_updated)
                    VALUES ({0}, {1}, {2}, {3}, 1, CURRENT_TIMESTAMP)
                    ON DUPLICATE KEY UPDATE quantity = quantity + 1, last_updated = CURRENT_TIMESTAMP;",
                    unit.HospitalId, product, bloodType, source);

                await _context.Database.ExecuteSqlRawAsync(
                    "DELETE FROM blood_unit_patient_assignments WHERE blood_unit_id = {0};", unit.Id);

                _context.BloodUnitHistories.Add(new BloodUnitHistory
                {
                    BloodUnitId = unit.Id,
                    BagNumber = unit.BagNumber,
                    LocationId = unit.HospitalId,
                    UserId = CurrentUserId,
                    ActionType = "TransfuseUndo",
                    OldStatus = "Transfused",
                    NewStatus = "Available",
                    Remarks = JsonSerializer.Serialize(new
                    {
                        schemaVersion = 1,
                        transfuseHistoryId = id,
                        transfusedAt = history.CreatedAt.ToString("yyyy-MM-dd HH:mm:ss", System.Globalization.CultureInfo.InvariantCulture),
                        originalRemarks = history.Remarks,
                        reason
                    }, CorrectionLogJsonOptions)
                });

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                if (stockBefore != null)
                {
                    var key = StockKey(unit.HospitalId, product, bloodType, source);
                    var qty = stockBefore.TryGetValue(key, out var q) ? q : 0;
                    await TryLogStockMovementsAsync(new List<HospitalStockMovement>
                    {
                        NewStockMovement(unit.HospitalId, product, bloodType, source, qty, qty + 1, "TRANSFUSE_UNDO")
                    });
                }

                return Ok(new { success = true, message = $"✅ ยกเลิกการบันทึกใช้ถุง {unit.BagNumber} แล้ว ถุงกลับเข้าคลังและคืนยอดคลัง 1 ถุง" });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการยกเลิกบันทึกการใช้เลือด", error = ex.Message });
            }
        }

        [HttpGet("requests/pending")]
        public async Task<IActionResult> GetPendingRequests()
        {
            try
            {
                var rawRequests = await _context.BloodRequests
                    .Where(r => r.Status == "Submitted" || r.Status == "Acknowledged" || r.Status == "Pending" ||
                                r.Status == "Approved" || r.Status == "Shipping" || r.Status == "Rejected" ||
                                r.Status == "Outstanding" || r.Status == "Expired" || r.Status == "Completed" ||
                                r.Status == "Received" || r.Status == "Cancelled")
                    .Select(r => new
                    {
                        r.Id,
                        r.RequestingHospitalId,
                        r.RequestType,
                        r.PatientName,
                        r.Diagnosis,
                        r.HbLevel,
                        r.HctLevel,
                        r.RequestReason,
                        r.AllergyHistory,
                        r.Urgency,
                        r.BloodType,
                        ProductCode = r.productCode,
                        r.Amount,
                        r.Status,
                        r.ApprovedQuantity,
                        r.OutstandingQuantity,
                        r.OutstandingRemark,
                        r.AcknowledgedDate,
                        r.AcknowledgedBy,
                        r.RejectionReason,
                        r.PickupDeadline,
                        BagNumbers = _context.BloodUnits
                            .Where(u => u.BloodRequestId == r.Id)
                            .Select(u => u.BagNumber)
                            .ToList(),
                        ReceivedQuantity = _context.BloodUnits
                            .Count(u => u.BloodRequestId == r.Id && u.Status == "Available"),
                        r.CreatedAt,
                        Donors = _context.BloodRequestDonors
                            .Where(d => d.BloodRequestId == r.Id)
                            .Select(d => new
                            {
                                d.Id,
                                d.BloodRequestId,
                                d.RelativeName,
                                d.Relationship,
                                d.Telephone,
                                d.DonationDate,
                                d.DonationBagNumber,
                                d.DonationHospitalId,
                                d.Remark,
                                d.Status,
                                d.CreatedAt
                            }).ToList(),
                        HasDonor = _context.BloodRequestDonors.Any(d => d.BloodRequestId == r.Id),
                        DonorCount = _context.BloodRequestDonors.Count(d => d.BloodRequestId == r.Id)
                    })
                    .OrderByDescending(r => r.CreatedAt)
                    .ToListAsync();

                var result = rawRequests.Select(r =>
                {
                    int approved = r.ApprovedQuantity ?? 0;
                    int outstanding = Math.Max(0, r.Amount - approved);
                    int received = r.ReceivedQuantity;
                    string status = r.Status ?? "Submitted";

                    if (approved > 0 && outstanding > 0)
                    {
                        status = "Outstanding";
                    }
                    else if (approved >= r.Amount && received >= r.Amount)
                    {
                        status = "Completed";
                    }
                    else if (status == "Expired")
                    {
                        // Expired is not a workflow status; keep the actual workflow state.
                        status = approved > 0
                            ? "Approved"
                            : (r.AcknowledgedDate.HasValue ? "Acknowledged" : "Submitted");
                    }

                    return new
                    {
                        r.Id,
                        r.RequestingHospitalId,
                        r.RequestType,
                        r.PatientName,
                        r.Diagnosis,
                        r.HbLevel,
                        r.HctLevel,
                        r.RequestReason,
                        r.AllergyHistory,
                        r.Urgency,
                        r.BloodType,
                        r.ProductCode,
                        r.Amount,
                        Status = status,
                        r.ApprovedQuantity,
                        OutstandingQuantity = outstanding,
                        r.OutstandingRemark,
                        r.AcknowledgedDate,
                        r.AcknowledgedBy,
                        r.RejectionReason,
                        r.PickupDeadline,
                        r.BagNumbers,
                        r.ReceivedQuantity,
                        r.CreatedAt,
                        r.Donors,
                        r.HasDonor,
                        r.DonorCount
                    };
                }).ToList();

                return Ok(result);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "เกิดข้อผิดพลาดในการดึงรายการคำขอเบิก", error = ex.Message });
            }
        }

        [HttpPost("requests/create")]
        public async Task<IActionResult> CreateBloodRequest([FromBody] BloodRequestCreateV2Dto dto)
        {
            if (dto == null)
                return BadRequest("ข้อมูลไม่ถูกต้อง");

            // ผู้ใช้ต้องมีโรงพยาบาลต้นสังกัดและเลขบัตรประจำตัวประชาชนในระบบก่อนส่งใบคำขอ (ทุกบทบาท)
            // อ่านจากฐานข้อมูลโดยตรง ไม่เชื่อค่าโรงพยาบาลที่หน้าบ้านส่งมา
            // เพื่อไม่ให้คำขอของผู้ใช้ที่ยังไม่ได้กำหนดโรงพยาบาลไปตกเป็นของ รพ.ศูนย์ (id=1)
            var requester = CurrentUserId.HasValue
                ? await _context.Users
                    .AsNoTracking()
                    .Where(u => u.Id == CurrentUserId.Value)
                    .Select(u => new { u.HospitalId, u.NationId })
                    .FirstOrDefaultAsync()
                : null;
            if (requester == null)
                return Unauthorized(new { success = false, message = "ไม่พบข้อมูลผู้ใช้งาน กรุณาเข้าสู่ระบบใหม่" });

            var missingProfileItems = new List<string>();
            if (!requester.HospitalId.HasValue) missingProfileItems.Add("โรงพยาบาลต้นสังกัด");
            if (string.IsNullOrWhiteSpace(requester.NationId)) missingProfileItems.Add("เลขบัตรประจำตัวประชาชน");
            if (missingProfileItems.Count > 0)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    success = false,
                    code = "PROFILE_INCOMPLETE",
                    message = $"ข้อมูลผู้ใช้งานยังไม่ได้รับการอัปเดต ({string.Join(" / ", missingProfileItems)}) โปรดติดต่อผู้ดูแลระบบ (Admin) ก่อนใช้งาน"
                });
            }

            if (dto.RequestingHospitalId != requester.HospitalId.Value)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    success = false,
                    code = "HOSPITAL_MISMATCH",
                    message = "โรงพยาบาลในใบคำขอไม่ตรงกับโรงพยาบาลต้นสังกัดของบัญชี กรุณาออกจากระบบแล้วเข้าสู่ระบบใหม่"
                });
            }

            string reqType = string.IsNullOrWhiteSpace(dto.RequestType) ? "Patient" : dto.RequestType.Trim();

            if (reqType.Equals("Patient", StringComparison.OrdinalIgnoreCase))
            {
                if (string.IsNullOrWhiteSpace(dto.PatientName))
                    return BadRequest("กรุณากรอกชื่อผู้ป่วย");
            }
            else if (reqType.Equals("Stock", StringComparison.OrdinalIgnoreCase))
            {
                if (string.IsNullOrWhiteSpace(dto.RequestReason))
                    return BadRequest("กรุณาระบุเหตุผลการขอเบิกสำรองคลัง");
            }

            using var transaction = await _context.Database.BeginTransactionAsync();

            try
            {
                var request = new BloodRequest
                {
                    RequestingHospitalId = dto.RequestingHospitalId,
                    RequestType = reqType,
                    PatientName = reqType.Equals("Patient", StringComparison.OrdinalIgnoreCase) ? dto.PatientName : null,
                    Diagnosis = reqType.Equals("Patient", StringComparison.OrdinalIgnoreCase) ? dto.Diagnosis : null,
                    HbLevel = reqType.Equals("Patient", StringComparison.OrdinalIgnoreCase) ? dto.HbLevel : null,
                    HctLevel = reqType.Equals("Patient", StringComparison.OrdinalIgnoreCase) ? dto.HctLevel : null,
                    RequestReason = reqType.Equals("Stock", StringComparison.OrdinalIgnoreCase) ? dto.RequestReason : null,
                    AllergyHistory = dto.AllergyHistory,
                    Urgency = string.IsNullOrWhiteSpace(dto.Urgency) ? "Normal" : dto.Urgency,
                    BloodType = dto.BloodType,
                    productCode = dto.ProductCode,
                    Amount = dto.Amount,
                    ApprovedQuantity = 0,
                    OutstandingQuantity = 0,
                    Status = "Submitted",
                    CreatedAt = DateTime.Now
                };

                _context.BloodRequests.Add(request);
                await _context.SaveChangesAsync();

                if (dto.Donors != null && dto.Donors.Any())
                {
                    foreach (var donor in dto.Donors)
                    {
                        _context.BloodRequestDonors.Add(new BloodRequestDonor
                        {
                            BloodRequestId = request.Id,
                            RelativeName = donor.RelativeName,
                            Relationship = donor.Relationship,
                            Telephone = donor.Telephone,
                            DonationDate = donor.DonationDate,
                            DonationBagNumber = donor.DonationBagNumber,
                            DonationHospitalId = donor.DonationHospitalId,
                            Remark = donor.Remark,
                            Status = "Waiting",
                            CreatedAt = DateTime.Now
                        });
                    }

                    await _context.SaveChangesAsync();
                }

                var requestingHospital = await _context.Hospitals.FindAsync(dto.RequestingHospitalId);
                string hospName = requestingHospital?.name ?? $"รพ. รหัส #{dto.RequestingHospitalId}";

                string detailText = reqType.Equals("Patient", StringComparison.OrdinalIgnoreCase)
                    ? $"ส่งคำขอเบิกเลือด {request.productCode} หมู่ {request.BloodType} จำนวน {request.Amount} Unit ให้ผู้ป่วย {request.PatientName} (ความเร่งด่วน: {request.Urgency})"
                    : $"ส่งคำขอเบิกสำรองคลัง {request.productCode} หมู่ {request.BloodType} จำนวน {request.Amount} Unit (สาเหตุ: {request.RequestReason})";

                await AddTimelineLogAsync(request.Id, "Submitted", detailText, CurrentUserId);

                var hubAdmins = await _context.Users.Where(u => u.Role == "HUB_ADMIN").ToListAsync();
                foreach (var admin in hubAdmins)
                {
                    _context.Notifications.Add(new Notification
                    {
                        UserId = admin.Id,
                        ReferenceType = "BloodRequest",
                        ReferenceId = request.Id,
                        Title = "มีคำขอเบิกเลือดใหม่",
                        Message = $"{hospName} ส่งคำขอเบิก {request.productCode} หมู่ {request.BloodType} จำนวน {request.Amount} ถุง ({request.RequestType})",
                        Type = "Submitted",
                        IsRead = false,
                        CreatedAt = DateTime.Now
                    });
                }
                await _context.SaveChangesAsync();

                await transaction.CommitAsync();

                // ── Push: แจ้ง HUB_ADMIN ทุกคนว่ามีคำขอเบิกใหม่ ──
                await FirePushToUsersAsync(
                    hubAdmins.Select(u => u.Id),
                    "🩸 มีคำขอเบิกเลือดใหม่",
                    "มีคำขอเบิกเลือดใหม่ กรุณาเข้าสู่ระบบ CRHRBU เพื่อดูรายละเอียด",
                    "./");

                return Ok(new
                {
                    success = true,
                    requestId = request.Id,
                    message = "บันทึกใบเบิกเลือดเรียบร้อยแล้ว (สถานะ: Submitted)"
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();

                return StatusCode(500, new
                {
                    success = false,
                    message = ex.Message
                });
            }
        }

        // ============================================================
        // ขอสำรองคลังหลายหมู่เลือด/หลายส่วนประกอบในใบเดียว (Stock เท่านั้น)
        // - สร้างคำขอแยกตามหมู่เลือด + ส่วนประกอบ ใน transaction เดียว (ผิดรายการใดรายการหนึ่ง = ไม่บันทึกเลย)
        // - แต่ละรายการเป็นคำขอปกติเหมือน requests/create (กระดาน อนุมัติ จ่าย ติดตามแยกตามรายการเหมือนเดิม)
        // - แจ้งเตือน/Push ถึง HUB_ADMIN ครั้งเดียวต่อใบ
        // ============================================================
        [HttpPost("requests/create-batch")]
        public async Task<IActionResult> CreateBloodRequestBatch([FromBody] BloodRequestBatchCreateDto dto)
        {
            if (dto == null)
                return BadRequest(new { success = false, message = "ข้อมูลไม่ถูกต้อง" });

            var requester = CurrentUserId.HasValue
                ? await _context.Users
                    .AsNoTracking()
                    .Where(u => u.Id == CurrentUserId.Value)
                    .Select(u => new { u.HospitalId, u.NationId })
                    .FirstOrDefaultAsync()
                : null;
            if (requester == null)
                return Unauthorized(new { success = false, message = "ไม่พบข้อมูลผู้ใช้งาน กรุณาเข้าสู่ระบบใหม่" });

            var missingProfileItems = new List<string>();
            if (!requester.HospitalId.HasValue) missingProfileItems.Add("โรงพยาบาลต้นสังกัด");
            if (string.IsNullOrWhiteSpace(requester.NationId)) missingProfileItems.Add("เลขบัตรประจำตัวประชาชน");
            if (missingProfileItems.Count > 0)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    success = false,
                    code = "PROFILE_INCOMPLETE",
                    message = $"ข้อมูลผู้ใช้งานยังไม่ได้รับการอัปเดต ({string.Join(" / ", missingProfileItems)}) โปรดติดต่อผู้ดูแลระบบ (Admin) ก่อนใช้งาน"
                });
            }

            if (dto.RequestingHospitalId != requester.HospitalId.Value)
            {
                return StatusCode(StatusCodes.Status403Forbidden, new
                {
                    success = false,
                    code = "HOSPITAL_MISMATCH",
                    message = "โรงพยาบาลในใบคำขอไม่ตรงกับโรงพยาบาลต้นสังกัดของบัญชี กรุณาออกจากระบบแล้วเข้าสู่ระบบใหม่"
                });
            }

            if (string.IsNullOrWhiteSpace(dto.RequestReason))
                return BadRequest(new { success = false, message = "กรุณาระบุเหตุผลการขอเบิกสำรองคลัง" });

            const int MaxBatchItems = 40;
            var allowedBloodTypes = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "O", "A", "B", "AB" }; // คอลัมน์ blood_type เป็น enum('O','A','B','AB')
            var items = (dto.Items ?? new List<BloodRequestBatchItemDto>())
                .Select(i => new
                {
                    BloodType = (i.BloodType ?? string.Empty).Trim(),
                    ProductCode = (i.ProductCode ?? string.Empty).Trim(),
                    i.Amount
                })
                .ToList();

            if (items.Count == 0)
                return BadRequest(new { success = false, message = "กรุณาระบุหมู่เลือดและจำนวนที่ต้องการอย่างน้อย 1 รายการ" });
            if (items.Count > MaxBatchItems)
                return BadRequest(new { success = false, message = $"ขอได้ไม่เกิน {MaxBatchItems} รายการต่อใบ" });
            if (items.Any(i => !allowedBloodTypes.Contains(i.BloodType) || string.IsNullOrWhiteSpace(i.ProductCode) || i.Amount <= 0))
                return BadRequest(new { success = false, message = "รายการไม่ถูกต้อง: ตรวจสอบหมู่เลือด ส่วนประกอบ และจำนวน (ต้องมากกว่า 0)" });
            if (items.GroupBy(i => (i.BloodType.ToUpperInvariant(), i.ProductCode.ToUpperInvariant())).Any(g => g.Count() > 1))
                return BadRequest(new { success = false, message = "พบรายการหมู่เลือด/ส่วนประกอบซ้ำกันในใบเดียว" });

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var urgency = string.IsNullOrWhiteSpace(dto.Urgency) ? "Normal" : dto.Urgency;
                var created = new List<BloodRequest>();

                foreach (var item in items)
                {
                    var request = new BloodRequest
                    {
                        RequestingHospitalId = dto.RequestingHospitalId,
                        RequestType = "Stock",
                        RequestReason = dto.RequestReason,
                        Urgency = urgency,
                        BloodType = item.BloodType,
                        productCode = item.ProductCode,
                        Amount = item.Amount,
                        ApprovedQuantity = 0,
                        OutstandingQuantity = 0,
                        Status = "Submitted",
                        CreatedAt = DateTime.Now
                    };
                    _context.BloodRequests.Add(request);
                    created.Add(request);
                }
                await _context.SaveChangesAsync();

                foreach (var request in created)
                {
                    await AddTimelineLogAsync(
                        request.Id,
                        "Submitted",
                        $"ส่งคำขอเบิกสำรองคลัง {request.productCode} หมู่ {request.BloodType} จำนวน {request.Amount} Unit (สาเหตุ: {request.RequestReason}) [ส่งพร้อมกัน {created.Count} รายการในใบเดียว]",
                        CurrentUserId);
                }

                var requestingHospital = await _context.Hospitals.FindAsync(dto.RequestingHospitalId);
                string hospName = requestingHospital?.name ?? $"รพ. รหัส #{dto.RequestingHospitalId}";
                int totalUnits = created.Sum(r => r.Amount);
                string ids = string.Join(", ", created.Select(r => "#" + r.Id));

                var hubAdmins = await _context.Users.Where(u => u.Role == "HUB_ADMIN").ToListAsync();
                foreach (var admin in hubAdmins)
                {
                    _context.Notifications.Add(new Notification
                    {
                        UserId = admin.Id,
                        ReferenceType = "BloodRequest",
                        ReferenceId = created[0].Id,
                        Title = "มีคำขอเบิกเลือดใหม่",
                        Message = $"{hospName} ส่งคำขอเบิกสำรองคลัง {created.Count} รายการ รวม {totalUnits} ถุง ({ids})",
                        Type = "Submitted",
                        IsRead = false,
                        CreatedAt = DateTime.Now
                    });
                }
                await _context.SaveChangesAsync();

                await transaction.CommitAsync();

                await FirePushToUsersAsync(
                    hubAdmins.Select(u => u.Id),
                    "🩸 มีคำขอเบิกเลือดใหม่",
                    "มีคำขอเบิกเลือดใหม่ กรุณาเข้าสู่ระบบ CRHRBU เพื่อดูรายละเอียด",
                    "./");

                return Ok(new
                {
                    success = true,
                    requestIds = created.Select(r => r.Id).ToList(),
                    count = created.Count,
                    totalUnits,
                    message = $"บันทึกใบเบิกเลือดสำรองคลัง {created.Count} รายการเรียบร้อยแล้ว (สถานะ: Submitted)"
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = ex.Message });
            }
        }

        [HttpPut("requests/acknowledge/{id}")]
        public async Task<IActionResult> AcknowledgeRequest(int id, [FromQuery] int userId)
        {
            try
            {
                var request = await _context.BloodRequests.FindAsync(id);

                if (request == null)
                    return NotFound("ไม่พบใบคำขอเบิกโลหิต");

                var status = request.Status?.Trim().ToLower();

                if (status != "submitted" && status != "pending")
                {
                    return BadRequest($"สถานะปัจจุบันคือ [{request.Status}]");
                }

                request.Status = "Acknowledged";
                request.AcknowledgedDate = DateTime.Now;
                request.AcknowledgedBy = userId > 0 ? userId : null;

                await AddTimelineLogAsync(request.Id, "Acknowledged", "ธนาคารเลือดศูนย์ (HUB) รับทราบคำขอแล้ว กำลังดำเนินการจัดเตรียม", CurrentUserId ?? userId);

                var targetUsers = await _context.Users.Where(u => u.HospitalId == request.RequestingHospitalId).ToListAsync();
                foreach (var user in targetUsers)
                {
                    _context.Notifications.Add(new Notification
                    {
                        UserId = user.Id,
                        ReferenceType = "BloodRequest",
                        ReferenceId = request.Id,
                        Title = "HUB รับทราบคำขอแล้ว",
                        Message = $"ใบคำขอเลขที่ #{request.Id} ได้รับการรับทราบจากธนาคารเลือดศูนย์แล้ว",
                        Type = "Acknowledged",
                        IsRead = false,
                        CreatedAt = DateTime.Now
                    });
                }

                await _context.SaveChangesAsync();

                // ── Push: แจ้ง Users ของ รพ. ที่ส่งคำขอ ──
                await FirePushToUsersAsync(
                    targetUsers.Select(u => u.Id),
                    "✅ HUB รับทราบคำขอแล้ว",
                    $"ใบคำขอ #{request.Id} ได้รับการรับทราบจากธนาคารเลือดศูนย์ กำลังจัดเตรียม",
                    "./");

                return Ok(new
                {
                    success = true,
                    status = request.Status
                });
            }
            catch (Exception ex)
            {
                return BadRequest(ex.ToString());
            }
        }

        [HttpPut("requests/shipping/{id}")]
        public async Task<IActionResult> ShippingRequest(int id)
        {
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var request = await _context.BloodRequests.FindAsync(id);
                if (request == null) return NotFound("ไม่พบใบคำขอเบิกโลหิต");

                if (request.Status != "Approved" && request.Status != "Outstanding" && request.Status != "Shipping")
                    return BadRequest("เปลี่ยนสถานะเป็น Shipping ได้เฉพาะคำขอที่อนุมัติจ่ายแล้วเท่านั้น");

                var bloodUnits = await _context.BloodUnits
                    .Where(u => u.BloodRequestId == id && u.Status == "Approved")
                    .ToListAsync();
                if (bloodUnits.Count == 0)
                    return BadRequest("ไม่พบถุงเลือดที่พร้อมส่ง หรือถุงทั้งหมดถูกส่ง/รับไปแล้ว");

                // คงสถานะ Outstanding ไว้หากยังมีจำนวนค้างจ่าย
                request.Status = (request.OutstandingQuantity ?? 0) > 0 ? "Outstanding" : "Shipping";

                foreach (var unit in bloodUnits)
                {
                    unit.Status = "InTransit";
                    _context.BloodUnitHistories.Add(new BloodUnitHistory
                    {
                        BloodUnitId = unit.Id,
                        BagNumber = unit.BagNumber,
                        LocationId = request.RequestingHospitalId,
                        UserId = CurrentUserId,
                        ActionType = "Shipping",
                        OldStatus = "Approved",
                        NewStatus = "InTransit",
                        Remarks = $"โลหิตอยู่ระหว่างขนส่ง สำหรับใบเบิกเลขที่ #{request.Id}"
                    });
                }

                var bagList = bloodUnits.Select(u => u.BagNumber).Where(b => !string.IsNullOrEmpty(b)).ToList();
                string bagStr = bagList.Any() ? string.Join(", ", bagList) : "-";
                await AddTimelineLogAsync(request.Id, "Shipping", $"กำลังจัดส่งโลหิตไปยัง รพ. ปลายทาง (ถุงโลหิต: {bagStr})", CurrentUserId);

                var targetUsers = await _context.Users.Where(u => u.HospitalId == request.RequestingHospitalId).ToListAsync();
                foreach (var user in targetUsers)
                {
                    _context.Notifications.Add(new Notification
                    {
                        UserId = user.Id,
                        ReferenceType = "BloodRequest",
                        ReferenceId = request.Id,
                        Title = "โลหิตอยู่ระหว่างขนส่ง",
                        Message = $"ใบคำขอเลขที่ #{request.Id} กำลังนำส่งไปยังโรงพยาบาลของคุณ",
                        Type = "Shipping",
                        IsRead = false,
                        CreatedAt = DateTime.Now
                    });
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                return Ok(new { success = true, message = "🚚 อัปเดตสถานะกำลังขนส่งสำเร็จ", status = request.Status });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการอัปเดตสถานะขนส่ง", error = ex.Message });
            }
        }

        // ============================================================
        // Receive workflow (uses existing tables only; no schema change)
        // ============================================================
        [HttpGet("requests/receive-pending")]
        [Authorize(Roles = "HUB_ADMIN,NODE_ADMIN,COMMUNITY_ADMIN")]
        public async Task<IActionResult> GetRequestsPendingReceipt()
        {
            if (!CurrentHospitalId.HasValue)
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "ไม่พบ Hospital ID ของผู้ใช้งาน" });

            var targetHospitalId = CurrentHospitalId.Value;
            var pendingRequestIds = await _context.BloodUnits
                .Where(u => u.HospitalId == targetHospitalId
                    && u.Status == "InTransit"
                    && u.BloodRequestId.HasValue)
                .Select(u => u.BloodRequestId!.Value)
                .Distinct()
                .ToListAsync();

            if (pendingRequestIds.Count == 0) return Ok(Array.Empty<object>());

            var sourceHospital = await _context.Hospitals
                .Where(h => h.id == 1)
                .Select(h => h.name)
                .FirstOrDefaultAsync();

            var requestRows = await _context.BloodRequests
                .Where(r => pendingRequestIds.Contains(r.Id) && r.RequestingHospitalId == targetHospitalId)
                .OrderByDescending(r => r.CreatedAt)
                .Select(r => new
                {
                    requestId = r.Id,
                    targetHospitalId = r.RequestingHospitalId,
                    sourceHospitalId = 1,
                    sourceHospitalName = sourceHospital ?? "โรงพยาบาลศูนย์",
                    bloodType = r.BloodType,
                    productCode = r.productCode,
                    amount = r.Amount,
                    approvedQuantity = r.ApprovedQuantity,
                    status = r.Status
                })
                .ToListAsync();

            var result = new List<object>();
            foreach (var requestRow in requestRows)
            {
                var units = await _context.BloodUnits
                    .Where(u => u.BloodRequestId == requestRow.requestId && u.HospitalId == targetHospitalId
                        && u.Status == "InTransit")
                    .OrderBy(u => u.BagNumber)
                    .Select(u => new
                    {
                        bagNumber = u.BagNumber,
                        bloodType = u.BloodType,
                        productCode = u.ProductCode,
                        expiryDate = u.ExpiryDate,
                        expiryDateVerified = _context.BloodUnitHistories.Any(h => h.BloodUnitId == u.Id &&
                            (h.ActionType == "Receive" || h.ActionType == "Import")),
                        status = u.Status
                    })
                    .ToListAsync();

                if (units.Count > 0)
                {
                    result.Add(new
                    {
                        requestRow.requestId,
                        requestRow.targetHospitalId,
                        requestRow.sourceHospitalId,
                        requestRow.sourceHospitalName,
                        requestRow.bloodType,
                        requestRow.productCode,
                        requestRow.amount,
                        requestRow.approvedQuantity,
                        requestRow.status,
                        units
                    });
                }
            }

            return Ok(result);
        }

        [HttpPost("requests/{id}/receive")]
        [Authorize(Roles = "HUB_ADMIN,NODE_ADMIN,COMMUNITY_ADMIN")]
        public async Task<IActionResult> ReceiveBloodRequest(int id, [FromBody] ReceiveBloodRequestPayload payload)
        {
            if (!CurrentHospitalId.HasValue)
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "ไม่พบ Hospital ID ของผู้ใช้งาน" });
            if (payload?.BagNumbers == null || payload.BagNumbers.Count == 0)
                return BadRequest(new { message = "กรุณาสแกนถุงเลือดอย่างน้อย 1 ถุงก่อนยืนยันรับ" });

            var targetHospitalId = CurrentHospitalId.Value;
            var normalizedBags = payload.BagNumbers
                .Where(b => !string.IsNullOrWhiteSpace(b))
                .Select(b => b.Trim().ToUpperInvariant())
                .ToList();

            if (normalizedBags.Count != payload.BagNumbers.Count || normalizedBags.Distinct(StringComparer.OrdinalIgnoreCase).Count() != normalizedBags.Count)
                return BadRequest(new { message = "พบหมายเลขถุงเลือดว่างหรือซ้ำกัน" });

            var request = await _context.BloodRequests.FirstOrDefaultAsync(r => r.Id == id);
            if (request == null) return NotFound(new { message = "ไม่พบใบจ่ายเลือด" });
            if (request.RequestingHospitalId != targetHospitalId || !CanAccessHospital(request.RequestingHospitalId))
                return StatusCode(StatusCodes.Status403Forbidden, new { message = "ไม่มีสิทธิ์รับเลือดของโรงพยาบาลนี้" });

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var unitsToReceive = new List<BloodUnit>();
                foreach (var bagNumber in normalizedBags)
                {
                    var unit = await _context.BloodUnits.FirstOrDefaultAsync(u => u.BagNumber == bagNumber);
                    if (unit == null || unit.BloodRequestId != id || unit.HospitalId != targetHospitalId)
                        return BadRequest(new { message = $"ถุง {bagNumber} ไม่ได้อยู่ในใบจ่ายนี้หรือไม่ตรงกับโรงพยาบาลปลายทาง" });
                    if (unit.Status != "InTransit")
                        return BadRequest(new { message = $"ถุง {bagNumber} ยังไม่ได้อยู่ในสถานะกำลังขนส่ง หรือรับเข้าคลังไปแล้ว (สถานะปัจจุบัน: {unit.Status})" });

                    // Approval may create a legacy placeholder expiry date for a bag not previously
                    // registered in inventory. Do not treat that placeholder as verified clinical data.
                    bool expiryVerified = await _context.BloodUnitHistories.AnyAsync(h =>
                        h.BloodUnitId == unit.Id && (h.ActionType == "Receive" || h.ActionType == "Import"));
                    DateTime actualExpiry = default;
                    var hasSubmittedExpiry = payload.ExpiryDates != null &&
                        payload.ExpiryDates.TryGetValue(bagNumber, out actualExpiry);
                    if (!expiryVerified && !hasSubmittedExpiry)
                        return BadRequest(new { message = $"ถุง {bagNumber} ยังไม่มีวันหมดอายุที่ยืนยันแล้ว กรุณากรอกวันหมดอายุตามฉลากจริงก่อนรับ" });

                    if (hasSubmittedExpiry)
                    {
                        // ปลายทางแก้วันหมดอายุตามฉลากจริงได้ทุกถุง (ถุงที่ยังไม่เคยยืนยันต้องส่งมาเสมอ)
                        if (actualExpiry.Date < DateTime.Today)
                            return BadRequest(new { message = $"ถุง {bagNumber} หมดอายุตามฉลากแล้ว ไม่สามารถยืนยันรับเข้าคลังได้" });
                        unit.ExpiryDate = actualExpiry.Date;
                    }
                    else if (unit.ExpiryDate.Date < DateTime.Today)
                    {
                        return BadRequest(new { message = $"ถุง {bagNumber} หมดอายุแล้ว ไม่สามารถยืนยันรับเข้าคลังได้" });
                    }
                    unitsToReceive.Add(unit);
                }

                foreach (var unit in unitsToReceive)
                {
                    // Atomic status transition prevents a repeated/concurrent confirmation
                    // from increasing the destination stock twice for the same bag.
                    // อัปเดตแบบ atomic โดยตรวจทั้งสถานะ ใบจ่าย และโรงพยาบาลปลายทาง
                    // ป้องกันการรับซ้ำหรือรับถุงที่ไม่ได้อยู่ในใบจ่ายนี้
                    var transitioned = await _context.Database.ExecuteSqlRawAsync(
                        // ใช้ชื่อคอลัมน์จริงของตาราง bloodunits (snake_case) — เดิมใช้ BloodRequestId/HospitalId ทำให้ error 500
                        "UPDATE bloodunits SET Status = 'Available' WHERE id = {0} AND Status = 'InTransit' AND blood_request_id = {1} AND hospital_id = {2}",
                        unit.Id, id, targetHospitalId);
                    if (transitioned != 1)
                        return Conflict(new { message = $"ถุง {unit.BagNumber} ถูกเปลี่ยนสถานะไปแล้ว กรุณารีเฟรชรายการ" });

                    var statusEntry = _context.Entry(unit).Property(u => u.Status);
                    statusEntry.CurrentValue = "Available";
                    statusEntry.OriginalValue = "Available";
                    statusEntry.IsModified = false;

                    var source = string.IsNullOrWhiteSpace(unit.Source) ? "CENTER" : unit.Source.Trim().ToUpperInvariant();
                    var productCode = string.IsNullOrWhiteSpace(unit.ProductCode) ? "PRC" : unit.ProductCode.Trim().ToUpperInvariant();
                    var bloodType = string.IsNullOrWhiteSpace(unit.BloodType) ? "O" : unit.BloodType.Trim().ToUpperInvariant();

                    var stockSql = @"
                        INSERT INTO hospital_blood_stocks (hospital_id, product_type, blood_group, source, quantity, last_updated)
                        VALUES ({0}, {1}, {2}, {3}, 1, CURRENT_TIMESTAMP)
                        ON DUPLICATE KEY UPDATE quantity = quantity + 1, last_updated = CURRENT_TIMESTAMP;";
                    await _context.Database.ExecuteSqlRawAsync(stockSql, targetHospitalId, productCode, bloodType, source);

                    _context.BloodUnitHistories.Add(new BloodUnitHistory
                    {
                        BloodUnitId = unit.Id,
                        BagNumber = unit.BagNumber,
                        LocationId = targetHospitalId,
                        UserId = CurrentUserId,
                        ActionType = "Receive",
                        OldStatus = "InTransit",
                        NewStatus = "Available",
                        Remarks = $"โรงพยาบาลปลายทางยืนยันรับถุงเลือดจากใบจ่าย #{id}"
                    });
                }

                await _context.SaveChangesAsync();
                await AddTimelineLogAsync(id, request.Status ?? "Received", $"โรงพยาบาลปลายทางยืนยันรับเลือด {unitsToReceive.Count} ถุง: {string.Join(", ", normalizedBags)}", CurrentUserId);
                await RecalculateBloodRequestStatusAsync(id);
                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                return Ok(new
                {
                    success = true,
                    requestId = id,
                    receivedCount = unitsToReceive.Count,
                    message = $"ยืนยันรับเลือด {unitsToReceive.Count} ถุงเข้าคลังเรียบร้อยแล้ว"
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(StatusCodes.Status500InternalServerError, new
                {
                    message = "เกิดข้อผิดพลาดในการยืนยันรับเลือด",
                    detail = ex.InnerException?.Message ?? ex.Message
                });
            }
        }

        // ============================================================
        // ตัดยอดคลัง HUB ตอนอนุมัติจ่าย ให้ตรงแหล่งที่มา (source) ของถุง
        // hospital_blood_stocks แยกแถวตาม hospital_id + product_type + blood_group + source
        // เดิม UPDATE ไม่กรอง source ทำให้จ่าย 1 ถุงแต่ถูกหักจากทุกแหล่งที่มีกรุ๊ป/ผลิตภัณฑ์เดียวกัน
        // ============================================================
        private const int HubStockHospitalId = 1;

        private static string NormalizeStockSource(string? source) =>
            string.IsNullOrWhiteSpace(source) ? "CENTER" : source.Trim().ToUpper();

        // ถุงที่ยังไม่มีใน bloodunits (คลังแบบนับจำนวน): เลือกแหล่งที่ยังมียอดคงเหลือ
        // ให้ CENTER ก่อน แล้วตามด้วยแหล่งที่มียอดมากที่สุด; ถ้าไม่มียอดเลยใช้ CENTER
        private async Task<string> ResolveHubStockSourceForNewUnitAsync(string? productCode, string? bloodGroup)
        {
            var pCode = productCode ?? string.Empty;
            var bGroup = bloodGroup ?? string.Empty;
            var sources = await _context.Database
                .SqlQuery<string>($@"
                    SELECT source AS Value
                    FROM hospital_blood_stocks
                    WHERE hospital_id = {HubStockHospitalId}
                        AND product_type = {pCode}
                        AND blood_group = {bGroup}
                        AND quantity > 0
                    ORDER BY CASE WHEN UPPER(source) = 'CENTER' THEN 0 ELSE 1 END, quantity DESC
                    LIMIT 1")
                .ToListAsync();
            return NormalizeStockSource(sources.FirstOrDefault());
        }

        private async Task DeductHubStockAsync(string? productCode, string? bloodGroup, string? source)
        {
            await _context.Database.ExecuteSqlRawAsync(@"
                UPDATE hospital_blood_stocks
                SET quantity = GREATEST(0, quantity - 1),
                    last_updated = CURRENT_TIMESTAMP
                WHERE hospital_id = {0}
                    AND product_type = {1}
                    AND blood_group = {2}
                    AND source = {3}
                    AND quantity > 0;",
                HubStockHospitalId,
                productCode ?? string.Empty,
                bloodGroup ?? string.Empty,
                NormalizeStockSource(source));
        }

        [HttpPut("requests/approve-v2/{id}")]
        [Authorize(Roles = "HUB_ADMIN")]
        public async Task<IActionResult> ApproveBloodRequestV2(int id, [FromBody] ApproveV2Payload payload)
        {
            if (payload == null) return BadRequest("ข้อมูลการอนุมัติไม่ถูกต้อง");

            var request = await _context.BloodRequests.FindAsync(id);
            if (request == null) return NotFound("ไม่พบใบคำขอเบิกโลหิต");

            if (request.Status != "Acknowledged")
                return BadRequest("ต้องทำการ Acknowledged คำขอก่อนทำการอนุมัติ");

            if (payload.ApprovedQuantity < 0 || payload.ApprovedQuantity > request.Amount)
                return BadRequest($"จำนวนอนุมัติไม่ถูกต้อง (ต้องอยู่ระหว่าง 0 ถึง {request.Amount})");

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                request.Status = payload.ApprovedQuantity < request.Amount ? "Outstanding" : "Approved";
                request.ApprovedQuantity = payload.ApprovedQuantity;
                request.OutstandingQuantity = request.Amount - payload.ApprovedQuantity;
                request.OutstandingRemark = payload.OutstandingRemark;
                request.PickupDeadline = DateTime.Now.AddDays(2);

                if (payload.ApprovedQuantity > 0 &&
                    (payload.BagNumbers == null || payload.BagNumbers.Count != payload.ApprovedQuantity))
                {
                    return BadRequest($"❌ จำนวนถุงที่สแกน ({payload.BagNumbers?.Count ?? 0}) ไม่ตรงกับจำนวนที่อนุมัติ ({payload.ApprovedQuantity})");
                }

                if (payload.BagNumbers != null && payload.BagNumbers.Any())
                {
                    var normalizedV2Bags = payload.BagNumbers
                        .Where(x => !string.IsNullOrWhiteSpace(x))
                        .Select(x => x.Trim().ToUpper())
                        .ToList();

                    if (normalizedV2Bags.Count != payload.BagNumbers.Count ||
                        normalizedV2Bags.Distinct().Count() != normalizedV2Bags.Count)
                    {
                        return BadRequest("❌ พบหมายเลขถุงเลือดว่างหรือซ้ำกัน");
                    }

                    // ระบบคลังปัจจุบันเป็นแบบ Quantity-based:
                    // ไม่จำเป็นต้องมี BloodUnit ของทุกถุงตั้งแต่ตอนรับเข้าคลัง
                    // หากสแกน BagNumber ที่ยังไม่มีใน BloodUnits ให้สร้างรายการตอนอนุมัติจ่าย
                    // แต่ถ้ามีข้อมูลเดิมอยู่แล้ว ต้องตรวจสอบว่าไม่ถูกใช้/ผูกกับคำขออื่น
                    foreach (var bagNum in normalizedV2Bags)
                    {
                        var existingUnit = await _context.BloodUnits
                            .FirstOrDefaultAsync(b => b.BagNumber == bagNum);

                        if (existingUnit != null)
                        {
                            if (existingUnit.BloodRequestId.HasValue)
                                return BadRequest($"❌ ถุงเลือด {bagNum} ถูกผูกกับใบคำขอ #{existingUnit.BloodRequestId.Value} อยู่แล้ว ไม่สามารถนำมาใช้ซ้ำได้จนกว่าจะ Release");

                            if (!string.Equals(existingUnit.Status, "Available", StringComparison.OrdinalIgnoreCase))
                                return BadRequest($"❌ ถุงเลือด {bagNum} ไม่อยู่ในสถานะ Available (สถานะปัจจุบัน: {existingUnit.Status})");

                            if (existingUnit.HospitalId != 1)
                                return BadRequest($"❌ ถุงเลือด {bagNum} ไม่ได้อยู่ในคลังโรงพยาบาลศูนย์");

                            if (existingUnit.ExpiryDate.Date < DateTime.Today)
                                return BadRequest($"❌ ถุงเลือด {bagNum} หมดอายุแล้ว ไม่สามารถนำมาจ่ายได้");
                        }
                    }

                    foreach (var bagNum in normalizedV2Bags)
                    {
                        var bloodUnit = await _context.BloodUnits.FirstOrDefaultAsync(b => b.BagNumber == bagNum);
                        if (bloodUnit == null)
                        {
                            bloodUnit = new BloodUnit
                            {
                                BagNumber = bagNum,
                                BloodType = request.BloodType,
                                ProductCode = request.productCode,
                                Status = "Approved",
                                HospitalId = request.RequestingHospitalId,
                                BloodRequestId = request.Id,
                                ExpiryDate = DateTime.Now.AddDays(35),
                                Source = await ResolveHubStockSourceForNewUnitAsync(request.productCode, request.BloodType)
                            };
                            _context.BloodUnits.Add(bloodUnit);
                        }
                        else
                        {
                            bloodUnit.Status = "Approved";
                            bloodUnit.BloodRequestId = request.Id;
                            bloodUnit.HospitalId = request.RequestingHospitalId;
                            _context.BloodUnits.Update(bloodUnit);
                        }

                        await _context.SaveChangesAsync();

                        _context.BloodUnitHistories.Add(new BloodUnitHistory
                        {
                            BloodUnitId = bloodUnit.Id,
                            BagNumber = bagNum,
                            LocationId = request.RequestingHospitalId,
                            UserId = CurrentUserId,
                            ActionType = "ApproveAllocation",
                            OldStatus = "Available",
                            NewStatus = "Approved",
                            Remarks = $"รพ.ศูนย์อนุมัติจ่าย (จัดจ่าย {payload.ApprovedQuantity}/{request.Amount} ถุง) สำหรับใบเบิกเลขที่ #{request.Id}"
                        });

                        await DeductHubStockAsync(request.productCode, request.BloodType, bloodUnit.Source);
                    }
                }

                string approvedBagsText = (payload.BagNumbers != null && payload.BagNumbers.Any())
                    ? string.Join(", ", payload.BagNumbers)
                    : "ไม่มีการระบุบาร์โค้ด";
                string approveDesc = $"อนุมัติเบิกโลหิต {payload.ApprovedQuantity}/{request.Amount} Unit (หมายเลขถุง: {approvedBagsText})";
                if (request.OutstandingQuantity > 0)
                {
                    approveDesc += $" [ค้างจ่าย {request.OutstandingQuantity} Unit - เหตุผล: {payload.OutstandingRemark ?? "-"}]";
                }
                await AddTimelineLogAsync(request.Id, request.Status, approveDesc, CurrentUserId);

                var targetUsers = await _context.Users.Where(u => u.HospitalId == request.RequestingHospitalId).ToListAsync();
                foreach (var user in targetUsers)
                {
                    _context.Notifications.Add(new Notification
                    {
                        UserId = user.Id,
                        ReferenceType = "BloodRequest",
                        ReferenceId = request.Id,
                        Title = "คำขอได้รับอนุมัติ",
                        Message = $"ใบคำขอ #{request.Id} อนุมัติ {request.ApprovedQuantity}/{request.Amount} ถุง (ค้างจ่าย {request.OutstandingQuantity} ถุง)",
                        Type = "Approved",
                        IsRead = false,
                        CreatedAt = DateTime.Now
                    });
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                // ── Push: แจ้ง Users ของ รพ. ที่ส่งคำขอ ──
                await FirePushToUsersAsync(
                    targetUsers.Select(u => u.Id),
                    "🩸 คำขอเบิกเลือดได้รับอนุมัติ",
                    $"ใบคำขอ #{request.Id} อนุมัติ {request.ApprovedQuantity}/{request.Amount} ถุง" +
                        (request.OutstandingQuantity > 0 ? $" (ค้างจ่าย {request.OutstandingQuantity} ถุง)" : ""),
                    "./");

                return Ok(new
                {
                    success = true,
                    message = $"อนุมัติคำขอสำเร็จ (อนุมัติ {request.ApprovedQuantity} / ค้างจ่าย {request.OutstandingQuantity})",
                    requestId = request.Id,
                    pickupDeadline = request.PickupDeadline
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, $"เกิดข้อผิดพลาดในการบันทึกการอนุมัติ: {ex.Message}");
            }
        }

        [HttpPost("requests/mark-read")]
        public async Task<IActionResult> MarkRequestAsRead([FromBody] ReadLogDto dto)
        {
            if (dto == null || dto.RequestId <= 0)
                return BadRequest("ข้อมูลไม่ถูกต้อง");

            if (!CurrentUserId.HasValue)
                return Unauthorized();

            if (!IsHubAdmin && !CurrentHospitalId.HasValue)
                return Unauthorized();

            var actingUserId = CurrentUserId.Value;
            var actingHospitalId = CurrentHospitalId ?? dto.HospitalId;
            if (actingHospitalId <= 0)
                return BadRequest("ไม่พบข้อมูลโรงพยาบาลใน Token");

            try
            {
                var existing = await _context.BloodRequestReadLogs
                    .FirstOrDefaultAsync(x => x.RequestId == dto.RequestId && x.UserId == actingUserId);

                if (existing == null)
                {
                    var readLog = new BloodRequestReadLog
                    {
                        RequestId = dto.RequestId,
                        UserId = actingUserId,
                        HospitalId = actingHospitalId,
                        ReadAt = DateTime.Now
                    };
                    _context.BloodRequestReadLogs.Add(readLog);

                    _context.BloodRequestLogs.Add(new BloodRequestLog
                    {
                        RequestId = dto.RequestId,
                        UserId = actingUserId,
                        HospitalId = actingHospitalId,
                        Action = "Read",
                        OldStatus = null,
                        NewStatus = null,
                        Reason = "เปิดอ่านรายละเอียดคำขอ",
                        IpAddress = HttpContext.Connection.RemoteIpAddress?.ToString(),
                        CreatedAt = DateTime.Now
                    });

                    await _context.SaveChangesAsync();
                }

                return Ok(new { success = true, message = "บันทึกสถานะการอ่านข้ามอุปกรณ์สำเร็จ" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการบันทึกการอ่าน", error = ex.Message });
            }
        }

        // ============================================================
        // ยกเลิกใบจ่ายที่เลย Pickup Deadline (Blood Request Dashboard)
        // - Deadline เริ่มเมื่อ Approved
        // - ไม่ Auto Cancel
        // - HUB_ADMIN เป็นผู้กดยกเลิกเอง
        // - ใช้เฉพาะ Approved / Outstanding
        // - ห้ามยกเลิก Shipping / Received / Completed
        // - คืนเฉพาะถุงที่ยัง Approved กลับคลัง HUB
        // ============================================================
        [HttpPut("requests/cancel-expired/{id}")]
        [Authorize(Roles = "HUB_ADMIN")]
        public async Task<IActionResult> CancelExpiredBloodRequest(
            int id,
            [FromBody] CancelRequestDto dto)
        {
            var request = await _context.BloodRequests.FindAsync(id);
            if (request == null)
                return NotFound(new { success = false, message = "ไม่พบใบคำขอเบิกโลหิต" });

            if (!IsHubAdmin || !CurrentUserId.HasValue)
                return Forbid();

            // Authorization is based on the authenticated JWT identity.
            // actingUserId is retained only for backward-compatible request shape.
            var actingUserId = CurrentUserId.Value;

            var status = request.Status?.Trim() ?? string.Empty;

            // รองรับข้อมูลเก่าที่เคยถูกบันทึกเป็น Expired:
            // ถ้าอนุมัติครบแล้วและยังไม่มีการรับ/ส่งออก ให้ถือเป็น Approved เพื่อให้ Admin ปิดใบเก่าได้
            if (string.Equals(status, "Expired", StringComparison.OrdinalIgnoreCase) &&
                (request.OutstandingQuantity ?? 0) == 0 &&
                (request.ApprovedQuantity ?? 0) >= request.Amount)
            {
                status = "Approved";
            }

            if (!string.Equals(status, "Approved", StringComparison.OrdinalIgnoreCase))
            {
                return BadRequest(new
                {
                    success = false,
                    message = $"การคืนคลังตาม Pickup Deadline ทำได้เฉพาะใบจ่ายสถานะ Approved เท่านั้น (ปัจจุบัน: {request.Status})"
                });
            }

            if (!request.PickupDeadline.HasValue ||
                request.PickupDeadline.Value > DateTime.Now)
            {
                return BadRequest(new
                {
                    success = false,
                    message = "ยังไม่พ้น Pickup Deadline ไม่สามารถยกเลิกใบจ่ายได้"
                });
            }

            using var transaction = await _context.Database.BeginTransactionAsync();

            try
            {
                var hubHospital = await _context.Hospitals
                    .FirstOrDefaultAsync(h => h.type != null && h.type.ToUpper() == "HUB");

                if (hubHospital == null)
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = "ไม่พบโรงพยาบาลประเภท HUB ในระบบ"
                    });
                }

                var allocatedUnits = await _context.BloodUnits
                    .Where(u => u.BloodRequestId == id)
                    .ToListAsync();

                if (!allocatedUnits.Any())
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = "ไม่พบถุงเลือดที่ผูกกับใบจ่ายนี้"
                    });
                }

                // หากมีถุงถูกส่งหรือรับไปแล้ว ห้ามย้อนทั้งใบกลับเข้าคลัง
                // เพื่อรักษา Traceability ของถุงเลือด
                if (allocatedUnits.Any(u => u.Status != "Approved"))
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = "ไม่สามารถยกเลิกคืนคลังได้ เนื่องจากมีถุงเลือดถูกส่งหรือรับไปแล้ว"
                    });
                }

                int restoredCount = 0;

                foreach (var unit in allocatedUnits)
                {
                    var oldStatus = unit.Status;
                    var source = string.IsNullOrWhiteSpace(unit.Source)
                        ? "CENTER"
                        : unit.Source.Trim().ToUpper();
                    var productCode = string.IsNullOrWhiteSpace(unit.ProductCode)
                        ? request.productCode
                        : unit.ProductCode.Trim().ToUpper();
                    var bloodGroup = unit.BloodType.Trim().ToUpper();

                    await _context.Database.ExecuteSqlRawAsync(@"
                        INSERT INTO hospital_blood_stocks
                            (hospital_id, product_type, blood_group, source, quantity, last_updated)
                        VALUES
                            ({0}, {1}, {2}, {3}, 1, CURRENT_TIMESTAMP)
                        ON DUPLICATE KEY UPDATE
                            quantity = quantity + 1,
                            last_updated = CURRENT_TIMESTAMP;",
                        hubHospital.id, productCode, bloodGroup, source);

                    unit.HospitalId = hubHospital.id;
                    unit.Status = "Available";
                    unit.BloodRequestId = null;

                    _context.BloodUnitHistories.Add(new BloodUnitHistory
                    {
                        BloodUnitId = unit.Id,
                        BagNumber = unit.BagNumber,
                        LocationId = hubHospital.id,
                        ActionType = "CancelExpiredReturn",
                        OldStatus = oldStatus,
                        NewStatus = "Available",
                        Remarks =
                            $"ยกเลิกใบจ่าย #{request.Id} หลังเลย Pickup Deadline " +
                            $"และคืนถุงเลือดกลับคลัง HUB เพื่อใช้ต่อ"
                    });

                    restoredCount++;
                }

                var oldRequestStatus = request.Status;
                request.Status = "Cancelled";
                request.CancelReason = string.IsNullOrWhiteSpace(dto.Reason)
                    ? "เลย Pickup Deadline และโรงพยาบาลปลายทางยังไม่มารับเลือด"
                    : dto.Reason;
                request.CancelledDate = DateTime.Now;
                request.OutstandingQuantity = 0;

                _context.BloodRequestLogs.Add(new BloodRequestLog
                {
                    RequestId = request.Id,
                    UserId = actingUserId,
                    HospitalId = request.RequestingHospitalId,
                    Action = "CancelExpiredReturn",
                    OldStatus = oldRequestStatus,
                    NewStatus = "Cancelled",
                    Reason = request.CancelReason,
                    IpAddress = HttpContext.Connection.RemoteIpAddress?.ToString(),
                    CreatedAt = DateTime.Now
                });

                await AddTimelineLogAsync(
                    request.Id,
                    "Cancelled",
                    $"HUB_ADMIN ยกเลิกใบจ่ายหลัง Pickup Deadline และคืนเลือดกลับ HUB จำนวน {restoredCount} Unit",
                    actingUserId);

                var targetUsers = await _context.Users
                    .Where(u => u.HospitalId == request.RequestingHospitalId)
                    .ToListAsync();

                foreach (var user in targetUsers)
                {
                    _context.Notifications.Add(new Notification
                    {
                        UserId = user.Id,
                        ReferenceType = "BloodRequest",
                        ReferenceId = request.Id,
                        Title = "ใบจ่ายเลือดถูกยกเลิกและคืนคลัง",
                        Message =
                            $"ใบคำขอ #{request.Id} เลย Pickup Deadline และยังไม่มีการรับเลือด " +
                            $"ระบบได้คืนเลือด {restoredCount} ถุงกลับคลังโรงพยาบาลศูนย์แล้ว",
                        Type = "Cancelled",
                        IsRead = false,
                        CreatedAt = DateTime.Now
                    });
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                return Ok(new
                {
                    success = true,
                    requestId = request.Id,
                    restoredCount,
                    status = request.Status,
                    message = $"♻️ ยกเลิกใบจ่ายและคืนเลือดเข้าคลัง HUB สำเร็จ {restoredCount} ถุง"
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new
                {
                    success = false,
                    message = "เกิดข้อผิดพลาดในการยกเลิกและคืนเลือดเข้าคลัง",
                    error = ex.Message
                });
            }
        }

        // ============================================================
        // Re-order: ต่อเวลารับเลือดของใบที่เลย Pickup Deadline (ใช้ใบเดิม ไม่สร้างใบใหม่)
        // - กดได้เฉพาะ HUB_ADMIN และเจ้าหน้าที่ของโรงพยาบาลเจ้าของใบคำขอ
        // - เฉพาะใบ Approved ที่เลย Pickup Deadline และถุงทุกถุงยัง Approved (ยังไม่ขนส่ง/รับ)
        // - ต่อเวลาได้ครั้งละ 1–48 ชม. และไม่เกิน 3 ครั้งต่อใบ
        // - บันทึก blood_request_logs (action = "Reorder"), hospital_id = โรงพยาบาลของผู้กด
        //   reason เป็น JSON (ดู BuildReorderLogReason) เพื่อนำไปทำรายงานได้
        // ============================================================
        public const string ReorderLogAction = "Reorder";
        private const int MaxReorderCount = 3;
        private const int MaxReorderExtendHours = 48;
        private const string ReorderLogDateFormat = "yyyy-MM-dd HH:mm:ss";

        [HttpPut("requests/reorder/{id}")]
        public async Task<IActionResult> ReorderExpiredBloodRequest(int id, [FromBody] ReorderRequestDto? dto)
        {
            if (!CurrentUserId.HasValue)
                return Unauthorized(new { success = false, message = "ไม่พบข้อมูลผู้ใช้งานจาก Token" });

            int extendHours = dto?.ExtendHours ?? MaxReorderExtendHours;
            if (extendHours < 1 || extendHours > MaxReorderExtendHours)
            {
                return BadRequest(new
                {
                    success = false,
                    message = $"ต่อเวลารับเลือดได้ครั้งละ 1–{MaxReorderExtendHours} ชั่วโมงเท่านั้น"
                });
            }

            var request = await _context.BloodRequests
                .AsNoTracking()
                .FirstOrDefaultAsync(r => r.Id == id);
            if (request == null)
                return NotFound(new { success = false, message = "ไม่พบใบคำขอเบิกโลหิต" });

            if (!CanAccessHospital(request.RequestingHospitalId))
                return ForbiddenScope();

            // ใบที่ถูกบันทึกเป็น Expired โดยระบบตรวจ Pickup Deadline รุ่นก่อน 1.3.3 ถูกปลดถุงออกไปแล้ว
            // (หน้าจอแสดงเป็น Approved เพราะ API รายการใบคำขอแปลง Expired → Approved)
            if (string.Equals(request.Status?.Trim(), "Expired", StringComparison.OrdinalIgnoreCase))
            {
                return BadRequest(new
                {
                    success = false,
                    message = "ใบนี้เป็นข้อมูลเก่าที่ระบบเดิมปลดถุงออกไปแล้ว ไม่สามารถ Re-order ได้ กรุณาส่งใบคำขอใหม่"
                });
            }

            if (!string.Equals(request.Status?.Trim(), "Approved", StringComparison.OrdinalIgnoreCase))
            {
                return BadRequest(new
                {
                    success = false,
                    message = $"Re-order ได้เฉพาะใบจ่ายสถานะ Approved ที่เลยกำหนดรับเลือดแล้ว (ปัจจุบัน: {request.Status})"
                });
            }

            var now = DateTime.Now;
            if (!request.PickupDeadline.HasValue || request.PickupDeadline.Value > now)
            {
                return BadRequest(new
                {
                    success = false,
                    message = "ใบคำขอนี้ยังไม่เลยกำหนดรับเลือด จึงยังไม่ต้อง Re-order"
                });
            }
            var previousDeadline = request.PickupDeadline.Value;

            var previousReorderReasons = await _context.BloodRequestLogs
                .AsNoTracking()
                .Where(l => l.RequestId == id && l.Action == ReorderLogAction)
                .OrderBy(l => l.CreatedAt)
                .ThenBy(l => l.Id)
                .Select(l => l.Reason)
                .ToListAsync();

            if (previousReorderReasons.Count >= MaxReorderCount)
            {
                return BadRequest(new
                {
                    success = false,
                    message = $"ใบคำขอนี้ Re-order ครบ {MaxReorderCount} ครั้งแล้ว กรุณาติดต่อโรงพยาบาลศูนย์เพื่อคืนสต๊อกและส่งใบคำขอใหม่"
                });
            }

            var newDeadline = now.AddHours(extendHours);

            var units = await _context.BloodUnits
                .AsNoTracking()
                .Where(u => u.BloodRequestId == id)
                .Select(u => new { u.BagNumber, u.Status, u.ExpiryDate })
                .ToListAsync();

            if (!units.Any())
                return BadRequest(new { success = false, message = "ไม่พบถุงเลือดที่ผูกกับใบจ่ายนี้" });

            if (units.Any(u => !string.Equals(u.Status, "Approved", StringComparison.OrdinalIgnoreCase)))
            {
                return BadRequest(new
                {
                    success = false,
                    message = "มีถุงเลือดเริ่มขนส่งหรือรับไปแล้ว ไม่สามารถ Re-order ได้"
                });
            }

            // ถุงต้องยังใช้ได้ถึงกำหนดรับใหม่ (ใช้เกณฑ์วันเดียวกับตอนอนุมัติจ่าย)
            var expiringBags = units
                .Where(u => u.ExpiryDate.Date < newDeadline.Date)
                .Select(u => u.BagNumber)
                .ToList();
            if (expiringBags.Any())
            {
                return BadRequest(new
                {
                    success = false,
                    message = $"ถุงเลือด {string.Join(", ", expiringBags)} จะหมดอายุก่อนกำหนดรับใหม่ " +
                              "ไม่สามารถ Re-order ได้ กรุณาติดต่อโรงพยาบาลศูนย์"
                });
            }

            // ระยะห่างนับจาก deadline ครั้งแรก (ก่อน Re-order ครั้งที่ 1) ซึ่งเก็บไว้ใน log แรก
            var originalDeadline = previousDeadline;
            if (previousReorderReasons.Count > 0 &&
                TryReadReorderOriginalDeadline(previousReorderReasons[0], out var firstDeadline))
            {
                originalDeadline = firstDeadline;
            }

            int reorderNo = previousReorderReasons.Count + 1;
            int actorHospitalId = CurrentHospitalId ?? (IsHubAdmin ? HubStockHospitalId : request.RequestingHospitalId);
            string actorRole = User.FindFirst(System.Security.Claims.ClaimTypes.Role)?.Value
                               ?? (IsHubAdmin ? "HUB_ADMIN" : string.Empty);

            string reasonJson = BuildReorderLogReason(
                reorderNo, originalDeadline, previousDeadline, newDeadline, now,
                extendHours, request.RequestingHospitalId, actorHospitalId, actorRole);

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                // เงื่อนไข PickupDeadline เดิมกันการกดซ้ำพร้อมกัน (ให้ผ่านได้ครั้งเดียว)
                var affected = await _context.BloodRequests
                    .Where(r => r.Id == id &&
                                r.Status == "Approved" &&
                                r.PickupDeadline == previousDeadline)
                    .ExecuteUpdateAsync(s => s.SetProperty(r => r.PickupDeadline, (DateTime?)newDeadline));

                if (affected == 0)
                {
                    await transaction.RollbackAsync();
                    return Conflict(new
                    {
                        success = false,
                        message = "ใบคำขอนี้ถูกเปลี่ยนแปลงไปแล้ว กรุณารีเฟรชหน้าแล้วลองใหม่"
                    });
                }

                _context.BloodRequestLogs.Add(new BloodRequestLog
                {
                    RequestId = id,
                    UserId = CurrentUserId.Value,
                    HospitalId = actorHospitalId,
                    Action = ReorderLogAction,
                    OldStatus = request.Status,
                    NewStatus = request.Status,
                    Reason = reasonJson,
                    IpAddress = HttpContext.Connection.RemoteIpAddress?.ToString(),
                    CreatedAt = now
                });

                string actorText = IsHubAdmin ? "โรงพยาบาลศูนย์" : "โรงพยาบาลปลายทาง";
                await AddTimelineLogAsync(
                    id,
                    request.Status ?? "Approved",
                    $"{actorText} Re-order ครั้งที่ {reorderNo}/{MaxReorderCount}: ต่อเวลารับโลหิต {extendHours} ชม. " +
                    $"(กำหนดรับใหม่ {newDeadline:dd/MM/yyyy HH:mm})",
                    CurrentUserId);

                // แจ้งอีกฝ่าย: รพ.ปลายทางกด → แจ้ง HUB / HUB กด → แจ้ง รพ.ปลายทาง
                int notifyHospitalId = IsHubAdmin ? request.RequestingHospitalId : HubStockHospitalId;
                var targetUserIds = await _context.Users
                    .Where(u => u.HospitalId == notifyHospitalId && u.Id != CurrentUserId.Value)
                    .Select(u => u.Id)
                    .ToListAsync();

                string notifyMessage =
                    $"ใบคำขอ #{id} Re-order ครั้งที่ {reorderNo}/{MaxReorderCount} " +
                    $"ต่อเวลารับโลหิต {extendHours} ชม. (กำหนดรับใหม่ {newDeadline:dd/MM/yyyy HH:mm})";

                foreach (var userId in targetUserIds)
                {
                    _context.Notifications.Add(new Notification
                    {
                        UserId = userId,
                        ReferenceType = "BloodRequest",
                        ReferenceId = id,
                        Title = "Re-order ต่อเวลารับเลือด",
                        Message = notifyMessage,
                        Type = "Reorder",
                        IsRead = false,
                        CreatedAt = now
                    });
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                await FirePushToUsersAsync(targetUserIds, "🔁 Re-order ต่อเวลารับเลือด", notifyMessage, "./");

                return Ok(new
                {
                    success = true,
                    requestId = id,
                    reorderNo,
                    maxReorder = MaxReorderCount,
                    remainingReorders = MaxReorderCount - reorderNo,
                    extendHours,
                    pickupDeadline = newDeadline,
                    message = $"🔁 Re-order ครั้งที่ {reorderNo}/{MaxReorderCount} สำเร็จ ต่อเวลารับโลหิต {extendHours} ชม."
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new
                {
                    success = false,
                    message = "เกิดข้อผิดพลาดในการ Re-order ใบคำขอ",
                    error = ex.Message
                });
            }
        }

        // รูปแบบ reason ของ log Re-order (JSON object, schemaVersion = 1, เวลาเป็นเวลาเครื่องเซิร์ฟเวอร์
        // รูปแบบ yyyy-MM-dd HH:mm:ss ปี ค.ศ.) — อ่านใน MySQL ได้ด้วย JSON_EXTRACT(reason, '$.gapFromOriginalMinutes')
        //   reorderNo               ครั้งที่ Re-order (1–3)
        //   originalDeadline        กำหนดรับครั้งแรกก่อน Re-order ใด ๆ
        //   previousDeadline        กำหนดรับที่เพิ่งหมดก่อนกดครั้งนี้
        //   newDeadline             กำหนดรับใหม่หลังกด
        //   reorderedAt             เวลาที่กด
        //   extendHours             จำนวนชั่วโมงที่ต่อ
        //   gapFromOriginalMinutes  reorderedAt - originalDeadline (นาที)
        //   gapFromPreviousMinutes  reorderedAt - previousDeadline (นาที)
        //   requestingHospitalId    โรงพยาบาลเจ้าของใบคำขอ
        //   actorHospitalId         โรงพยาบาลของผู้กด (ตรงกับคอลัมน์ hospital_id)
        //   actorRole               role ของผู้กด
        private static string BuildReorderLogReason(
            int reorderNo,
            DateTime originalDeadline,
            DateTime previousDeadline,
            DateTime newDeadline,
            DateTime reorderedAt,
            int extendHours,
            int requestingHospitalId,
            int actorHospitalId,
            string actorRole)
        {
            var inv = System.Globalization.CultureInfo.InvariantCulture;
            return JsonSerializer.Serialize(new
            {
                schemaVersion = 1,
                reorderNo,
                originalDeadline = originalDeadline.ToString(ReorderLogDateFormat, inv),
                previousDeadline = previousDeadline.ToString(ReorderLogDateFormat, inv),
                newDeadline = newDeadline.ToString(ReorderLogDateFormat, inv),
                reorderedAt = reorderedAt.ToString(ReorderLogDateFormat, inv),
                extendHours,
                gapFromOriginalMinutes = (int)Math.Floor((reorderedAt - originalDeadline).TotalMinutes),
                gapFromPreviousMinutes = (int)Math.Floor((reorderedAt - previousDeadline).TotalMinutes),
                requestingHospitalId,
                actorHospitalId,
                actorRole
            });
        }

        private static bool TryReadReorderOriginalDeadline(string? reason, out DateTime value)
        {
            value = default;
            if (string.IsNullOrWhiteSpace(reason)) return false;
            try
            {
                using var doc = JsonDocument.Parse(reason);
                if (doc.RootElement.ValueKind == JsonValueKind.Object &&
                    doc.RootElement.TryGetProperty("originalDeadline", out var prop) &&
                    prop.ValueKind == JsonValueKind.String)
                {
                    return DateTime.TryParseExact(
                        prop.GetString(),
                        ReorderLogDateFormat,
                        System.Globalization.CultureInfo.InvariantCulture,
                        System.Globalization.DateTimeStyles.None,
                        out value);
                }
            }
            catch (JsonException)
            {
            }
            return false;
        }

        // ============================================================
        // แก้ไขถุงเลือดหลังอนุมัติจ่าย (HUB_ADMIN) — ทุกการแก้ไขต้องมีเหตุผลและบันทึก log
        // - เปลี่ยนถุง / เอาถุงออก: เฉพาะถุงสถานะ Approved (ยังไม่กดส่งขนส่ง)
        // - ยกเลิกการส่งขนส่ง: ถุง InTransit ที่ รพ.ปลายทางยังไม่กดรับ กลับเป็น Approved
        // log: bloodunithistories (รายถุง + UserId), blood_request_logs (reason เป็น JSON),
        //      request_status_logs (Timeline) และแจ้งเตือน รพ.ปลายทาง
        // ถุงที่เปลี่ยนเข้าบันทึก ActionType = "ApproveAllocation" เพื่อให้รายงานที่นับการจัดสรรถุงยังถูกต้อง
        // ============================================================
        private const int MaxCorrectionReasonLength = 500;

        private static readonly JsonSerializerOptions CorrectionLogJsonOptions = new()
        {
            Encoder = System.Text.Encodings.Web.JavaScriptEncoder.Create(System.Text.Unicode.UnicodeRanges.All)
        };

        private static string? NormalizeCorrectionReason(string? reason)
        {
            var value = reason?.Trim();
            if (string.IsNullOrEmpty(value)) return null;
            return value.Length > MaxCorrectionReasonLength ? value[..MaxCorrectionReasonLength] : value;
        }

        // คืนยอด 1 ถุงเข้าคลัง HUB ตามแหล่งที่มา (คู่กับ DeductHubStockAsync ตอนอนุมัติจ่าย)
        private async Task RestoreHubStockAsync(string? productCode, string? bloodGroup, string? source)
        {
            await _context.Database.ExecuteSqlRawAsync(@"
                INSERT INTO hospital_blood_stocks
                    (hospital_id, product_type, blood_group, source, quantity, last_updated)
                VALUES
                    ({0}, {1}, {2}, {3}, 1, CURRENT_TIMESTAMP)
                ON DUPLICATE KEY UPDATE
                    quantity = quantity + 1,
                    last_updated = CURRENT_TIMESTAMP;",
                HubStockHospitalId,
                productCode ?? string.Empty,
                bloodGroup ?? string.Empty,
                NormalizeStockSource(source));
        }

        private void AddRequestCorrectionLog(BloodRequest request, string action, string? oldStatus, object details)
        {
            _context.BloodRequestLogs.Add(new BloodRequestLog
            {
                RequestId = request.Id,
                UserId = CurrentUserId ?? 0,
                HospitalId = CurrentHospitalId ?? HubStockHospitalId,
                Action = action,
                OldStatus = oldStatus,
                NewStatus = request.Status,
                Reason = JsonSerializer.Serialize(details, CorrectionLogJsonOptions),
                IpAddress = HttpContext.Connection.RemoteIpAddress?.ToString(),
                CreatedAt = DateTime.Now
            });
        }

        private async Task<List<int>> AddRequestingHospitalNotificationsAsync(
            BloodRequest request, string title, string message, string type)
        {
            var userIds = await _context.Users
                .Where(u => u.HospitalId == request.RequestingHospitalId)
                .Select(u => u.Id)
                .ToListAsync();

            foreach (var userId in userIds)
            {
                _context.Notifications.Add(new Notification
                {
                    UserId = userId,
                    ReferenceType = "BloodRequest",
                    ReferenceId = request.Id,
                    Title = title,
                    Message = message,
                    Type = type,
                    IsRead = false,
                    CreatedAt = DateTime.Now
                });
            }
            return userIds;
        }

        // รายการถุงของใบคำขอพร้อมสถานะรายถุง (อ่านอย่างเดียว) — ใช้ในหน้าต่างแก้ไขถุง
        [HttpGet("requests/{id:int}/bags")]
        public async Task<IActionResult> GetRequestBags(int id)
        {
            var request = await _context.BloodRequests
                .AsNoTracking()
                .Where(r => r.Id == id)
                .Select(r => new
                {
                    r.Id,
                    r.RequestingHospitalId,
                    r.Status,
                    r.Amount,
                    r.ApprovedQuantity,
                    r.OutstandingQuantity,
                    r.productCode,
                    r.BloodType,
                    r.PickupDeadline
                })
                .FirstOrDefaultAsync();
            if (request == null)
                return NotFound(new { success = false, message = "ไม่พบใบคำขอเบิกโลหิต" });

            if (!CanAccessHospital(request.RequestingHospitalId))
                return ForbiddenScope();

            var bags = await _context.BloodUnits
                .AsNoTracking()
                .Where(u => u.BloodRequestId == id)
                .OrderBy(u => u.BagNumber)
                .Select(u => new
                {
                    u.Id,
                    u.BagNumber,
                    u.Status,
                    u.ProductCode,
                    u.BloodType,
                    u.Source,
                    u.ExpiryDate
                })
                .ToListAsync();

            return Ok(new
            {
                success = true,
                request = new
                {
                    id = request.Id,
                    requestingHospitalId = request.RequestingHospitalId,
                    status = request.Status,
                    amount = request.Amount,
                    approvedQuantity = request.ApprovedQuantity,
                    outstandingQuantity = request.OutstandingQuantity,
                    productCode = request.productCode,
                    bloodType = request.BloodType,
                    pickupDeadline = request.PickupDeadline
                },
                bags
            });
        }

        [HttpPut("requests/{id:int}/bags/replace")]
        [Authorize(Roles = "HUB_ADMIN")]
        public async Task<IActionResult> ReplaceApprovedBag(int id, [FromBody] ReplaceBagDto? dto)
        {
            var reason = NormalizeCorrectionReason(dto?.Reason);
            if (reason == null)
                return BadRequest(new { success = false, message = "กรุณาระบุเหตุผลการแก้ไข" });

            var oldBag = dto?.OldBagNumber?.Trim().ToUpper();
            var newBag = dto?.NewBagNumber?.Trim().ToUpper();
            if (string.IsNullOrEmpty(oldBag) || string.IsNullOrEmpty(newBag))
                return BadRequest(new { success = false, message = "กรุณาระบุหมายเลขถุงเดิมและถุงใหม่" });
            if (oldBag == newBag)
                return BadRequest(new { success = false, message = "หมายเลขถุงใหม่ต้องไม่ซ้ำกับถุงเดิม" });

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var request = await _context.BloodRequests.FirstOrDefaultAsync(r => r.Id == id);
                if (request == null)
                    return NotFound(new { success = false, message = "ไม่พบใบคำขอเบิกโลหิต" });

                var oldUnit = await _context.BloodUnits
                    .AsNoTracking()
                    .FirstOrDefaultAsync(u => u.BloodRequestId == id && u.BagNumber == oldBag);
                if (oldUnit == null)
                    return BadRequest(new { success = false, message = $"ไม่พบถุง {oldBag} ในใบคำขอ #{id}" });
                if (!string.Equals(oldUnit.Status, "Approved", StringComparison.OrdinalIgnoreCase))
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = $"ถุง {oldBag} อยู่สถานะ {oldUnit.Status} แล้ว แก้ไขได้เฉพาะถุงที่ยังไม่ส่งขนส่ง " +
                                  "(ถ้ากดส่งขนส่งไปแล้ว ให้ยกเลิกการส่งขนส่งก่อน)"
                    });
                }

                var requestBloodType = (request.BloodType ?? string.Empty).Trim();
                var requestProduct = (request.productCode ?? string.Empty).Trim();

                var existingNewUnit = await _context.BloodUnits
                    .AsNoTracking()
                    .FirstOrDefaultAsync(u => u.BagNumber == newBag);
                if (existingNewUnit != null)
                {
                    if (existingNewUnit.BloodRequestId.HasValue)
                        return BadRequest(new { success = false, message = $"ถุง {newBag} ถูกผูกกับใบคำขอ #{existingNewUnit.BloodRequestId.Value} อยู่แล้ว" });
                    if (!string.Equals(existingNewUnit.Status, "Available", StringComparison.OrdinalIgnoreCase))
                        return BadRequest(new { success = false, message = $"ถุง {newBag} ไม่อยู่ในสถานะ Available (สถานะปัจจุบัน: {existingNewUnit.Status})" });
                    if (existingNewUnit.HospitalId != HubStockHospitalId)
                        return BadRequest(new { success = false, message = $"ถุง {newBag} ไม่ได้อยู่ในคลังโรงพยาบาลศูนย์" });
                    if (existingNewUnit.ExpiryDate.Date < DateTime.Today)
                        return BadRequest(new { success = false, message = $"ถุง {newBag} หมดอายุแล้ว ไม่สามารถนำมาจ่ายได้" });
                    if (!string.Equals(existingNewUnit.BloodType?.Trim(), requestBloodType, StringComparison.OrdinalIgnoreCase))
                        return BadRequest(new { success = false, message = $"ถุง {newBag} หมู่เลือด {existingNewUnit.BloodType} ไม่ตรงกับใบคำขอ ({request.BloodType})" });
                    if (!string.IsNullOrWhiteSpace(existingNewUnit.ProductCode) &&
                        !string.Equals(existingNewUnit.ProductCode.Trim(), requestProduct, StringComparison.OrdinalIgnoreCase))
                        return BadRequest(new { success = false, message = $"ถุง {newBag} เป็นผลิตภัณฑ์ {existingNewUnit.ProductCode} ไม่ตรงกับใบคำขอ ({request.productCode})" });
                }

                // ถุงเดิม: ปลดออกจากใบ คืนเข้าคลัง HUB (เงื่อนไขสถานะกันการกดส่งขนส่งพร้อมกัน)
                var releasedOld = await _context.BloodUnits
                    .Where(u => u.Id == oldUnit.Id && u.BloodRequestId == id && u.Status == "Approved")
                    .ExecuteUpdateAsync(s => s
                        .SetProperty(u => u.Status, "Available")
                        .SetProperty(u => u.HospitalId, HubStockHospitalId)
                        .SetProperty(u => u.BloodRequestId, (int?)null));
                if (releasedOld == 0)
                {
                    await transaction.RollbackAsync();
                    return Conflict(new { success = false, message = $"สถานะถุง {oldBag} เปลี่ยนไประหว่างแก้ไข กรุณาโหลดข้อมูลใหม่" });
                }
                // ตอนอนุมัติตัดยอดด้วยผลิตภัณฑ์/หมู่เลือดของใบคำขอ + แหล่งที่มาของถุง จึงคืนด้วยค่าชุดเดียวกัน
                await RestoreHubStockAsync(request.productCode, request.BloodType, oldUnit.Source);

                // ถุงใหม่: ผูกเข้าใบ แล้วตัดยอดคลัง HUB ตามแหล่งที่มา
                int newUnitId;
                string newUnitSource;
                if (existingNewUnit != null)
                {
                    var attachedNew = await _context.BloodUnits
                        .Where(u => u.Id == existingNewUnit.Id && u.BloodRequestId == null && u.Status == "Available")
                        .ExecuteUpdateAsync(s => s
                            .SetProperty(u => u.Status, "Approved")
                            .SetProperty(u => u.BloodRequestId, (int?)request.Id)
                            .SetProperty(u => u.HospitalId, request.RequestingHospitalId));
                    if (attachedNew == 0)
                    {
                        await transaction.RollbackAsync();
                        return Conflict(new { success = false, message = $"ถุง {newBag} ถูกใช้งานระหว่างแก้ไข กรุณาเลือกถุงอื่น" });
                    }
                    newUnitId = existingNewUnit.Id;
                    newUnitSource = existingNewUnit.Source;
                }
                else
                {
                    var createdUnit = new BloodUnit
                    {
                        BagNumber = newBag,
                        BloodType = request.BloodType,
                        ProductCode = request.productCode,
                        Status = "Approved",
                        HospitalId = request.RequestingHospitalId,
                        BloodRequestId = request.Id,
                        ExpiryDate = DateTime.Now.AddDays(35),
                        Source = await ResolveHubStockSourceForNewUnitAsync(request.productCode, request.BloodType)
                    };
                    _context.BloodUnits.Add(createdUnit);
                    await _context.SaveChangesAsync();
                    newUnitId = createdUnit.Id;
                    newUnitSource = createdUnit.Source;
                }
                await DeductHubStockAsync(request.productCode, request.BloodType, newUnitSource);

                _context.BloodUnitHistories.Add(new BloodUnitHistory
                {
                    BloodUnitId = oldUnit.Id,
                    BagNumber = oldBag,
                    LocationId = HubStockHospitalId,
                    UserId = CurrentUserId,
                    ActionType = "BagReplaceOut",
                    OldStatus = "Approved",
                    NewStatus = "Available",
                    Remarks = $"แก้ไขถุงที่ยิงผิด: นำถุงนี้ออกจากใบเบิก #{id} และคืนเข้าคลัง HUB (ถุงที่ใช้แทน: {newBag}) เหตุผล: {reason}"
                });
                _context.BloodUnitHistories.Add(new BloodUnitHistory
                {
                    BloodUnitId = newUnitId,
                    BagNumber = newBag,
                    LocationId = request.RequestingHospitalId,
                    UserId = CurrentUserId,
                    ActionType = "ApproveAllocation",
                    OldStatus = "Available",
                    NewStatus = "Approved",
                    Remarks = $"แก้ไขถุงที่ยิงผิด: ใช้แทนถุง {oldBag} ในใบเบิก #{id} เหตุผล: {reason}"
                });

                AddRequestCorrectionLog(request, "BagReplace", request.Status, new
                {
                    schemaVersion = 1,
                    oldBagNumber = oldBag,
                    newBagNumber = newBag,
                    reason
                });
                await AddTimelineLogAsync(
                    id,
                    request.Status ?? "Approved",
                    $"HUB แก้ไขถุงที่ยิงผิด: เปลี่ยนถุง {oldBag} เป็น {newBag} (เหตุผล: {reason})",
                    CurrentUserId);

                string notifyMessage = $"ใบคำขอ #{id} เปลี่ยนถุงเลือด {oldBag} เป็น {newBag} หากพิมพ์ใบเบิกไว้แล้วกรุณาพิมพ์ใหม่";
                var targetUserIds = await AddRequestingHospitalNotificationsAsync(
                    request, "แก้ไขหมายเลขถุงเลือด", notifyMessage, "BagCorrection");

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                await FirePushToUsersAsync(targetUserIds, "🩸 แก้ไขหมายเลขถุงเลือด", notifyMessage, "./");

                return Ok(new
                {
                    success = true,
                    requestId = id,
                    oldBagNumber = oldBag,
                    newBagNumber = newBag,
                    message = $"✅ เปลี่ยนถุง {oldBag} เป็น {newBag} เรียบร้อยแล้ว"
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการเปลี่ยนถุงเลือด", error = ex.Message });
            }
        }

        [HttpPut("requests/{id:int}/bags/remove")]
        [Authorize(Roles = "HUB_ADMIN")]
        public async Task<IActionResult> RemoveApprovedBag(int id, [FromBody] RemoveBagDto? dto)
        {
            var reason = NormalizeCorrectionReason(dto?.Reason);
            if (reason == null)
                return BadRequest(new { success = false, message = "กรุณาระบุเหตุผลการแก้ไข" });

            var bag = dto?.BagNumber?.Trim().ToUpper();
            if (string.IsNullOrEmpty(bag))
                return BadRequest(new { success = false, message = "กรุณาระบุหมายเลขถุง" });

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var request = await _context.BloodRequests.FirstOrDefaultAsync(r => r.Id == id);
                if (request == null)
                    return NotFound(new { success = false, message = "ไม่พบใบคำขอเบิกโลหิต" });

                var unit = await _context.BloodUnits
                    .AsNoTracking()
                    .FirstOrDefaultAsync(u => u.BloodRequestId == id && u.BagNumber == bag);
                if (unit == null)
                    return BadRequest(new { success = false, message = $"ไม่พบถุง {bag} ในใบคำขอ #{id}" });
                if (!string.Equals(unit.Status, "Approved", StringComparison.OrdinalIgnoreCase))
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = $"ถุง {bag} อยู่สถานะ {unit.Status} แล้ว เอาออกได้เฉพาะถุงที่ยังไม่ส่งขนส่ง " +
                                  "(ถ้ากดส่งขนส่งไปแล้ว ให้ยกเลิกการส่งขนส่งก่อน)"
                    });
                }

                int approvedBefore = request.ApprovedQuantity ?? 0;
                if (approvedBefore <= 1)
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = "ใบคำขอนี้มีถุงที่อนุมัติเพียงถุงเดียว ไม่สามารถเอาออกได้ หากจ่ายผิดทั้งใบกรุณาใช้การเปลี่ยนถุงหรือยกเลิกใบคำขอแทน"
                    });
                }

                var released = await _context.BloodUnits
                    .Where(u => u.Id == unit.Id && u.BloodRequestId == id && u.Status == "Approved")
                    .ExecuteUpdateAsync(s => s
                        .SetProperty(u => u.Status, "Available")
                        .SetProperty(u => u.HospitalId, HubStockHospitalId)
                        .SetProperty(u => u.BloodRequestId, (int?)null));
                if (released == 0)
                {
                    await transaction.RollbackAsync();
                    return Conflict(new { success = false, message = $"สถานะถุง {bag} เปลี่ยนไประหว่างแก้ไข กรุณาโหลดข้อมูลใหม่" });
                }
                await RestoreHubStockAsync(request.productCode, request.BloodType, unit.Source);

                var oldStatus = request.Status;
                request.ApprovedQuantity = approvedBefore - 1;
                request.OutstandingQuantity = Math.Max(0, request.Amount - request.ApprovedQuantity.Value);
                if (request.OutstandingQuantity > 0)
                    request.Status = "Outstanding";

                _context.BloodUnitHistories.Add(new BloodUnitHistory
                {
                    BloodUnitId = unit.Id,
                    BagNumber = bag,
                    LocationId = HubStockHospitalId,
                    UserId = CurrentUserId,
                    ActionType = "BagRemove",
                    OldStatus = "Approved",
                    NewStatus = "Available",
                    Remarks = $"แก้ไขถุงที่ยิงผิด: เอาถุงนี้ออกจากใบเบิก #{id} และคืนเข้าคลัง HUB เหตุผล: {reason}"
                });

                AddRequestCorrectionLog(request, "BagRemove", oldStatus, new
                {
                    schemaVersion = 1,
                    bagNumber = bag,
                    approvedBefore,
                    approvedAfter = request.ApprovedQuantity,
                    outstandingAfter = request.OutstandingQuantity,
                    reason
                });
                await AddTimelineLogAsync(
                    id,
                    request.Status ?? "Outstanding",
                    $"HUB เอาถุง {bag} ออกจากใบคำขอ อนุมัติเหลือ {request.ApprovedQuantity}/{request.Amount} Unit " +
                    $"ค้างจ่าย {request.OutstandingQuantity} Unit (เหตุผล: {reason})",
                    CurrentUserId);

                string notifyMessage =
                    $"ใบคำขอ #{id} เอาถุง {bag} ออก อนุมัติเหลือ {request.ApprovedQuantity}/{request.Amount} ถุง " +
                    "หากพิมพ์ใบเบิกไว้แล้วกรุณาพิมพ์ใหม่";
                var targetUserIds = await AddRequestingHospitalNotificationsAsync(
                    request, "แก้ไขรายการถุงเลือด", notifyMessage, "BagCorrection");

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                await FirePushToUsersAsync(targetUserIds, "🩸 แก้ไขรายการถุงเลือด", notifyMessage, "./");

                return Ok(new
                {
                    success = true,
                    requestId = id,
                    bagNumber = bag,
                    approvedQuantity = request.ApprovedQuantity,
                    outstandingQuantity = request.OutstandingQuantity,
                    status = request.Status,
                    message = $"✅ เอาถุง {bag} ออกและคืนเข้าคลัง HUB แล้ว (ค้างจ่าย {request.OutstandingQuantity} ถุง)"
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการเอาถุงเลือดออก", error = ex.Message });
            }
        }

        [HttpPut("requests/{id:int}/shipping/undo")]
        [Authorize(Roles = "HUB_ADMIN")]
        public async Task<IActionResult> UndoShippingRequest(int id, [FromBody] BagCorrectionReasonDto? dto)
        {
            var reason = NormalizeCorrectionReason(dto?.Reason);
            if (reason == null)
                return BadRequest(new { success = false, message = "กรุณาระบุเหตุผลการยกเลิกการส่งขนส่ง" });

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var request = await _context.BloodRequests.FirstOrDefaultAsync(r => r.Id == id);
                if (request == null)
                    return NotFound(new { success = false, message = "ไม่พบใบคำขอเบิกโลหิต" });

                var inTransitUnits = await _context.BloodUnits
                    .AsNoTracking()
                    .Where(u => u.BloodRequestId == id && u.Status == "InTransit")
                    .Select(u => new { u.Id, u.BagNumber })
                    .ToListAsync();
                if (inTransitUnits.Count == 0)
                {
                    return BadRequest(new
                    {
                        success = false,
                        message = "ไม่มีถุงที่อยู่ระหว่างขนส่งในใบคำขอนี้ (โรงพยาบาลปลายทางอาจกดรับไปแล้ว)"
                    });
                }

                var unitIds = inTransitUnits.Select(u => u.Id).ToList();
                var reverted = await _context.BloodUnits
                    .Where(u => unitIds.Contains(u.Id) && u.BloodRequestId == id && u.Status == "InTransit")
                    .ExecuteUpdateAsync(s => s.SetProperty(u => u.Status, "Approved"));
                if (reverted != unitIds.Count)
                {
                    await transaction.RollbackAsync();
                    return Conflict(new
                    {
                        success = false,
                        message = "มีถุงถูกกดรับระหว่างยกเลิกการส่งขนส่ง กรุณาโหลดข้อมูลใหม่"
                    });
                }

                var oldStatus = request.Status;
                request.Status = (request.OutstandingQuantity ?? 0) > 0 ? "Outstanding" : "Approved";

                foreach (var unit in inTransitUnits)
                {
                    _context.BloodUnitHistories.Add(new BloodUnitHistory
                    {
                        BloodUnitId = unit.Id,
                        BagNumber = unit.BagNumber,
                        LocationId = request.RequestingHospitalId,
                        UserId = CurrentUserId,
                        ActionType = "ShippingUndo",
                        OldStatus = "InTransit",
                        NewStatus = "Approved",
                        Remarks = $"ยกเลิกการส่งขนส่งใบเบิก #{id} (ถุงยังไม่ได้รับเข้าปลายทาง) เหตุผล: {reason}"
                    });
                }

                var bagNumbers = inTransitUnits.Select(u => u.BagNumber).ToList();
                AddRequestCorrectionLog(request, "ShippingUndo", oldStatus, new
                {
                    schemaVersion = 1,
                    bagNumbers,
                    reason
                });
                await AddTimelineLogAsync(
                    id,
                    request.Status,
                    $"HUB ยกเลิกการส่งขนส่ง ถุง {string.Join(", ", bagNumbers)} กลับเป็นสถานะรอส่ง (เหตุผล: {reason})",
                    CurrentUserId);

                string notifyMessage = $"ใบคำขอ #{id} ยกเลิกการส่งขนส่งถุง {string.Join(", ", bagNumbers)} โรงพยาบาลศูนย์จะแจ้งการส่งใหม่อีกครั้ง";
                var targetUserIds = await AddRequestingHospitalNotificationsAsync(
                    request, "ยกเลิกการส่งขนส่ง", notifyMessage, "ShippingUndo");

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                await FirePushToUsersAsync(targetUserIds, "🚚 ยกเลิกการส่งขนส่ง", notifyMessage, "./");

                return Ok(new
                {
                    success = true,
                    requestId = id,
                    revertedCount = bagNumbers.Count,
                    status = request.Status,
                    message = $"↩️ ยกเลิกการส่งขนส่ง {bagNumbers.Count} ถุงเรียบร้อยแล้ว"
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการยกเลิกการส่งขนส่ง", error = ex.Message });
            }
        }

        // ============================================================
        // แก้ไขข้อมูลใบคำขอ — บังคับเหตุผลและบันทึกค่าเดิม/ค่าใหม่ทุก field
        // สิทธิ์ตามสถานะ:
        //   Submitted / Pending / Acknowledged : รพ.เจ้าของใบ หรือ HUB แก้ได้ทุก field
        //   Approved / Outstanding / Shipping / Received / Expired (ผูกถุงแล้ว) : HUB เท่านั้น
        //       แก้ได้เฉพาะ field ที่ไม่กระทบถุง (ชื่อผู้ป่วย การวินิจฉัย ประวัติแพ้ ญาติบริจาค)
        //   สถานะอื่น (Completed / Cancelled / Rejected) : แก้ไม่ได้
        // log: blood_request_logs (action = "Edit", reason เป็น JSON รายการ field ที่แก้)
        //      + Timeline (บอกเฉพาะชื่อ field ไม่แสดงค่าข้อมูลผู้ป่วย) + แจ้งเตือนอีกฝ่าย
        // ============================================================
        private static readonly string[] RequestEditFullFields =
            { "patientName", "diagnosis", "hbLevel", "hctLevel", "allergyHistory", "requestReason",
              "urgency", "bloodType", "productCode", "amount", "donors" };
        private static readonly string[] RequestEditAllocatedFields =
            { "patientName", "diagnosis", "allergyHistory", "donors" };
        private static readonly string[] RequestEditPatientOnlyFields =
            { "patientName", "diagnosis", "hbLevel", "hctLevel", "allergyHistory", "donors" };
        private static readonly string[] RequestEditBloodTypes = { "O", "A", "B", "AB", "UNKNOWN" };
        private static readonly string[] RequestEditUrgencies = { "Normal", "Emergency" };

        private static readonly Dictionary<string, string> RequestEditFieldLabels = new()
        {
            ["patientName"] = "ชื่อ-สกุลผู้ป่วย",
            ["diagnosis"] = "การวินิจฉัย",
            ["hbLevel"] = "Hb",
            ["hctLevel"] = "Hct",
            ["allergyHistory"] = "ประวัติแพ้",
            ["requestReason"] = "เหตุผลการขอสำรองคลัง",
            ["urgency"] = "ความเร่งด่วน",
            ["bloodType"] = "หมู่เลือด",
            ["productCode"] = "ผลิตภัณฑ์",
            ["amount"] = "จำนวน",
            ["donors"] = "ญาติบริจาคทดแทน"
        };

        private (string Scope, string[] Fields, string? Message) GetRequestEditPolicy(BloodRequest request)
        {
            var status = (request.Status ?? string.Empty).Trim().ToUpperInvariant();
            bool isOwner = CurrentHospitalId.HasValue && CurrentHospitalId.Value == request.RequestingHospitalId;
            bool isPatient = !string.Equals(request.RequestType, "Stock", StringComparison.OrdinalIgnoreCase);

            string[] ApplyType(string[] fields) => isPatient
                ? fields.Where(f => f != "requestReason").ToArray()
                : fields.Where(f => !RequestEditPatientOnlyFields.Contains(f)).ToArray();

            if (status is "SUBMITTED" or "PENDING" or "ACKNOWLEDGED")
            {
                return IsHubAdmin || isOwner
                    ? ("full", ApplyType(RequestEditFullFields), null)
                    : ("none", Array.Empty<string>(), "แก้ไขได้เฉพาะโรงพยาบาลเจ้าของใบคำขอหรือโรงพยาบาลศูนย์");
            }

            if (status is "APPROVED" or "OUTSTANDING" or "SHIPPING" or "RECEIVED" or "EXPIRED")
            {
                if (!IsHubAdmin)
                    return ("none", Array.Empty<string>(), "ใบคำขอที่อนุมัติจ่ายแล้วแก้ไขได้เฉพาะโรงพยาบาลศูนย์ (HUB) กรุณาติดต่อโรงพยาบาลศูนย์");
                var fields = ApplyType(RequestEditAllocatedFields);
                return fields.Length == 0
                    ? ("none", fields, "ใบขอสำรองคลังที่อนุมัติจ่ายแล้วไม่มีข้อมูลที่แก้ไขได้ หากต้องเปลี่ยนหมู่เลือด ผลิตภัณฑ์ หรือจำนวน กรุณายกเลิกแล้วส่งใบใหม่")
                    : ("limited", fields, "ใบคำขอนี้ผูกถุงเลือดแล้ว แก้ได้เฉพาะข้อมูลที่ไม่กระทบถุง หากต้องเปลี่ยนหมู่เลือด ผลิตภัณฑ์ หรือจำนวน กรุณายกเลิกแล้วส่งใบใหม่");
            }

            return ("none", Array.Empty<string>(), $"ใบคำขอสถานะ {request.Status} แก้ไขไม่ได้");
        }

        private static string? TrimToNull(string? value)
        {
            var trimmed = value?.Trim();
            return string.IsNullOrEmpty(trimmed) ? null : trimmed;
        }

        [HttpGet("requests/{id:int}/edit-data")]
        public async Task<IActionResult> GetRequestEditData(int id)
        {
            var request = await _context.BloodRequests.AsNoTracking().FirstOrDefaultAsync(r => r.Id == id);
            if (request == null)
                return NotFound(new { success = false, message = "ไม่พบใบคำขอเบิกโลหิต" });
            if (!CanAccessHospital(request.RequestingHospitalId))
                return ForbiddenScope();

            var donors = await _context.BloodRequestDonors
                .AsNoTracking()
                .Where(d => d.BloodRequestId == id)
                .OrderBy(d => d.Id)
                .Select(d => new
                {
                    id = d.Id,
                    relativeName = d.RelativeName,
                    relationship = d.Relationship,
                    telephone = d.Telephone,
                    donationDate = d.DonationDate,
                    donationBagNumber = d.DonationBagNumber,
                    donationHospitalId = d.DonationHospitalId,
                    remark = d.Remark,
                    status = d.Status
                })
                .ToListAsync();

            var policy = GetRequestEditPolicy(request);
            return Ok(new
            {
                success = true,
                request = new
                {
                    id = request.Id,
                    requestingHospitalId = request.RequestingHospitalId,
                    requestType = request.RequestType,
                    status = request.Status,
                    patientName = request.PatientName,
                    diagnosis = request.Diagnosis,
                    hbLevel = request.HbLevel,
                    hctLevel = request.HctLevel,
                    allergyHistory = request.AllergyHistory,
                    requestReason = request.RequestReason,
                    urgency = request.Urgency,
                    bloodType = request.BloodType,
                    productCode = request.productCode,
                    amount = request.Amount,
                    approvedQuantity = request.ApprovedQuantity
                },
                donors,
                editPolicy = new
                {
                    canEdit = policy.Scope != "none",
                    scope = policy.Scope,
                    editableFields = policy.Fields,
                    message = policy.Message
                }
            });
        }

        [HttpPut("requests/{id:int}/edit")]
        public async Task<IActionResult> EditBloodRequest(int id, [FromBody] RequestEditDto? dto)
        {
            if (dto == null)
                return BadRequest(new { success = false, message = "ข้อมูลไม่ถูกต้อง" });
            if (!CurrentUserId.HasValue)
                return Unauthorized(new { success = false, message = "ไม่พบข้อมูลผู้ใช้งานจาก Token" });

            var reason = NormalizeCorrectionReason(dto.Reason);
            if (reason == null)
                return BadRequest(new { success = false, message = "กรุณาระบุเหตุผลการแก้ไข" });

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                // ล็อกแถวใบคำขอระหว่างแก้ไข กันการอนุมัติ/แก้ไขพร้อมกัน
                var request = (await _context.BloodRequests
                    .FromSqlRaw("SELECT * FROM bloodrequests WHERE id = {0} FOR UPDATE", id)
                    .ToListAsync()).FirstOrDefault();
                if (request == null)
                    return NotFound(new { success = false, message = "ไม่พบใบคำขอเบิกโลหิต" });
                if (!CanAccessHospital(request.RequestingHospitalId))
                    return ForbiddenScope();

                if (!string.IsNullOrWhiteSpace(dto.ExpectedStatus) &&
                    !string.Equals(dto.ExpectedStatus.Trim(), request.Status?.Trim(), StringComparison.OrdinalIgnoreCase))
                {
                    return Conflict(new
                    {
                        success = false,
                        message = $"สถานะใบคำขอเปลี่ยนเป็น {request.Status} ระหว่างแก้ไข กรุณาปิดแล้วเปิดหน้าต่างแก้ไขใหม่"
                    });
                }

                var policy = GetRequestEditPolicy(request);
                if (policy.Scope == "none")
                    return StatusCode(StatusCodes.Status403Forbidden, new { success = false, message = policy.Message });
                var allowed = new HashSet<string>(policy.Fields);
                bool isPatient = !string.Equals(request.RequestType, "Stock", StringComparison.OrdinalIgnoreCase);

                // ---------- ค่าใหม่ (normalize ให้เทียบกับค่าเดิมได้) ----------
                var newValues = new Dictionary<string, object?>
                {
                    ["patientName"] = TrimToNull(dto.PatientName),
                    ["diagnosis"] = TrimToNull(dto.Diagnosis),
                    ["hbLevel"] = dto.HbLevel,
                    ["hctLevel"] = dto.HctLevel,
                    ["allergyHistory"] = TrimToNull(dto.AllergyHistory),
                    ["requestReason"] = TrimToNull(dto.RequestReason),
                    ["urgency"] = TrimToNull(dto.Urgency) ?? "Normal",
                    ["bloodType"] = TrimToNull(dto.BloodType)?.ToUpperInvariant() == "UNKNOWN" ? "Unknown" : TrimToNull(dto.BloodType)?.ToUpperInvariant(),
                    ["productCode"] = TrimToNull(dto.ProductCode)?.ToUpperInvariant(),
                    ["amount"] = dto.Amount
                };
                var oldValues = new Dictionary<string, object?>
                {
                    ["patientName"] = TrimToNull(request.PatientName),
                    ["diagnosis"] = TrimToNull(request.Diagnosis),
                    ["hbLevel"] = request.HbLevel,
                    ["hctLevel"] = request.HctLevel,
                    ["allergyHistory"] = TrimToNull(request.AllergyHistory),
                    ["requestReason"] = TrimToNull(request.RequestReason),
                    ["urgency"] = TrimToNull(request.Urgency) ?? "Normal",
                    ["bloodType"] = TrimToNull(request.BloodType),
                    ["productCode"] = TrimToNull(request.productCode)?.ToUpperInvariant(),
                    ["amount"] = (int?)request.Amount
                };

                static bool SameValue(object? a, object? b)
                {
                    if (a is decimal da && b is decimal db) return da == db;
                    if (a is string sa && b is string sb) return string.Equals(sa, sb, StringComparison.Ordinal);
                    return Equals(a, b);
                }

                var changes = new List<object>();
                var changedLabels = new List<string>();
                var changedFields = new HashSet<string>();
                foreach (var field in newValues.Keys)
                {
                    // field ที่ไม่ใช้กับประเภทใบนี้ ไม่นำมาเทียบ
                    if (isPatient && field == "requestReason") continue;
                    if (!isPatient && RequestEditPatientOnlyFields.Contains(field)) continue;
                    if (SameValue(oldValues[field], newValues[field])) continue;

                    if (!allowed.Contains(field))
                    {
                        return BadRequest(new
                        {
                            success = false,
                            message = $"แก้ไข \"{RequestEditFieldLabels[field]}\" ไม่ได้ในสถานะ {request.Status}" +
                                      (policy.Message != null ? $" — {policy.Message}" : string.Empty)
                        });
                    }
                    changes.Add(new { field, label = RequestEditFieldLabels[field], oldValue = oldValues[field], newValue = newValues[field] });
                    changedLabels.Add(RequestEditFieldLabels[field]);
                    changedFields.Add(field);
                }

                // ---------- ตรวจค่าที่จะบันทึก (กติกาเดียวกับฟอร์มขอเลือด) ----------
                // ตรวจเฉพาะ field ที่แก้ เพื่อไม่ให้ข้อมูลเก่าที่ไม่ครบ (เช่น ใบก่อนมีกติกา Hb/Hct) ขวางการแก้ field อื่น
                var finalBloodType = (string?)newValues["bloodType"];
                var finalProduct = (string?)newValues["productCode"];
                var finalAmount = (int?)newValues["amount"];
                var finalUrgency = (string)newValues["urgency"]!;
                if (changedFields.Contains("bloodType") &&
                    (string.IsNullOrEmpty(finalBloodType) || !RequestEditBloodTypes.Contains(finalBloodType.ToUpperInvariant())))
                    return BadRequest(new { success = false, message = "หมู่เลือดไม่ถูกต้อง" });
                if (changedFields.Contains("urgency") && !RequestEditUrgencies.Contains(finalUrgency))
                    return BadRequest(new { success = false, message = "ความเร่งด่วนไม่ถูกต้อง" });
                if (changedFields.Contains("amount") && (!finalAmount.HasValue || finalAmount.Value <= 0))
                    return BadRequest(new { success = false, message = "จำนวนยูนิตที่ขอเบิกต้องมากกว่า 0" });
                if (changedFields.Contains("productCode"))
                {
                    if (string.IsNullOrEmpty(finalProduct))
                        return BadRequest(new { success = false, message = "กรุณาเลือกผลิตภัณฑ์" });
                    if (!await _context.BloodProducts.AnyAsync(p => p.ProductCode == finalProduct))
                        return BadRequest(new { success = false, message = $"ไม่พบผลิตภัณฑ์ {finalProduct} ในระบบ" });
                }

                if (isPatient)
                {
                    if (changedFields.Contains("patientName") && newValues["patientName"] == null)
                        return BadRequest(new { success = false, message = "กรุณากรอกชื่อผู้ป่วย" });
                    if (changedFields.Contains("diagnosis") && newValues["diagnosis"] == null)
                        return BadRequest(new { success = false, message = "กรุณากรอกการวินิจฉัย" });
                    if (changedFields.Contains("hbLevel") || changedFields.Contains("hctLevel"))
                    {
                        var hb = (decimal?)newValues["hbLevel"];
                        var hct = (decimal?)newValues["hctLevel"];
                        if (!hb.HasValue && !hct.HasValue)
                            return BadRequest(new { success = false, message = "กรุณากรอก Hemoglobin หรือ Hematocrit อย่างน้อย 1 ช่อง" });
                        if (hb.HasValue && (hb.Value < 0 || hb.Value > 25))
                            return BadRequest(new { success = false, message = "ค่า Hb ต้องอยู่ระหว่าง 0 - 25 g/dL" });
                        if (hct.HasValue && (hct.Value < 0 || hct.Value > 80))
                            return BadRequest(new { success = false, message = "ค่า Hct ต้องอยู่ระหว่าง 0 - 80 %" });
                    }
                }
                else if (changedFields.Contains("requestReason") && newValues["requestReason"] == null)
                {
                    return BadRequest(new { success = false, message = "กรุณาระบุเหตุผลการขอเบิกสำรองคลัง" });
                }

                // ---------- ญาติบริจาค (เฉพาะใบรายผู้ป่วย) ----------
                var donorAdded = new List<object>();
                var donorUpdated = new List<object>();
                var donorRemoved = new List<object>();
                var existingDonors = await _context.BloodRequestDonors.Where(d => d.BloodRequestId == id).ToListAsync();
                if (isPatient && dto.Donors != null)
                {
                    var incoming = dto.Donors.Where(d => !string.IsNullOrWhiteSpace(d.RelativeName)).ToList();
                    var names = incoming.Select(d => d.RelativeName.Trim().ToLowerInvariant()).ToList();
                    if (names.Distinct().Count() != names.Count)
                        return BadRequest(new { success = false, message = "พบรายชื่อญาติผู้บริจาคโลหิตซ้ำกัน กรุณาตรวจสอบข้อมูล" });
                    for (int i = 0; i < incoming.Count; i++)
                    {
                        var phone = TrimToNull(incoming[i].Telephone);
                        if (phone != null && !System.Text.RegularExpressions.Regex.IsMatch(phone, @"^\d{10}$"))
                            return BadRequest(new { success = false, message = $"เบอร์โทรศัพท์ของผู้บริจาคคนที่ {i + 1} ต้องเป็นตัวเลข 10 หลัก" });
                    }

                    object DonorSnapshot(BloodRequestDonor d) => new
                    {
                        id = d.Id,
                        relativeName = d.RelativeName,
                        relationship = d.Relationship,
                        telephone = d.Telephone,
                        donationDate = d.DonationDate?.ToString("yyyy-MM-dd"),
                        donationBagNumber = d.DonationBagNumber,
                        remark = d.Remark
                    };

                    var incomingIds = incoming.Where(d => d.Id.HasValue).Select(d => d.Id!.Value).ToHashSet();
                    foreach (var removed in existingDonors.Where(d => !incomingIds.Contains(d.Id)).ToList())
                    {
                        if (!string.Equals(removed.Status, "Waiting", StringComparison.OrdinalIgnoreCase))
                            return BadRequest(new { success = false, message = $"ลบญาติ \"{removed.RelativeName}\" ไม่ได้ เนื่องจากสถานะเป็น {removed.Status} แล้ว" });
                        donorRemoved.Add(DonorSnapshot(removed));
                        _context.BloodRequestDonors.Remove(removed);
                    }

                    foreach (var item in incoming)
                    {
                        var relativeName = item.RelativeName.Trim();
                        var relationship = TrimToNull(item.Relationship);
                        var telephone = TrimToNull(item.Telephone);
                        var donationDate = item.DonationDate?.Date;
                        var bagNumber = TrimToNull(item.DonationBagNumber);
                        var remark = TrimToNull(item.Remark);

                        if (item.Id.HasValue)
                        {
                            var existing = existingDonors.FirstOrDefault(d => d.Id == item.Id.Value);
                            if (existing == null)
                                return BadRequest(new { success = false, message = "ข้อมูลญาติบริจาคไม่ตรงกับใบคำขอนี้ กรุณาโหลดข้อมูลใหม่" });
                            bool changed =
                                existing.RelativeName != relativeName ||
                                TrimToNull(existing.Relationship) != relationship ||
                                TrimToNull(existing.Telephone) != telephone ||
                                existing.DonationDate?.Date != donationDate ||
                                TrimToNull(existing.DonationBagNumber) != bagNumber ||
                                TrimToNull(existing.Remark) != remark;
                            if (!changed) continue;
                            var before = DonorSnapshot(existing);
                            existing.RelativeName = relativeName;
                            existing.Relationship = relationship;
                            existing.Telephone = telephone;
                            existing.DonationDate = donationDate;
                            existing.DonationBagNumber = bagNumber;
                            existing.Remark = remark;
                            donorUpdated.Add(new { before, after = DonorSnapshot(existing) });
                        }
                        else
                        {
                            var created = new BloodRequestDonor
                            {
                                BloodRequestId = id,
                                RelativeName = relativeName,
                                Relationship = relationship,
                                Telephone = telephone,
                                DonationDate = donationDate,
                                DonationBagNumber = bagNumber,
                                DonationHospitalId = item.DonationHospitalId,
                                Remark = remark,
                                Status = "Waiting",
                                CreatedAt = DateTime.Now
                            };
                            _context.BloodRequestDonors.Add(created);
                            donorAdded.Add(DonorSnapshot(created));
                        }
                    }

                    if (donorAdded.Count + donorUpdated.Count + donorRemoved.Count > 0)
                    {
                        if (!allowed.Contains("donors"))
                            return BadRequest(new { success = false, message = $"แก้ไขญาติบริจาคไม่ได้ในสถานะ {request.Status}" });
                        changes.Add(new { field = "donors", label = RequestEditFieldLabels["donors"], added = donorAdded, updated = donorUpdated, removed = donorRemoved });
                        changedLabels.Add(RequestEditFieldLabels["donors"]);
                    }
                }

                if (changes.Count == 0)
                    return BadRequest(new { success = false, message = "ไม่มีข้อมูลที่เปลี่ยนแปลง" });

                // ---------- บันทึก ----------
                if (changedFields.Contains("patientName")) request.PatientName = (string?)newValues["patientName"];
                if (changedFields.Contains("diagnosis")) request.Diagnosis = (string?)newValues["diagnosis"];
                if (changedFields.Contains("hbLevel")) request.HbLevel = (decimal?)newValues["hbLevel"];
                if (changedFields.Contains("hctLevel")) request.HctLevel = (decimal?)newValues["hctLevel"];
                if (changedFields.Contains("allergyHistory")) request.AllergyHistory = (string?)newValues["allergyHistory"];
                if (changedFields.Contains("requestReason")) request.RequestReason = (string?)newValues["requestReason"];
                if (changedFields.Contains("urgency")) request.Urgency = finalUrgency;
                if (changedFields.Contains("bloodType")) request.BloodType = finalBloodType!;
                if (changedFields.Contains("productCode")) request.productCode = finalProduct;
                if (changedFields.Contains("amount")) request.Amount = finalAmount!.Value;

                int actorHospitalId = CurrentHospitalId ?? (IsHubAdmin ? HubStockHospitalId : request.RequestingHospitalId);
                _context.BloodRequestLogs.Add(new BloodRequestLog
                {
                    RequestId = id,
                    UserId = CurrentUserId.Value,
                    HospitalId = actorHospitalId,
                    Action = "Edit",
                    OldStatus = request.Status,
                    NewStatus = request.Status,
                    Reason = JsonSerializer.Serialize(new
                    {
                        schemaVersion = 1,
                        scope = policy.Scope,
                        reason,
                        changes
                    }, CorrectionLogJsonOptions),
                    IpAddress = HttpContext.Connection.RemoteIpAddress?.ToString(),
                    CreatedAt = DateTime.Now
                });

                string actorText = IsHubAdmin ? "โรงพยาบาลศูนย์" : "โรงพยาบาลเจ้าของใบ";
                string labelsText = string.Join(", ", changedLabels);
                await AddTimelineLogAsync(
                    id,
                    request.Status ?? "Submitted",
                    $"{actorText}แก้ไขข้อมูลใบคำขอ: {labelsText} (เหตุผล: {reason})",
                    CurrentUserId);

                // แจ้งอีกฝ่าย: HUB แก้ → แจ้ง รพ.เจ้าของใบ / รพ.เจ้าของใบแก้ → แจ้ง HUB
                int notifyHospitalId = IsHubAdmin ? request.RequestingHospitalId : HubStockHospitalId;
                var targetUserIds = await _context.Users
                    .Where(u => u.HospitalId == notifyHospitalId && u.Id != CurrentUserId.Value)
                    .Select(u => u.Id)
                    .ToListAsync();
                string notifyMessage = $"ใบคำขอ #{id} มีการแก้ไขข้อมูล: {labelsText}";
                foreach (var userId in targetUserIds)
                {
                    _context.Notifications.Add(new Notification
                    {
                        UserId = userId,
                        ReferenceType = "BloodRequest",
                        ReferenceId = id,
                        Title = "แก้ไขข้อมูลใบคำขอ",
                        Message = notifyMessage,
                        Type = "RequestEdit",
                        IsRead = false,
                        CreatedAt = DateTime.Now
                    });
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                await FirePushToUsersAsync(targetUserIds, "📝 แก้ไขข้อมูลใบคำขอ", notifyMessage, "./");

                return Ok(new
                {
                    success = true,
                    requestId = id,
                    changedFields = changedLabels,
                    message = $"✅ บันทึกการแก้ไขใบคำขอ #{id} แล้ว ({labelsText})"
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการแก้ไขใบคำขอ", error = ex.Message });
            }
        }

        [HttpPut("requests/cancel/{id}")]
        public async Task<IActionResult> CancelBloodRequest(int id, [FromBody] CancelRequestDto dto)
        {
            var request = await _context.BloodRequests.FindAsync(id);
            if (request == null) return NotFound("ไม่พบใบคำขอเบิกโลหิต");

            string oldStatus = request.Status;

            if (string.Equals(oldStatus, "Approved", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(oldStatus, "Shipping", StringComparison.OrdinalIgnoreCase))
            {
                return BadRequest("ห้ามยกเลิกคำขอที่ได้รับการอนุมัติหรืออยู่ระหว่างจัดส่งแล้ว");
            }

            var status = oldStatus?.Trim().ToLower();

            if (status != "submitted" &&
                status != "pending" &&
                status != "acknowledged")
            {
                return BadRequest("ยกเลิกได้เฉพาะคำขอที่อยู่ในสถานะ Pending, Submitted หรือ Acknowledged เท่านั้น");
            }

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                string cancelReason = !string.IsNullOrWhiteSpace(dto?.Reason) ? dto.Reason : "ยกเลิกโดยผู้ส่งคำขอ";

                request.Status = "Cancelled";
                request.CancelReason = cancelReason;
                request.CancelledDate = DateTime.Now;

                _context.BloodRequestLogs.Add(new BloodRequestLog
                {
                    RequestId = request.Id,
                    UserId = dto?.UserId ?? 0,
                    HospitalId = dto?.HospitalId ?? request.RequestingHospitalId,
                    Action = "Cancelled",
                    OldStatus = oldStatus,
                    NewStatus = "Cancelled",
                    Reason = cancelReason,
                    IpAddress = HttpContext.Connection.RemoteIpAddress?.ToString(),
                    CreatedAt = DateTime.Now
                });

                await AddTimelineLogAsync(request.Id, "Cancelled", $"ยกเลิกคำขอเบิกโลหิต (สาเหตุ: {cancelReason})", CurrentUserId ?? dto?.UserId);

                var requestingHospital = await _context.Hospitals.FindAsync(request.RequestingHospitalId);
                string hospName = requestingHospital?.name ?? $"รพ. รหัส #{request.RequestingHospitalId}";

                var hubAdmins = await _context.Users
                    .Where(u => u.Role == "HUB_ADMIN")
                    .ToListAsync();

                string notifTitle = "🚨 คำขอยกเลิก";
                string notifMsg = $"ใบคำขอเลขที่ #{request.Id} จาก {hospName} ถูกยกเลิกแล้ว (เหตุผล: {cancelReason})";

                foreach (var admin in hubAdmins)
                {
                    _context.Notifications.Add(new Notification
                    {
                        UserId = admin.Id,
                        ReferenceType = "BloodRequest",
                        ReferenceId = request.Id,
                        Title = notifTitle,
                        Message = notifMsg,
                        Type = "Cancelled",
                        IsRead = false,
                        CreatedAt = DateTime.Now
                    });

                    if (admin.IsReceiveAlert && !string.IsNullOrEmpty(admin.OneplatformToken))
                    {
                        try
                        {
                            //await _oneplatform.SendToUserAsync(admin.OneplatformToken, $"{notifTitle}\n{notifMsg}", admin.OneplatformToken);
                        }
                        catch (Exception ex)
                        {
                            Console.WriteLine($"[Oneplatform Warning] ไม่สามารถส่งแจ้งเตือนไปยัง User {admin.Id}: {ex.Message}");
                        }
                    }
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                return Ok(new
                {
                    success = true,
                    message = "ยกเลิกคำขอเบิกโลหิตเรียบร้อยแล้ว (ระบบได้บันทึก Audit Log และส่ง Notification ไปยัง HUB สำเร็จ)",
                    requestId = request.Id
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการยกเลิกคำขอ", error = ex.Message });
            }
        }

        [HttpGet("requests/outstanding")]
        public async Task<IActionResult> GetOutstandingRequests([FromQuery] int? hospitalId)
        {
            try
            {
                var query = _context.BloodRequests
                    .Where(r => (r.Status == "Approved" || r.Status == "Shipping" || r.Status == "Outstanding") && r.OutstandingQuantity.HasValue && r.OutstandingQuantity > 0);

                if (hospitalId.HasValue && hospitalId.Value > 0)
                {
                    query = query.Where(r => r.RequestingHospitalId == hospitalId.Value);
                }

                var hospitals = await _context.Hospitals.ToDictionaryAsync(h => h.id, h => h.name);

                var list = await query.OrderByDescending(r => r.CreatedAt)
                    .Select(r => new
                    {
                        r.Id,
                        r.RequestingHospitalId,
                        HospitalName = hospitals.ContainsKey(r.RequestingHospitalId) ? hospitals[r.RequestingHospitalId] : $"รพ. #{r.RequestingHospitalId}",
                        r.RequestType,
                        r.PatientName,
                        r.BloodType,
                        ProductCode = r.productCode,
                        r.Amount,
                        r.ApprovedQuantity,
                        r.OutstandingQuantity,
                        r.OutstandingRemark,
                        r.PickupDeadline,
                        r.CreatedAt
                    }).ToListAsync();

                return Ok(list);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "เกิดข้อผิดพลาดในการดึงรายการค้างจ่าย", error = ex.Message });
            }
        }

        [HttpGet("notifications/{hospitalId}")]
        public async Task<IActionResult> GetNotifications(int hospitalId, [FromQuery] int? userId = null)
        {
            if (!CanAccessHospital(hospitalId)) return ForbiddenScope();
            if (!CurrentUserId.HasValue) return Unauthorized();

            // แสดงเฉพาะ Notification ของบัญชีที่เข้าสู่ระบบ ไม่รวมข้อความของผู้ใช้อื่นในโรงพยาบาล
            // ป้องกันข้อความซ้ำที่เกิดจากการนำ Notification ของหลายบัญชีมารวมกัน
            var effectiveUserId = CurrentUserId.Value;
            if (userId.HasValue && userId.Value != effectiveUserId) return Forbid();

            try
            {
                var notifs = await _context.Notifications
                    .Where(n => n.UserId == effectiveUserId)
                    .OrderByDescending(n => n.CreatedAt)
                    .ThenByDescending(n => n.Id)
                    .Take(50)
                    .ToListAsync();

                int unreadCount = await _context.Notifications
                    .CountAsync(n => n.UserId == effectiveUserId && !n.IsRead);

                return Ok(new
                {
                    unreadCount = unreadCount,
                    notifications = notifs
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "เกิดข้อผิดพลาดในการดึงรายการแจ้งเตือน", error = ex.Message });
            }
        }

        [HttpPut("notifications/read/{id}")]
        public async Task<IActionResult> MarkNotificationAsRead(int id)
        {
            var notification = await _context.Notifications.FindAsync(id);
            if (notification == null) return NotFound("ไม่พบข้อมูลการแจ้งเตือน");

            if (!CurrentUserId.HasValue || notification.UserId != CurrentUserId.Value)
                return Forbid();

            notification.IsRead = true;
            await _context.SaveChangesAsync();

            return Ok(new { success = true, message = "อ่านการแจ้งเตือนแล้ว" });
        }

        [HttpPost("inventory/receive-by-bag/{bagNumber}")]
        public async Task<IActionResult> ReceiveBloodBag(string bagNumber, [FromQuery] string? communityLocationId)
        {
            var cleanBagNum = bagNumber.Trim().ToUpper();
            int.TryParse(communityLocationId, out int targetLocId);
            // รับเข้าได้เฉพาะคลังที่ผู้ใช้มีสิทธิ์ (ผู้ใช้ที่ไม่ใช่ HUB ใช้โรงพยาบาลของตนเอง)
            if (!IsHubAdmin)
            {
                if (!CurrentHospitalId.HasValue) return ForbiddenScope();
                if (targetLocId > 0 && targetLocId != CurrentHospitalId.Value) return ForbiddenScope();
                targetLocId = CurrentHospitalId.Value;
            }

            var bloodUnit = await _context.BloodUnits.FirstOrDefaultAsync(bu => bu.BagNumber.ToUpper() == cleanBagNum);

            if (bloodUnit == null)
            {
                var exchangePost = await _context.BloodExchangePosts
                    .FirstOrDefaultAsync(p => p.BagNumber.ToUpper() == cleanBagNum && (p.Status == "MATCHED" || p.Status == "OPEN"));

                if (exchangePost == null)
                {
                    return NotFound(new { message = $"❌ ไม่พบหมายเลขถุงเลือด {cleanBagNum} ในระบบ" });
                }

                // รับได้เฉพาะประกาศที่จับคู่แล้ว และจับคู่มาให้คลังที่ผู้ใช้มีสิทธิ์
                if (exchangePost.Status != "MATCHED" || !exchangePost.TargetHospitalId.HasValue ||
                    !CanAccessHospital(exchangePost.TargetHospitalId.Value) ||
                    (targetLocId > 0 && exchangePost.TargetHospitalId.Value != targetLocId))
                {
                    return StatusCode(StatusCodes.Status403Forbidden, new { message = $"❌ ถุง {cleanBagNum} ยังไม่ได้จับคู่แลกเปลี่ยนมาให้โรงพยาบาลนี้" });
                }

                // ชนิดผลิตภัณฑ์และวันหมดอายุเก็บอยู่ใน Note ของประกาศ รูปแบบ [PRC] Exp: dd/MM/yyyy | หมายเหตุ
                // ใช้ค่าจริงจากประกาศ ห้ามสร้างวันหมดอายุสมมติ (+30 วัน) เหมือนกฎของ exchange/match
                var exchangeNote = exchangePost.Note ?? string.Empty;
                var exchangeProductMatch = System.Text.RegularExpressions.Regex.Match(exchangeNote, @"^\s*\[([^\]]+)\]");
                var exchangeProductCode = exchangeProductMatch.Success && !string.IsNullOrWhiteSpace(exchangeProductMatch.Groups[1].Value)
                    ? exchangeProductMatch.Groups[1].Value.Trim().ToUpperInvariant()
                    : "PRC";

                if (!TryParseExchangeExpiry(exchangeNote, out var exchangeExpiryDate))
                {
                    return Conflict(new { message = $"❌ ประกาศของถุง {cleanBagNum} ไม่มีวันหมดอายุที่ถูกต้อง กรุณารับเข้าคลังผ่านเมนูรับถุงเลือดเข้าคลัง (วิธีที่ 2) และกรอกวันหมดอายุตามฉลากถุง" });
                }
                if (exchangeExpiryDate.Date < DateTime.Today)
                {
                    return Conflict(new { message = $"❌ ถุงเลือด {cleanBagNum} หมดอายุแล้ว ({exchangeExpiryDate:dd/MM/yyyy}) ไม่สามารถรับเข้าคลังได้" });
                }

                bloodUnit = new BloodUnit
                {
                    BagNumber = exchangePost.BagNumber,
                    BloodType = exchangePost.BloodGroup,
                    ProductCode = exchangeProductCode,
                    Status = "Available",
                    HospitalId = targetLocId > 0 ? targetLocId : (exchangePost.TargetHospitalId ?? 1),
                    ExpiryDate = exchangeExpiryDate
                };
                _context.BloodUnits.Add(bloodUnit);
            }
            else
            {
                // ถุงที่มีในระบบ: รับได้เมื่อเป็นถุงกำลังขนส่งมาคลังนี้ หรือถุงที่จับคู่แลกเปลี่ยนมาให้คลังนี้
                var exchangeForUnit = await _context.BloodExchangePosts.AsNoTracking()
                    .FirstOrDefaultAsync(p => p.BagNumber.ToUpper() == cleanBagNum && p.Status == "MATCHED");
                int receivingHospitalId = targetLocId > 0
                    ? targetLocId
                    : (exchangeForUnit?.TargetHospitalId ?? bloodUnit.HospitalId);
                bool isOwnIncoming = bloodUnit.HospitalId == receivingHospitalId;
                bool isMatchedExchange = exchangeForUnit?.TargetHospitalId == receivingHospitalId;
                if (!string.Equals(bloodUnit.Status, "InTransit", StringComparison.OrdinalIgnoreCase) ||
                    !CanAccessHospital(receivingHospitalId) || !(isOwnIncoming || isMatchedExchange))
                {
                    return StatusCode(StatusCodes.Status403Forbidden, new { message = $"❌ ถุง {cleanBagNum} ไม่ได้อยู่ระหว่างขนส่งมายังโรงพยาบาลนี้ ไม่สามารถรับเข้าได้" });
                }

                bloodUnit.Status = "Available";
                bloodUnit.HospitalId = receivingHospitalId;
            }

            var matchedPost = await _context.BloodExchangePosts
                .FirstOrDefaultAsync(p => p.BagNumber.ToUpper() == cleanBagNum && p.Status == "MATCHED");
            if (matchedPost != null)
            {
                matchedPost.Status = "COMPLETED";

                // ถุงจากการแลกเปลี่ยน: เพิ่มยอดคลังปลายทาง 1 ถุง (ต้นทางถูกตัดยอดตอนจับคู่แล้ว)
                var inProduct = (bloodUnit.ProductCode ?? "PRC").Trim().ToUpperInvariant();
                var inType = (bloodUnit.BloodType ?? string.Empty).Trim().ToUpperInvariant();
                var inSource = NormalizeStockSource(bloodUnit.Source);
                var destStockBefore = await TryReadStockQuantitiesAsync(new[] { bloodUnit.HospitalId });
                await _context.Database.ExecuteSqlRawAsync(@"
                    INSERT INTO hospital_blood_stocks (hospital_id, product_type, blood_group, source, quantity, last_updated)
                    VALUES ({0}, {1}, {2}, {3}, 1, CURRENT_TIMESTAMP)
                    ON DUPLICATE KEY UPDATE quantity = quantity + 1, last_updated = CURRENT_TIMESTAMP;",
                    bloodUnit.HospitalId, inProduct, inType, inSource);
                if (destStockBefore != null)
                {
                    var key = StockKey(bloodUnit.HospitalId, inProduct, inType, inSource);
                    var qty = destStockBefore.TryGetValue(key, out var q) ? q : 0;
                    _context.HospitalStockMovements.Add(NewStockMovement(bloodUnit.HospitalId, inProduct, inType, inSource, qty, qty + 1, "EXCHANGE_IN"));
                }
            }

            _context.BloodUnitHistories.Add(new BloodUnitHistory
            {
                BloodUnitId = bloodUnit.Id,
                BagNumber = bloodUnit.BagNumber,
                LocationId = bloodUnit.HospitalId,
                UserId = CurrentUserId,
                ActionType = "Receive",
                OldStatus = "InTransit",
                NewStatus = "Available",
                Remarks = "รพ.ปลายทาง สแกนรับถุงเลือดเข้าคลังย่อยเรียบร้อยแล้ว"
            });

            await _context.SaveChangesAsync();

            if (bloodUnit.BloodRequestId.HasValue)
            {
                var requestId = bloodUnit.BloodRequestId.Value;

                await AddTimelineLogAsync(
                    requestId,
                    "Received",
                    $"รพ. ปลายทางสแกนรับถุงเลือดเข้าคลังแล้ว (หมายเลขถุง: {cleanBagNum})",
                    CurrentUserId
                );

                // ใช้ Business Rule กลาง
                // Completed จะเกิดได้เมื่อ Outstanding = 0 และ Received >= Amount เท่านั้น
                await RecalculateBloodRequestStatusAsync(requestId);

                await _context.SaveChangesAsync();
            }

            return Ok(new { message = $"✅ สแกนรับถุงเลือด {bagNumber} เรียบร้อยแล้ว", unitStatus = "Available" });
        }

        // ============================================================
        // Approve Outstanding เพิ่มเติม
        // ใช้สำหรับกรณีเดิมขอ 5 / อนุมัติ 2 / ค้าง 3
        // แล้วภายหลังมีเลือดเพิ่มและต้องการจ่ายอีก 3 ถุง
        // ============================================================
        [HttpPost("requests/approve-outstanding/{id}")]
        [Authorize(Roles = "HUB_ADMIN")]
        public async Task<IActionResult> ApproveOutstandingRequest(int id, [FromBody] ApprovePayload payload)
        {
            if (payload == null || payload.BagNumbers == null || !payload.BagNumbers.Any())
            {
                return BadRequest("❌ ไม่พบหมายเลขถุงเลือดที่ต้องการจ่าย Outstanding เพิ่ม");
            }

            var request = await _context.BloodRequests.FindAsync(id);
            if (request == null)
            {
                return NotFound("ไม่พบใบคำขอเบิกโลหิต");
            }

            if (request.Status != "Outstanding")
            {
                return BadRequest(
                    $"ใบคำขอนี้ไม่ได้อยู่ในสถานะ Outstanding (สถานะปัจจุบัน: {request.Status})"
                );
            }

            int additionalQuantity = payload.BagNumbers.Count;

            int currentOutstanding = request.OutstandingQuantity.HasValue
                ? request.OutstandingQuantity.Value
                : Math.Max(0, request.Amount - (request.ApprovedQuantity ?? 0));

            if (additionalQuantity > currentOutstanding)
            {
                return BadRequest(
                    $"❌ จำนวนจ่ายเพิ่ม {additionalQuantity} ถุง เกินยอดค้างจ่าย {currentOutstanding} ถุง"
                );
            }

            // ป้องกัน BagNumber ซ้ำภายในรายการเดียวกัน
            var normalizedBagNumbers = payload.BagNumbers
                .Where(x => !string.IsNullOrWhiteSpace(x))
                .Select(x => x.Trim().ToUpper())
                .ToList();

            if (normalizedBagNumbers.Count != additionalQuantity)
            {
                return BadRequest("❌ พบหมายเลขถุงเลือดว่างหรือไม่ถูกต้อง");
            }

            if (normalizedBagNumbers.Distinct().Count() != normalizedBagNumbers.Count)
            {
                return BadRequest("❌ พบหมายเลขถุงเลือดซ้ำกันในรายการที่จ่ายเพิ่ม");
            }

            using var transaction = await _context.Database.BeginTransactionAsync();

            try
            {
                // ----------------------------------------------------
                // ตรวจสอบถุงทั้งหมดก่อนเริ่มแก้ข้อมูล
                // ----------------------------------------------------
                foreach (var cleanBagNum in normalizedBagNumbers)
                {
                    var bloodUnit = await _context.BloodUnits
                        .FirstOrDefaultAsync(b => b.BagNumber == cleanBagNum);

                    if (bloodUnit != null)
                    {
                        if (bloodUnit.BloodRequestId.HasValue &&
                            bloodUnit.BloodRequestId.Value != request.Id)
                        {
                            return BadRequest(
                                $"❌ ถุงเลือด {cleanBagNum} ถูกผูกกับใบคำขออื่นแล้ว (#{bloodUnit.BloodRequestId.Value})"
                            );
                        }

                        if (bloodUnit.BloodRequestId == request.Id)
                        {
                            return BadRequest(
                                $"❌ ถุงเลือด {cleanBagNum} ถูกจัดสรรให้ใบคำขอนี้ไปแล้ว"
                            );
                        }

                        if (!string.Equals(bloodUnit.Status, "Available", StringComparison.OrdinalIgnoreCase))
                        {
                            return BadRequest($"❌ ถุงเลือด {cleanBagNum} ไม่อยู่ในสถานะ Available (สถานะปัจจุบัน: {bloodUnit.Status})");
                        }

                        if (bloodUnit.HospitalId != 1)
                        {
                            return BadRequest($"❌ ถุงเลือด {cleanBagNum} ไม่ได้อยู่ในคลังโรงพยาบาลศูนย์");
                        }

                        if (bloodUnit.ExpiryDate.Date < DateTime.Today)
                        {
                            return BadRequest($"❌ ถุงเลือด {cleanBagNum} หมดอายุแล้ว ไม่สามารถนำมาจ่ายได้");
                        }
                    }
                }

                // ----------------------------------------------------
                // คำนวณยอดสะสม
                // ----------------------------------------------------
                int newApprovedQuantity =
                    (request.ApprovedQuantity ?? 0) + additionalQuantity;

                if (newApprovedQuantity > request.Amount)
                {
                    return BadRequest(
                        $"❌ จำนวนอนุมัติสะสม {newApprovedQuantity} เกินจำนวนที่ขอ {request.Amount} ถุง"
                    );
                }

                int newOutstandingQuantity = Math.Max(
                    0,
                    request.Amount - newApprovedQuantity
                );

                request.ApprovedQuantity = newApprovedQuantity;
                request.OutstandingQuantity = newOutstandingQuantity;

                // ยังไม่ Completed ตอนจ่ายจาก HUB
                // ต้องรอ รพ.ปลายทาง Receive ครบก่อน
                request.Status = newOutstandingQuantity > 0
                    ? "Outstanding"
                    : "Approved";

                request.PickupDeadline = DateTime.Now.AddDays(2);

                // ----------------------------------------------------
                // ผูกถุงเลือดเข้ากับ Request
                // ----------------------------------------------------
                foreach (var cleanBagNum in normalizedBagNumbers)
                {
                    var bloodUnit = await _context.BloodUnits
                        .FirstOrDefaultAsync(b => b.BagNumber == cleanBagNum);

                    if (bloodUnit == null)
                    {
                        bloodUnit = new BloodUnit
                        {
                            BagNumber = cleanBagNum,
                            BloodType = request.BloodType,
                            ProductCode = request.productCode,
                            Status = "Approved",
                            HospitalId = request.RequestingHospitalId,
                            BloodRequestId = request.Id,
                            ExpiryDate = DateTime.Now.AddDays(35),
                            Source = await ResolveHubStockSourceForNewUnitAsync(request.productCode, request.BloodType)
                        };

                        _context.BloodUnits.Add(bloodUnit);
                    }
                    else
                    {
                        bloodUnit.Status = "Approved";
                        bloodUnit.BloodRequestId = request.Id;
                        bloodUnit.HospitalId = request.RequestingHospitalId;
                        _context.BloodUnits.Update(bloodUnit);
                    }

                    await _context.SaveChangesAsync();

                    _context.BloodUnitHistories.Add(new BloodUnitHistory
                    {
                        BloodUnitId = bloodUnit.Id,
                        BagNumber = cleanBagNum,
                        LocationId = request.RequestingHospitalId,
                        UserId = CurrentUserId,
                        ActionType = "ApproveOutstandingAllocation",
                        OldStatus = "Available",
                        NewStatus = "Approved",
                        Remarks =
                            $"รพ.ศูนย์อนุมัติจ่าย Outstanding เพิ่ม {additionalQuantity} ถุง " +
                            $"(รวมอนุมัติ {request.ApprovedQuantity}/{request.Amount} ถุง) " +
                            $"สำหรับใบเบิกเลขที่ #{request.Id}"
                    });

                    await DeductHubStockAsync(request.productCode, request.BloodType, bloodUnit.Source);
                }

                string approvedBagsText = string.Join(", ", normalizedBagNumbers);

                await AddTimelineLogAsync(
                    request.Id,
                    request.Status,
                    $"อนุมัติจ่าย Outstanding เพิ่ม {additionalQuantity} Unit " +
                    $"(หมายเลขถุง: {approvedBagsText}) " +
                    $"รวมอนุมัติ {request.ApprovedQuantity}/{request.Amount} Unit " +
                    $"คงค้าง {request.OutstandingQuantity} Unit",
                    CurrentUserId
                );

                var targetUsers = await _context.Users
                    .Where(u => u.HospitalId == request.RequestingHospitalId)
                    .ToListAsync();

                foreach (var user in targetUsers)
                {
                    _context.Notifications.Add(new Notification
                    {
                        UserId = user.Id,
                        ReferenceType = "BloodRequest",
                        ReferenceId = request.Id,
                        Title = "คำขอได้รับอนุมัติจ่าย Outstanding เพิ่ม",
                        Message =
                            $"ใบคำขอ #{request.Id} ได้รับอนุมัติจ่ายเพิ่ม {additionalQuantity} ถุง " +
                            $"(รวมอนุมัติ {request.ApprovedQuantity}/{request.Amount} ถุง, คงค้าง {request.OutstandingQuantity} ถุง)",
                        Type = "Approved",
                        IsRead = false,
                        CreatedAt = DateTime.Now
                    });
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                // ── Push: แจ้ง Users ของ รพ. ที่ส่งคำขอ ──
                await FirePushToUsersAsync(
                    targetUsers.Select(u => u.Id),
                    "🩸 คำขอเบิกเลือดได้รับอนุมัติเพิ่ม",
                    $"ใบคำขอ #{request.Id} จ่ายเพิ่ม {additionalQuantity} ถุง " +
                        $"(รวมอนุมัติ {request.ApprovedQuantity}/{request.Amount} ถุง, คงค้าง {request.OutstandingQuantity} ถุง)",
                    "./");

                return Ok(new
                {
                    success = true,
                    message =
                        $"✅ อนุมัติจ่าย Outstanding เพิ่ม {additionalQuantity} ถุงสำเร็จ " +
                        $"(รวมอนุมัติ {request.ApprovedQuantity}/{request.Amount} ถุง, " +
                        $"คงค้าง {request.OutstandingQuantity} ถุง)",
                    requestId = request.Id,
                    approvedQuantity = request.ApprovedQuantity,
                    outstandingQuantity = request.OutstandingQuantity,
                    status = request.Status
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new
                {
                    success = false,
                    message = "เกิดข้อผิดพลาดในการบันทึกการจ่าย Outstanding เพิ่ม",
                    error = ex.Message
                });
            }
        }

        [HttpPost("requests/approve/{id}")]
        [Authorize(Roles = "HUB_ADMIN")]
        public async Task<IActionResult> ApproveBloodRequest(int id, [FromBody] ApprovePayload payload)
        {
            if (payload == null || payload.BagNumbers == null || !payload.BagNumbers.Any())
            {
                return BadRequest("❌ ไม่พบข้อมูลหมายเลขบาร์โค้ดถุงเลือดที่สแกนส่งมาจากหน้าบ้าน");
            }

            var request = await _context.BloodRequests.FindAsync(id);
            if (request == null) return NotFound("ไม่พบใบคำขอเบิกโลหิต");
            if (request.Status != "Pending" && request.Status != "Acknowledged") return BadRequest("ใบคำขอนี้ได้รับการดำเนินการไปแล้ว");

            if (payload.BagNumbers.Count > request.Amount)
            {
                return BadRequest($"❌ จำนวนถุงที่สแกนเกินกว่าที่ขอเบิก (ต้องการสูงสุด {request.Amount} แต่สแกนมา {payload.BagNumbers.Count} ถุง)");
            }

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var normalizedBags = payload.BagNumbers
                    .Where(x => !string.IsNullOrWhiteSpace(x))
                    .Select(x => x.Trim().ToUpper())
                    .ToList();

                if (normalizedBags.Count != payload.BagNumbers.Count ||
                    normalizedBags.Distinct().Count() != normalizedBags.Count)
                {
                    return BadRequest("❌ พบหมายเลขถุงเลือดว่างหรือซ้ำกัน");
                }

                // ระบบคลังปัจจุบันเป็นแบบ Quantity-based:
                // BagNumber ที่สแกนตอนจ่ายอาจยังไม่มีใน BloodUnits และสามารถสร้างได้ตอนจ่าย
                // หากมีข้อมูลเดิมอยู่แล้วเท่านั้น จึงตรวจสอบการใช้ซ้ำ/สถานะ/ตำแหน่ง/วันหมดอายุ
                foreach (var bagNum in normalizedBags)
                {
                    var bloodUnit = await _context.BloodUnits
                        .FirstOrDefaultAsync(b => b.BagNumber == bagNum);

                    if (bloodUnit != null)
                    {
                        if (bloodUnit.BloodRequestId.HasValue)
                            return BadRequest($"❌ ถุงเลือด {bagNum} ถูกผูกกับใบคำขอ #{bloodUnit.BloodRequestId.Value} อยู่แล้ว ไม่สามารถนำมาใช้ซ้ำได้จนกว่าจะ Release");

                        if (!string.Equals(bloodUnit.Status, "Available", StringComparison.OrdinalIgnoreCase))
                            return BadRequest($"❌ ถุงเลือด {bagNum} ไม่อยู่ในสถานะ Available (สถานะปัจจุบัน: {bloodUnit.Status})");

                        if (bloodUnit.HospitalId != 1)
                            return BadRequest($"❌ ถุงเลือด {bagNum} ไม่ได้อยู่ในคลังโรงพยาบาลศูนย์");

                        if (bloodUnit.ExpiryDate.Date < DateTime.Today)
                            return BadRequest($"❌ ถุงเลือด {bagNum} หมดอายุแล้ว ไม่สามารถนำมาจ่ายได้");
                    }
                }

                foreach (var bagNum in normalizedBags)
                {
                    var bloodUnit = await _context.BloodUnits.FirstOrDefaultAsync(b => b.BagNumber == bagNum);

                    if (bloodUnit == null)
                    {
                        bloodUnit = new BloodUnit
                        {
                            BagNumber = bagNum,
                            BloodType = request.BloodType,
                            ProductCode = request.productCode,
                            Status = "Approved",
                            HospitalId = request.RequestingHospitalId,
                            BloodRequestId = request.Id,
                            ExpiryDate = DateTime.Now.AddDays(35),
                            Source = await ResolveHubStockSourceForNewUnitAsync(request.productCode, request.BloodType)
                        };
                        _context.BloodUnits.Add(bloodUnit);
                    }
                    else
                    {
                        bloodUnit.Status = "Approved";
                        bloodUnit.BloodRequestId = request.Id;
                        bloodUnit.HospitalId = request.RequestingHospitalId;
                        _context.BloodUnits.Update(bloodUnit);
                    }

                    await _context.SaveChangesAsync();

                    _context.BloodUnitHistories.Add(new BloodUnitHistory
                    {
                        BloodUnitId = bloodUnit.Id,
                        BagNumber = bagNum,
                        LocationId = request.RequestingHospitalId,
                        UserId = CurrentUserId,
                        ActionType = "ApproveAllocation",
                        OldStatus = "Available",
                        NewStatus = "Approved",
                        Remarks = $"รพ.ศูนย์อนุมัติจ่าย โอนย้ายเข้าใบเบิกเลขที่ #{request.Id} สู่ รพ.ปลายทาง"
                    });

                    await DeductHubStockAsync(request.productCode, request.BloodType, bloodUnit.Source);
                }

                int hours = payload.DeadlineHours > 0 ? payload.DeadlineHours : 48;
                request.PickupDeadline = DateTime.Now.AddHours(hours);
                request.Status = normalizedBags.Count < request.Amount ? "Outstanding" : "Approved";
                request.ApprovedQuantity = normalizedBags.Count;
                request.OutstandingQuantity = request.Amount - normalizedBags.Count;

                string approvedBagsText = string.Join(", ", normalizedBags);
                await AddTimelineLogAsync(request.Id, request.Status, $"อนุมัติจัดจ่ายโลหิต {payload.BagNumbers.Count}/{request.Amount} Unit (หมายเลขถุง: {approvedBagsText})", CurrentUserId);

                var targetUsers = await _context.Users.Where(u => u.HospitalId == request.RequestingHospitalId).ToListAsync();
                foreach (var user in targetUsers)
                {
                    _context.Notifications.Add(new Notification
                    {
                        UserId = user.Id,
                        ReferenceType = "BloodRequest",
                        ReferenceId = request.Id,
                        Title = "คำขอได้รับอนุมัติ",
                        Message = $"ใบคำขอ #{request.Id} อนุมัติจัดส่ง {request.ApprovedQuantity} ถุงเรียบร้อยแล้ว",
                        Type = "Approved",
                        IsRead = false,
                        CreatedAt = DateTime.Now
                    });
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                // ── Push: แจ้ง Users ของ รพ. ที่ส่งคำขอ ──
                await FirePushToUsersAsync(
                    targetUsers.Select(u => u.Id),
                    "🩸 คำขอเบิกเลือดได้รับอนุมัติ",
                    $"ใบคำขอ #{request.Id} อนุมัติจัดส่ง {request.ApprovedQuantity} ถุงเรียบร้อยแล้ว",
                    "./");

                return Ok(new
                {
                    success = true,
                    message = $"✅ อนุมัติคำขอเบิกและบันทึกหมายเลขถุงสำเร็จ (กำหนดรับโลหิตภายใน {hours} ชม.)",
                    approvedCount = payload.BagNumbers.Count,
                    pickupDeadline = request.PickupDeadline
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, $"❌ เกิดข้อผิดพลาดในการบันทึกตัดสต็อก: {ex.Message}");
            }
        }

        [HttpGet("requests/history")]
        public async Task<IActionResult> GetBloodRequestHistory()
        {
            var history = await _context.BloodRequests
                .Select(r => new {
                    RequestId = r.Id,
                    HospitalId = r.RequestingHospitalId,
                    PatientName = r.PatientName,
                    Diagnosis = r.Diagnosis,
                    BloodType = r.BloodType,
                    Amount = r.Amount,
                    Status = r.Status,
                    CreatedAt = r.CreatedAt,
                    IssuedBags = _context.BloodUnits
                        .Where(u => u.BloodRequestId == r.Id)
                        .Select(u => u.BagNumber)
                        .ToList(),
                    Donors = _context.BloodRequestDonors
                        .Where(d => d.BloodRequestId == r.Id)
                        .Select(d => new { d.RelativeName, d.Relationship, d.Telephone, d.Status })
                        .ToList()
                })
                .OrderByDescending(h => h.CreatedAt)
                .ToListAsync();
            return Ok(history);
        }

        [HttpGet("products")]
        public async Task<IActionResult> GetBloodProducts()
        {
            return Ok(await _context.BloodProducts.ToListAsync());
        }

        [HttpPost("products/create")]
        [Authorize(Roles = "HUB_ADMIN")]
        public async Task<IActionResult> CreateBloodProduct([FromBody] BloodProductDto payload)
        {
            if (payload == null || string.IsNullOrEmpty(payload.ProductCode) || string.IsNullOrEmpty(payload.ProductName))
                return BadRequest("❌ ข้อมูลรหัสหรือชื่อผลิตภัณฑ์ไม่ถูกต้อง");

            var newProduct = new BloodProduct
            {
                ProductCode = payload.ProductCode.Trim().ToUpper(),
                ProductName = payload.ProductName.Trim()
            };
            _context.BloodProducts.Add(newProduct);
            await _context.SaveChangesAsync();
            return Ok(new { message = "✅ เพิ่มผลิตภัณฑ์สำเร็จ", data = newProduct });
        }

        [HttpPost("user/save-dashboard-view")]
        public async Task<IActionResult> SaveUserDashboardView([FromBody] UserViewPayload payload)
        {
            if (payload == null || payload.UserId <= 0) return BadRequest("❌ ข้อมูลผู้ใช้งานไม่ถูกต้อง");
            if (!CanAccessUser(payload.UserId)) return ForbiddenScope();
            var user = await _context.Users.FindAsync(payload.UserId);
            if (user == null) return NotFound("❌ ไม่พบข้อมูลผู้ใช้งานนี้");

            user.HiddenHospitalIds = payload.HiddenHospitalIds != null && payload.HiddenHospitalIds.Any()
                ? string.Join(",", payload.HiddenHospitalIds) : string.Empty;

            user.HiddenProductNames = payload.HiddenProductNames != null && payload.HiddenProductNames.Any()
                ? JsonSerializer.Serialize(payload.HiddenProductNames) : "{}";

            await _context.SaveChangesAsync();
            return Ok(new { success = true, message = "✅ บันทึกคอนฟิกมุมมองแยกรายโรงพยาบาลถาวรเรียบร้อย" });
        }

        [HttpGet("user/dashboard-view/{id}")]
        public async Task<IActionResult> GetUserDashboardView(int id)
        {
            if (!CanAccessUser(id)) return ForbiddenScope();
            var user = await _context.Users.FindAsync(id);
            if (user == null) return NotFound();

            var hiddenIds = !string.IsNullOrEmpty(user.HiddenHospitalIds)
                ? user.HiddenHospitalIds.Split(',').Select(int.Parse).ToArray() : new int[0];

            var hiddenProds = new Dictionary<string, string[]>();
            if (!string.IsNullOrWhiteSpace(user.HiddenProductNames))
            {
                try { hiddenProds = JsonSerializer.Deserialize<Dictionary<string, string[]>>(user.HiddenProductNames); }
                catch { hiddenProds = new Dictionary<string, string[]>(); }
            }

            return Ok(new { hiddenHospitalIds = hiddenIds, hiddenProductNames = hiddenProds });
        }

        [HttpGet("users")]
        public async Task<IActionResult> GetUsers()
        {
            // ไม่ส่ง entity User ทั้งก้อน: ห้ามมี password_hash และข้อมูลยืนยันตัวตนจากผู้ให้บริการภายนอก
            // - HUB_ADMIN: เห็นทุกบัญชี + nationId / oneplatformToken (ใช้ในฟอร์มแก้ไขบัญชีของหน้า UserManagement)
            // - ผู้ใช้อื่น: เห็นเฉพาะบัญชีในโรงพยาบาลตัวเอง และไม่มีข้อมูลอ่อนไหว
            // ชื่อ property คงรูปแบบ camelCase เดิมของ entity เพื่อให้หน้าบ้านทำงานเหมือนเดิม
            var query = _context.Users.AsNoTracking();

            if (IsHubAdmin)
            {
                var hubRows = await query
                    .OrderBy(u => u.Id)
                    .Select(u => new
                    {
                        id = u.Id,
                        username = u.Username,
                        firstName = u.FirstName,
                        lastName = u.LastName,
                        role = u.Role,
                        hospitalId = u.HospitalId,
                        isReceiveAlert = u.IsReceiveAlert,
                        approvalStatus = u.ApprovalStatus,
                        authProvider = u.AuthProvider,
                        providerPosition = u.ProviderPosition,
                        providerHcode = u.ProviderHcode,
                        nationId = u.NationId,
                        oneplatformToken = u.OneplatformToken
                    })
                    .ToListAsync();
                return Ok(hubRows);
            }

            if (!CurrentHospitalId.HasValue)
                return ForbiddenScope();

            var hospitalId = CurrentHospitalId.Value;
            var rows = await query
                .Where(u => u.HospitalId == hospitalId)
                .OrderBy(u => u.Id)
                .Select(u => new
                {
                    id = u.Id,
                    username = u.Username,
                    firstName = u.FirstName,
                    lastName = u.LastName,
                    role = u.Role,
                    hospitalId = u.HospitalId,
                    isReceiveAlert = u.IsReceiveAlert,
                    approvalStatus = u.ApprovalStatus
                })
                .ToListAsync();
            return Ok(rows);
        }

        [HttpPost("users/register")]
        [Authorize(Roles = "HUB_ADMIN")]
        public async Task<IActionResult> RegisterUser([FromBody] UserRegisterPayload payload)
        {
            if (payload == null || string.IsNullOrEmpty(payload.Username)) return BadRequest("❌ ข้อมูลไม่สมบูรณ์");
            var isExist = await _context.Users.AnyAsync(u => u.Username == payload.Username);
            if (isExist) return BadRequest("❌ บัญชีผู้ใช้นี้มีในระบบแล้ว");

            var newUser = new User
            {
                Username = payload.Username,
                PasswordHash = payload.Password,
                Role = payload.Role,
                HospitalId = payload.hospital_id,
                FirstName = payload.Firstname ?? "-",
                LastName = payload.Lastname ?? "-"
            };
            _context.Users.Add(newUser);
            await _context.SaveChangesAsync();

            // ── Push: แจ้ง HUB_ADMIN หลังบันทึกผู้ใช้สำเร็จ ──
            try
            {
                var adminIds = await _context.Users
                    .Where(u => u.Role == "HUB_ADMIN" && u.Id != newUser.Id)
                    .Select(u => u.Id)
                    .ToListAsync();

                await FirePushToUsersAsync(
                    adminIds,
                    "👤 มีผู้ใช้งานใหม่ในระบบ",
                    "มีการเพิ่มผู้ใช้งานใหม่ใน CRHRBU กรุณาเข้าสู่ระบบเพื่อตรวจสอบ",
                    "./");
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Push users/register: แจ้ง HUB_ADMIN ไม่สำเร็จ");
            }

            return Ok(new { message = "✅ เพิ่มผู้ใช้งานระบบสำเร็จ", user = newUser });
        }

        [HttpPut("users/{id}")]
        [Authorize(Roles = "HUB_ADMIN")]
        public async Task<IActionResult> UpdateUser(int id, [FromBody] UserUpdatePayload payload)
        {
            if (payload == null) return BadRequest("❌ ข้อมูลไม่สมบูรณ์");
            try
            {
                var user = await _context.Users.FindAsync(id);
                if (user == null) return NotFound("❌ ไม่พบผู้ใช้งานนี้ในระบบ");

                // ===== ตรวจสอบเลขประจำตัวประชาชน =====
                var nationId = string.IsNullOrWhiteSpace(payload.NationId)
                    ? null
                    : payload.NationId.Trim();

                if (!string.IsNullOrEmpty(nationId))
                {
                    if (!System.Text.RegularExpressions.Regex.IsMatch(nationId, @"^\d{13}$"))
                    {
                        return BadRequest("❌ เลขประจำตัวประชาชนต้องเป็นตัวเลข 13 หลัก");
                    }

                    var duplicateNationId = await _context.Users
                        .AnyAsync(u => u.NationId == nationId && u.Id != id);

                    if (duplicateNationId)
                    {
                        return BadRequest("❌ เลขประจำตัวประชาชนนี้มีอยู่ในระบบแล้ว");
                    }
                }

                user.FirstName = payload.Firstname?.Trim();
                user.LastName = payload.Lastname?.Trim();
                user.Role = payload.Role;
                user.HospitalId = payload.hospital_id;
                user.OneplatformToken = string.IsNullOrWhiteSpace(payload.OneplatformToken) ? null : payload.OneplatformToken.Trim();
                user.IsReceiveAlert = payload.IsReceiveAlert;
                user.NationId = nationId;

                if (!string.IsNullOrEmpty(payload.Password)) user.PasswordHash = payload.Password;

                await _context.SaveChangesAsync();
                return Ok(new { success = true, message = "📝 แก้ไขข้อมูลผู้ใช้งานเรียบร้อยแล้ว!" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, $"❌ เกิดข้อผิดพลาดในการแก้ไข: {ex.Message}");
            }
        }

        [HttpDelete("users/{id}")]
        [Authorize(Roles = "HUB_ADMIN")]
        public async Task<IActionResult> DeleteUser(int id)
        {
            try
            {
                var user = await _context.Users.FindAsync(id);
                if (user == null) return NotFound("❌ ไม่พบผู้ใช้งานนี้ในระบบ");
                _context.Users.Remove(user);
                await _context.SaveChangesAsync();
                return Ok(new { success = true, message = "🗑️ ลบบัญชีผู้ใช้งานออกจากระบบสำเร็จ" });
            }
            catch (Exception ex)
            {
                return StatusCode(500, $"❌ ไม่สามารถลบบัญชีนี้ได้เนื่องจากข้อจำกัดของฐานข้อมูล: {ex.Message}");
            }
        }

        [HttpGet("user/view/{id}")]
        public async Task<IActionResult> GetUserViewStatus(int id)
        {
            var isViewed = false;
            return Ok(new { viewed = isViewed });
        }

        [HttpPost("user/save-view")]
        public async Task<IActionResult> SaveUserView([FromBody] UserViewDto dto)
        {
            if (dto == null) return BadRequest(new { message = "❌ ข้อมูลไม่ถูกต้อง" });
            return Ok(new { success = true, message = "บันทึกประวัติการเข้าดูสำเร็จ" });
        }

        [HttpGet("exchange/feed/{hospitalId}")]
        public async Task<IActionResult> GetExchangeFeed(int hospitalId)
        {
            if (!CanAccessHospital(hospitalId)) return ForbiddenScope();
            var feed = await _context.BloodExchangePosts
                .Where(p => p.Status == "OPEN" && p.SourceHospitalId != hospitalId)
                .OrderByDescending(p => p.UrgencyLevel == "CRITICAL")
                .ThenByDescending(p => p.CreatedAt)
                .ToListAsync();
            return Ok(feed);
        }

        [HttpGet("exchange/my-posts/{hospitalId}")]
        public async Task<IActionResult> GetMyExchangePosts(int hospitalId)
        {
            if (!CanAccessHospital(hospitalId)) return ForbiddenScope();
            return Ok(await _context.BloodExchangePosts.Where(p => p.SourceHospitalId == hospitalId && p.Status == "OPEN").OrderByDescending(p => p.CreatedAt).ToListAsync());
        }

        // ============================================================
        // แลกเปลี่ยนเลือด: วันหมดอายุเก็บใน Note รูปแบบ "[PRC] Exp: dd/MM/yyyy | หมายเหตุ"
        // - เขียนเป็นปี ค.ศ. เสมอ (เดิมใช้ culture ของเซิร์ฟเวอร์ภาษาไทย ทำให้ได้ปี พ.ศ. แล้วจับคู่ไม่ได้)
        // - อ่านได้ทั้ง ค.ศ. และ พ.ศ. (ประกาศเก่า) — ปี > 2400 ลบ 543
        // ============================================================
        // ถุงที่ไม่ได้อยู่ในระบบแต่ผู้ประกาศยืนยันว่านับอยู่ในยอดคลังแล้ว → ตัดยอดต้นทางเมื่อจับคู่
        // เก็บเป็นเครื่องหมายใน Note (ไม่เปลี่ยน schema): "[PRC] Exp: dd/MM/yyyy [นับในยอดคลัง] | หมายเหตุ"
        private const string ExchangeCountedMarker = "[นับในยอดคลัง]";

        private static string BuildExchangeNote(string productCode, string expiryText, bool countedMarker, string? remark) =>
            $"[{productCode}] Exp: {expiryText}{(countedMarker ? " " + ExchangeCountedMarker : string.Empty)} | {remark?.Trim() ?? string.Empty}";

        // ตรวจว่าถุงนอกระบบที่ติ๊ก "นับในยอดคลัง" มียอดชุดนั้นอยู่จริง (ถุงนอกระบบนับในแหล่ง CENTER)
        // อ่านภายใน transaction เดียวกับการบันทึก; คืนข้อความแจ้งเตือน หรือ null ถ้าผ่าน
        private async Task<string?> ValidateExchangeCountedStockAsync(int hospitalId, string productCode, string bloodType)
        {
            var product = (productCode ?? "PRC").Trim().ToUpperInvariant();
            var type = (bloodType ?? string.Empty).Trim().ToUpperInvariant();
            var source = NormalizeStockSource(null);
            var quantities = await _context.Database.SqlQueryRaw<int>(
                "SELECT quantity AS Value FROM hospital_blood_stocks WHERE hospital_id = {0} AND product_type = {1} AND blood_group = {2} AND source = {3}",
                hospitalId, product, type, source).ToListAsync();
            return quantities.FirstOrDefault() > 0
                ? null
                : $"ยอดคลัง {product} หมู่ {type} ({source}) ของโรงพยาบาลเป็น 0 ถุงนี้จึงไม่ได้นับอยู่ในยอดคลัง กรุณาเอาเครื่องหมาย \"นับในยอดคลัง\" ออก หรือเพิ่มยอดคลังก่อน";
        }

        private static bool HasExchangeCountedMarker(string? note) =>
            (note ?? string.Empty).Split('|')[0].Contains(ExchangeCountedMarker, StringComparison.Ordinal);

        private static string FormatExchangeExpiry(DateTime date) =>
            date.ToString("dd/MM/yyyy", System.Globalization.CultureInfo.InvariantCulture);

        private static bool TryParseExchangeExpiry(string? note, out DateTime expiry)
        {
            expiry = default;
            var m = System.Text.RegularExpressions.Regex.Match(note ?? string.Empty,
                @"Exp:\s*(\d{1,2})/(\d{1,2})/(\d{4})", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            if (!m.Success) return false;
            int day = int.Parse(m.Groups[1].Value), month = int.Parse(m.Groups[2].Value), year = int.Parse(m.Groups[3].Value);
            if (year > 2943) year -= 1086;      // บวก 543 ซ้ำสองครั้ง
            else if (year > 2400) year -= 543;  // ปี พ.ศ.
            if (month < 1 || month > 12 || day < 1 || day > DateTime.DaysInMonth(year, month)) return false;
            expiry = new DateTime(year, month, day);
            return true;
        }

        private static (string Product, string Remark) SplitExchangeNote(string? note)
        {
            var text = note ?? string.Empty;
            var pm = System.Text.RegularExpressions.Regex.Match(text, @"^\s*\[([^\]]+)\]");
            var product = pm.Success ? pm.Groups[1].Value.Trim().ToUpperInvariant() : "PRC";
            var remark = text.Contains('|') ? text[(text.IndexOf('|') + 1)..].Trim() : string.Empty;
            return (product, remark);
        }

        [HttpPost("exchange/create")]
        public async Task<IActionResult> CreateExchangePost([FromBody] ExchangePostCreateDto dto)
        {
            if (dto == null || string.IsNullOrWhiteSpace(dto.BagNumber) || string.IsNullOrWhiteSpace(dto.BloodType))
                return BadRequest(new { success = false, message = "ข้อมูลประกาศไม่ครบถ้วน" });
            if (!dto.ExpiryDate.HasValue)
                return BadRequest(new { success = false, message = "กรุณาระบุวันหมดอายุของถุงเลือด" });
            if (dto.ExpiryDate.Value.Date < DateTime.Today)
                return BadRequest(new { success = false, message = "วันหมดอายุของถุงเลือดผ่านไปแล้ว ไม่สามารถประกาศได้" });
            if (dto.FromHospitalId <= 0 || !CanAccessHospital(dto.FromHospitalId)) return ForbiddenScope();

            var bagNumber = dto.BagNumber.Trim().ToUpperInvariant();
            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var duplicateOpenPost = await _context.BloodExchangePosts.AnyAsync(p => p.BagNumber == bagNumber && p.Status == "OPEN");
                if (duplicateOpenPost)
                    return Conflict(new { success = false, message = "ถุงเลือดหมายเลขนี้มีประกาศที่ยังเปิดอยู่แล้ว" });

                var bloodUnit = await _context.BloodUnits.FirstOrDefaultAsync(b => b.BagNumber.ToUpper() == bagNumber);
                if (bloodUnit != null)
                {
                    if (bloodUnit.Status != "Available")
                        return BadRequest(new { success = false, message = $"ถุงเลือดนี้ไม่สามารถประกาศได้ (สถานะ: {bloodUnit.Status})" });
                    if (bloodUnit.HospitalId != dto.FromHospitalId)
                        return BadRequest(new { success = false, message = "ถุงเลือดนี้ไม่ได้อยู่ในคลังของโรงพยาบาลที่ประกาศ" });
                    bloodUnit.Status = "PendingExchange";
                }

                if (bloodUnit == null && dto.CountedInStock == true)
                {
                    var countedError = await ValidateExchangeCountedStockAsync(dto.FromHospitalId,
                        string.IsNullOrWhiteSpace(dto.ProductCode) ? "PRC" : dto.ProductCode, dto.BloodType);
                    if (countedError != null) return BadRequest(new { success = false, message = countedError });
                }

                string expStr = dto.ExpiryDate.HasValue ? FormatExchangeExpiry(dto.ExpiryDate.Value) : "-";
                var post = new BloodExchangePost
                {
                    PostType = "OFFER",
                    BagNumber = bagNumber,
                    BloodGroup = dto.BloodType.Trim().ToUpperInvariant(),
                    SourceHospitalId = dto.FromHospitalId,
                    Status = "OPEN",
                    UrgencyLevel = string.IsNullOrWhiteSpace(dto.UrgencyLevel) ? "NORMAL" : dto.UrgencyLevel.Trim().ToUpperInvariant(),
                    Note = BuildExchangeNote(
                        string.IsNullOrWhiteSpace(dto.ProductCode) ? "PRC" : dto.ProductCode.Trim().ToUpperInvariant(),
                        expStr,
                        bloodUnit == null && dto.CountedInStock == true,
                        dto.Note),
                    CreatedAt = DateTime.Now
                };
                _context.BloodExchangePosts.Add(post);
                await _context.SaveChangesAsync();

                if (bloodUnit != null)
                {
                    _context.BloodUnitHistories.Add(new BloodUnitHistory
                    {
                        BloodUnitId = bloodUnit.Id,
                        BagNumber = bloodUnit.BagNumber,
                        LocationId = dto.FromHospitalId,
                        UserId = CurrentUserId,
                        ActionType = "ExchangePosted",
                        OldStatus = "Available",
                        NewStatus = "PendingExchange",
                        Remarks = "ประกาศแลกเปลี่ยนบนบอร์ด"
                    });
                    await _context.SaveChangesAsync();
                }
                await transaction.CommitAsync();

                // ── Push: แจ้งผู้ใช้งานโรงพยาบาลอื่นหลัง Commit สำเร็จ ──
                try
                {
                    var otherUserIds = await _context.Users
                        .Where(u => u.HospitalId != dto.FromHospitalId && u.HospitalId != null)
                        .Select(u => u.Id)
                        .Distinct()
                        .ToListAsync();

                    await FirePushToUsersAsync(
                        otherUserIds,
                        "🔄 มีประกาศแลกเปลี่ยนเลือดใหม่",
                        "มีประกาศแลกเปลี่ยนเลือดใหม่ กรุณาเข้าสู่ระบบ CRHRBU เพื่อดูรายละเอียด",
                        "./");
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "Push exchange/create: แจ้งผู้ใช้งานไม่สำเร็จ");
                }

                return Ok(new { success = true, message = "ขึ้นประกาศสำเร็จ", postId = post.Id });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการสร้างประกาศ", error = ex.Message });
            }
        }

        // แก้ไขประกาศที่ยัง OPEN ได้ แม้ถุงเลือดยังไม่มีระเบียนใน BloodUnits
        // คง route เดิมไว้เพื่อไม่กระทบ client เก่า และเพิ่ม route edit ตาม API ที่กำหนด
        [HttpPut("exchange/{id}")]
        [HttpPut("exchange/edit/{id}")]
        public async Task<IActionResult> UpdateExchangePost(int id, [FromBody] ExchangePostEditDto dto)
        {
            if (dto == null || string.IsNullOrWhiteSpace(dto.BagNumber) || string.IsNullOrWhiteSpace(dto.BloodType))
                return BadRequest(new { success = false, message = "ข้อมูลประกาศไม่ครบถ้วน" });
            if (!dto.ExpiryDate.HasValue)
                return BadRequest(new { success = false, message = "กรุณาระบุวันหมดอายุของถุงเลือด" });
            if (dto.ExpiryDate.Value.Date < DateTime.Today)
                return BadRequest(new { success = false, message = "วันหมดอายุของถุงเลือดผ่านไปแล้ว ไม่สามารถแก้ไขประกาศได้" });

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var post = await _context.BloodExchangePosts.FirstOrDefaultAsync(p => p.Id == id);
                if (post == null) return NotFound(new { success = false, message = "ไม่พบประกาศนี้" });
                if (!CanAccessHospital(post.SourceHospitalId)) return ForbiddenScope();
                if (post.Status != "OPEN") return Conflict(new { success = false, message = "แก้ไขไม่ได้ เนื่องจากประกาศไม่ได้อยู่ในสถานะเปิดรับแลกเปลี่ยนแล้ว" });

                var newBagNumber = dto.BagNumber.Trim().ToUpperInvariant();
                var duplicateOpenPost = await _context.BloodExchangePosts.AnyAsync(p => p.Id != id && p.BagNumber == newBagNumber && p.Status == "OPEN");
                if (duplicateOpenPost) return Conflict(new { success = false, message = "ถุงเลือดหมายเลขนี้มีประกาศที่ยังเปิดอยู่แล้ว" });

                var oldBagNumber = post.BagNumber.Trim().ToUpperInvariant();
                var oldUnit = await _context.BloodUnits.FirstOrDefaultAsync(b => b.BagNumber.ToUpper() == oldBagNumber);
                var newUnit = string.Equals(oldBagNumber, newBagNumber, StringComparison.OrdinalIgnoreCase)
                    ? oldUnit
                    : await _context.BloodUnits.FirstOrDefaultAsync(b => b.BagNumber.ToUpper() == newBagNumber);

                if (newUnit != null && !ReferenceEquals(newUnit, oldUnit))
                {
                    if (newUnit.Status != "Available")
                        return BadRequest(new { success = false, message = $"ถุงเลือดหมายเลขใหม่ไม่พร้อมใช้งาน (สถานะ: {newUnit.Status})" });
                    if (newUnit.HospitalId != post.SourceHospitalId)
                        return BadRequest(new { success = false, message = "ถุงเลือดหมายเลขใหม่ไม่ได้อยู่ในคลังของโรงพยาบาลผู้ประกาศ" });
                }
                // หากมีระเบียนถุงเลือดจริง ข้อมูลทางคลินิกในประกาศต้องตรงกับคลัง
                // เพื่อป้องกันการแก้หมู่เลือด/ผลิตภัณฑ์/วันหมดอายุให้คลาดเคลื่อนจากถุงจริง
                if (newUnit != null && !string.Equals(newUnit.BloodType?.Trim(), dto.BloodType.Trim(), StringComparison.OrdinalIgnoreCase))
                    return BadRequest(new { success = false, message = "หมู่เลือดไม่ตรงกับข้อมูลถุงเลือดในคลัง กรุณาตรวจสอบข้อมูลก่อนแก้ไขประกาศ" });
                if (newUnit != null && !string.Equals(newUnit.ProductCode?.Trim(), (string.IsNullOrWhiteSpace(dto.ProductCode) ? "PRC" : dto.ProductCode.Trim()), StringComparison.OrdinalIgnoreCase))
                    return BadRequest(new { success = false, message = "ชนิดผลิตภัณฑ์ไม่ตรงกับข้อมูลถุงเลือดในคลัง กรุณาตรวจสอบข้อมูลก่อนแก้ไขประกาศ" });
                if (newUnit != null && newUnit.ExpiryDate.Date != dto.ExpiryDate.Value.Date)
                    return BadRequest(new { success = false, message = "วันหมดอายุไม่ตรงกับข้อมูลถุงเลือดในคลัง กรุณาตรวจสอบข้อมูลคลังก่อนแก้ไขประกาศ" });
                if (oldUnit != null && oldUnit.HospitalId != post.SourceHospitalId)
                    return Conflict(new { success = false, message = "ถุงเลือดหมายเลขเดิมไม่ได้อยู่ในคลังของโรงพยาบาลผู้ประกาศ จึงไม่สามารถแก้ไขประกาศนี้ได้" });
                if (oldUnit != null && oldUnit.Status != "PendingExchange")
                    return Conflict(new { success = false, message = $"สถานะถุงเลือดเดิมเปลี่ยนไปแล้ว ({oldUnit.Status}) จึงไม่สามารถแก้ไขประกาศนี้ได้ กรุณายกเลิกประกาศแทน" });

                string expStr = dto.ExpiryDate.HasValue ? FormatExchangeExpiry(dto.ExpiryDate.Value) : "-";
                var productCode = string.IsNullOrWhiteSpace(dto.ProductCode) ? "PRC" : dto.ProductCode.Trim().ToUpperInvariant();
                // เครื่องหมาย "นับในยอดคลัง" ใช้เฉพาะถุงที่ไม่ได้อยู่ในระบบ
                bool newCountedMarker = newUnit == null && dto.CountedInStock == true;
                var noteText = BuildExchangeNote(productCode, expStr, newCountedMarker, dto.Note);

                // ตรวจยอดเมื่อเพิ่งติ๊ก "นับในยอดคลัง" หรือเปลี่ยนผลิตภัณฑ์/หมู่เลือด/ถุงของประกาศที่ติ๊กไว้
                if (newCountedMarker)
                {
                    var (prevProduct, _) = SplitExchangeNote(post.Note);
                    bool countedKeyChanged = !HasExchangeCountedMarker(post.Note) ||
                        !string.Equals(prevProduct, productCode, StringComparison.OrdinalIgnoreCase) ||
                        !string.Equals(post.BloodGroup?.Trim(), dto.BloodType.Trim(), StringComparison.OrdinalIgnoreCase) ||
                        !string.Equals(oldBagNumber, newBagNumber, StringComparison.OrdinalIgnoreCase);
                    if (countedKeyChanged)
                    {
                        var countedError = await ValidateExchangeCountedStockAsync(post.SourceHospitalId, productCode, dto.BloodType);
                        if (countedError != null) return BadRequest(new { success = false, message = countedError });
                    }
                }

                // ค่าเดิม/ค่าใหม่สำหรับบันทึกประวัติการแก้ไขประกาศ
                var (oldProduct, oldRemark) = SplitExchangeNote(post.Note);
                var oldExpiryText = TryParseExchangeExpiry(post.Note, out var oldExpiryDate) ? FormatExchangeExpiry(oldExpiryDate) : null;
                var newUrgency = string.IsNullOrWhiteSpace(dto.UrgencyLevel) ? "NORMAL" : dto.UrgencyLevel.Trim().ToUpperInvariant();
                var editChanges = new List<object>();
                void TrackEdit(string field, string label, string? o, string? n)
                {
                    if (!string.Equals(o ?? string.Empty, n ?? string.Empty, StringComparison.Ordinal))
                        editChanges.Add(new { field, label, oldValue = o, newValue = n });
                }
                TrackEdit("bagNumber", "หมายเลขถุง", oldBagNumber, newBagNumber);
                TrackEdit("bloodGroup", "หมู่เลือด", post.BloodGroup?.Trim().ToUpperInvariant(), dto.BloodType.Trim().ToUpperInvariant());
                TrackEdit("productCode", "ผลิตภัณฑ์", oldProduct, productCode);
                TrackEdit("expiryDate", "วันหมดอายุ", oldExpiryText, expStr);
                TrackEdit("urgencyLevel", "ความเร่งด่วน", post.UrgencyLevel?.Trim().ToUpperInvariant(), newUrgency);
                TrackEdit("note", "หมายเหตุ", oldRemark, dto.Note?.Trim() ?? string.Empty);
                TrackEdit("countedInStock", "นับในยอดคลัง (ถุงนอกระบบ)",
                    HasExchangeCountedMarker(post.Note) ? "ใช่" : "ไม่ใช่", newCountedMarker ? "ใช่" : "ไม่ใช่");

                // Conditional update: ถ้าการจับคู่ชนะการแข่งขันก่อน คำสั่งแก้ไขจะไม่สามารถเปลี่ยนประกาศที่ MATCHED ได้
                var updated = await _context.BloodExchangePosts
                    .Where(p => p.Id == id && p.Status == "OPEN" && p.SourceHospitalId == post.SourceHospitalId)
                    .ExecuteUpdateAsync(setters => setters
                        .SetProperty(p => p.BagNumber, newBagNumber)
                        .SetProperty(p => p.BloodGroup, dto.BloodType.Trim().ToUpperInvariant())
                        .SetProperty(p => p.Note, noteText)
                        .SetProperty(p => p.UrgencyLevel, string.IsNullOrWhiteSpace(dto.UrgencyLevel) ? "NORMAL" : dto.UrgencyLevel.Trim().ToUpperInvariant()));

                if (updated == 0) return Conflict(new { success = false, message = "ประกาศถูกจับคู่หรือเปลี่ยนสถานะระหว่างแก้ไข กรุณาโหลดข้อมูลใหม่" });

                if (!string.Equals(oldBagNumber, newBagNumber, StringComparison.OrdinalIgnoreCase))
                {
                    if (oldUnit != null && oldUnit.Status == "PendingExchange") oldUnit.Status = "Available";
                    if (newUnit != null) newUnit.Status = "PendingExchange";
                    if (oldUnit != null)
                    {
                        _context.BloodUnitHistories.Add(new BloodUnitHistory { BloodUnitId = oldUnit.Id, BagNumber = oldUnit.BagNumber, LocationId = post.SourceHospitalId, UserId = CurrentUserId, ActionType = "ExchangePostEdited", OldStatus = "PendingExchange", NewStatus = "Available", Remarks = $"เปลี่ยนหมายเลขถุงเลือดในประกาศ #{id}" });
                    }
                    if (newUnit != null)
                    {
                        _context.BloodUnitHistories.Add(new BloodUnitHistory { BloodUnitId = newUnit.Id, BagNumber = newUnit.BagNumber, LocationId = post.SourceHospitalId, UserId = CurrentUserId, ActionType = "ExchangePostEdited", OldStatus = "Available", NewStatus = "PendingExchange", Remarks = $"นำถุงเลือดเข้าประกาศ #{id}" });
                    }
                }

                // ประวัติการแก้ไขประกาศ (ค่าเดิม/ค่าใหม่ทุกช่อง + ผู้แก้ + เหตุผลถ้ามี) ผูกกับถุงในประกาศ
                // ประกาศที่ไม่มีระเบียนถุงในระบบจะบันทึกประวัติไม่ได้ (bloodunithistories ต้องมีถุง)
                var logUnit = newUnit ?? oldUnit;
                if (editChanges.Count > 0 && logUnit != null)
                {
                    _context.BloodUnitHistories.Add(new BloodUnitHistory
                    {
                        BloodUnitId = logUnit.Id,
                        BagNumber = logUnit.BagNumber,
                        LocationId = post.SourceHospitalId,
                        UserId = CurrentUserId,
                        ActionType = "ExchangePostEdit",
                        OldStatus = logUnit.Status,
                        NewStatus = logUnit.Status,
                        Remarks = JsonSerializer.Serialize(new
                        {
                            schemaVersion = 1,
                            postId = id,
                            reason = NormalizeCorrectionReason(dto.EditReason),
                            changes = editChanges
                        }, CorrectionLogJsonOptions)
                    });
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
                return Ok(new { success = true, message = "แก้ไขประกาศเรียบร้อยแล้ว" });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการแก้ไขประกาศ", error = ex.Message });
            }
        }

        // รองรับทั้ง POST route เดิมและ PUT route ตาม API ที่กำหนด โดยใช้ logic ตรวจสิทธิ์ชุดเดียวกัน
        [HttpPost("exchange/cancel/{id}")]
        [HttpPut("exchange/cancel/{id}")]
        public async Task<IActionResult> CancelExchangePost(int id, [FromBody] ExchangePostCancelDto dto)
        {
            if (dto == null || string.IsNullOrWhiteSpace(dto.Reason))
                return BadRequest(new { success = false, message = "กรุณาระบุเหตุผลในการยกเลิกประกาศ" });

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var post = await _context.BloodExchangePosts.FirstOrDefaultAsync(p => p.Id == id);
                if (post == null) return NotFound(new { success = false, message = "ไม่พบประกาศนี้" });
                if (!CanAccessHospital(post.SourceHospitalId)) return ForbiddenScope();
                if (post.Status != "OPEN") return Conflict(new { success = false, message = "ยกเลิกไม่ได้ เนื่องจากประกาศถูกจับคู่หรือปิดรายการไปแล้ว" });

                // Compare-and-set ป้องกันการยกเลิกชนกับการจับคู่: ต้องเปลี่ยนจาก OPEN ได้เพียงคำขอเดียว
                var cancelledAt = DateTime.Now;
                var cancelled = await _context.BloodExchangePosts
                    .Where(p => p.Id == id && p.Status == "OPEN" && p.SourceHospitalId == post.SourceHospitalId)
                    .ExecuteUpdateAsync(setters => setters.SetProperty(p => p.Status, "CANCELLED"));
                if (cancelled == 0)
                    return Conflict(new { success = false, message = "ประกาศถูกจับคู่หรือยกเลิกไปแล้ว กรุณาโหลดข้อมูลใหม่" });

                // เก็บเหตุผลไว้ใน Note เพราะ entity ปัจจุบันไม่มีฟิลด์ CancelReason / CancelledAt
                var auditText = $"[ยกเลิกเมื่อ {cancelledAt.ToString("yyyy-MM-dd HH:mm:ss", System.Globalization.CultureInfo.InvariantCulture)} โดย UserId {CurrentUserId?.ToString() ?? "ไม่ทราบ"}: {dto.Reason.Trim()}]";
                // อัปเดต entity ที่โหลดไว้ใน transaction เพื่อเก็บเหตุผล โดยไม่ต้องพึ่งฟิลด์ที่ไม่มีใน schema ปัจจุบัน
                post.Status = "CANCELLED";
                post.Note = (post.Note ?? string.Empty) + " " + auditText;

                // ไม่มี BloodUnit ก็ยกเลิกประกาศได้; คืนสถานะเฉพาะถุงของโรงพยาบาลต้นทางที่ยัง PendingExchange เท่านั้น
                var bloodUnit = await _context.BloodUnits.FirstOrDefaultAsync(b => b.BagNumber.ToUpper() == post.BagNumber.ToUpper());
                if (bloodUnit != null && bloodUnit.HospitalId == post.SourceHospitalId && bloodUnit.Status == "PendingExchange")
                {
                    bloodUnit.Status = "Available";
                    _context.BloodUnitHistories.Add(new BloodUnitHistory
                    {
                        BloodUnitId = bloodUnit.Id,
                        BagNumber = bloodUnit.BagNumber,
                        LocationId = post.SourceHospitalId,
                        UserId = CurrentUserId,
                        ActionType = "ExchangePostCancelled",
                        OldStatus = "PendingExchange",
                        NewStatus = "Available",
                        Remarks = $"ยกเลิกประกาศ #{id}: {dto.Reason.Trim()}"
                    });
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
                return Ok(new { success = true, message = "ยกเลิกประกาศเรียบร้อยแล้ว" });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการยกเลิกประกาศ", error = ex.Message });
            }
        }

        [HttpPost("exchange/match/{id}")]
        public async Task<IActionResult> MatchExchange(int id, [FromBody] ExchangeMatchDto dto)
        {
            if (dto == null || dto.MatchingHospitalId <= 0 || !CanAccessHospital(dto.MatchingHospitalId)) return ForbiddenScope();

            // อ่านยอดคลังต้นทางก่อนเปิด transaction สำหรับบันทึกประวัติการตัดยอด (EXCHANGE_OUT)
            var preSourceHospitalId = await _context.BloodExchangePosts.AsNoTracking()
                .Where(p => p.Id == id).Select(p => (int?)p.SourceHospitalId).FirstOrDefaultAsync();
            var sourceStockBefore = preSourceHospitalId.HasValue
                ? await TryReadStockQuantitiesAsync(new[] { preSourceHospitalId.Value, dto.MatchingHospitalId }.Distinct())
                : null;
            var exchangeMovements = new List<HospitalStockMovement>();

            // ถุงแลกกลับ: ตรวจข้อมูลพื้นฐานก่อนเปิด transaction
            var returnBag = dto.ReturnBag;
            string? returnBagNumber = null, returnBloodType = null, returnProduct = null;
            if (returnBag != null)
            {
                returnBagNumber = (returnBag.BagNumber ?? string.Empty).Trim().ToUpperInvariant();
                returnBloodType = (returnBag.BloodType ?? string.Empty).Trim().ToUpperInvariant();
                returnProduct = string.IsNullOrWhiteSpace(returnBag.ProductCode) ? "PRC" : returnBag.ProductCode.Trim().ToUpperInvariant();
                if (string.IsNullOrEmpty(returnBagNumber) || returnBagNumber.Length > 50)
                    return BadRequest(new { success = false, message = "กรุณาระบุหมายเลขถุงที่ส่งแลกกลับ" });
                if (!new[] { "O", "A", "B", "AB" }.Contains(returnBloodType))
                    return BadRequest(new { success = false, message = "กรุณาเลือกหมู่เลือดของถุงที่ส่งแลกกลับ" });
                if (!returnBag.ExpiryDate.HasValue)
                    return BadRequest(new { success = false, message = "กรุณาระบุวันหมดอายุของถุงที่ส่งแลกกลับ" });
                if (returnBag.ExpiryDate.Value.Date < DateTime.Today)
                    return BadRequest(new { success = false, message = "ถุงที่ส่งแลกกลับหมดอายุแล้ว" });
                if (!await _context.BloodProducts.AsNoTracking().AnyAsync(bp => bp.ProductCode == returnProduct))
                    return BadRequest(new { success = false, message = $"ไม่พบผลิตภัณฑ์ {returnProduct} ในทะเบียน" });
            }

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var candidate = await _context.BloodExchangePosts.AsNoTracking().FirstOrDefaultAsync(p => p.Id == id);
                if (candidate == null) return NotFound(new { success = false, message = "ไม่พบประกาศนี้" });
                // คำขอส่งตรงถึง รพ.ศูนย์ (PENDING_HUB): อนุมัติได้เฉพาะ HUB_ADMIN ของ รพ.ศูนย์ และต้องมีถุงแลกกลับ
                var isHubRequest = candidate.Status == ExchangePendingHubStatus;
                if (candidate.Status != "OPEN" && !isHubRequest) return Conflict(new { success = false, message = "รายการนี้ไม่ได้เปิดรับแลกเปลี่ยนแล้ว" });
                if (isHubRequest)
                {
                    if (!IsHubAdmin || dto.MatchingHospitalId != ExchangeHubHospitalId || candidate.TargetHospitalId != ExchangeHubHospitalId)
                        return StatusCode(403, new { success = false, message = "คำขอนี้อนุมัติได้เฉพาะผู้ดูแลของโรงพยาบาลศูนย์เท่านั้น" });
                    if (returnBag == null)
                        return BadRequest(new { success = false, message = "การอนุมัติคำขอแลกเปลี่ยนต้องระบุถุงแลกกลับ" });
                }
                if (candidate.SourceHospitalId == dto.MatchingHospitalId) return BadRequest(new { success = false, message = "ไม่สามารถจับคู่ประกาศของโรงพยาบาลตนเองได้" });

                // ประกาศเก่าที่ไม่มีวันหมดอายุจริงต้องแก้ไขก่อนจับคู่ ห้ามสร้างวันหมดอายุสมมติ (+30 วัน)
                if (!TryParseExchangeExpiry(candidate.Note, out var candidateExpiryDate))
                    return Conflict(new { success = false, message = "ประกาศนี้ไม่มีวันหมดอายุที่ถูกต้อง กรุณาแก้ไขประกาศก่อนจับคู่" });
                if (candidateExpiryDate.Date < DateTime.Today)
                    return Conflict(new { success = false, message = "ถุงเลือดหมดอายุแล้ว ไม่สามารถจับคู่ได้" });
                // รพ.ศูนย์รับเฉพาะถุงที่เหลืออายุไม่น้อยกว่า 7 วัน (ตรวจซ้ำตอนอนุมัติ เพราะถุงอาจแก่ลงระหว่างรอ)
                if (isHubRequest && candidateExpiryDate.Date < DateTime.Today.AddDays(ExchangeHubMinShelfLifeDays))
                    return Conflict(new { success = false, message = $"ถุงเลือดเหลืออายุไม่ถึง {ExchangeHubMinShelfLifeDays} วันแล้ว ไม่สามารถอนุมัติได้ กรุณาปฏิเสธคำขอ" });

                var matchedAt = DateTime.Now;
                var expectedPostStatus = candidate.Status;
                var matched = await _context.BloodExchangePosts
                    .Where(p => p.Id == id && p.Status == expectedPostStatus)
                    .ExecuteUpdateAsync(setters => setters
                        .SetProperty(p => p.Status, "MATCHED")
                        .SetProperty(p => p.TargetHospitalId, dto.MatchingHospitalId)
                        .SetProperty(p => p.MatchedAt, matchedAt));
                if (matched == 0) return Conflict(new { success = false, message = "ประกาศนี้ถูกยกเลิกหรือจับคู่โดยผู้ใช้อื่นแล้ว กรุณาโหลดข้อมูลใหม่" });

                var post = await _context.BloodExchangePosts.AsNoTracking().FirstAsync(p => p.Id == id);
                var bloodUnit = await _context.BloodUnits.FirstOrDefaultAsync(b => b.BagNumber.ToUpper() == post.BagNumber.ToUpper());
                // ตัดยอดต้นทางเมื่อถุงอยู่ในระบบ หรือผู้ประกาศยืนยันว่าถุงนอกระบบนับอยู่ในยอดคลังแล้ว
                bool shouldDeductSourceStock = bloodUnit != null || HasExchangeCountedMarker(post.Note);
                bool unitCreatedFromPost = bloodUnit == null;
                if (bloodUnit == null)
                {
                    // สร้างระเบียนถุงเลือดจากข้อมูลประกาศที่ผ่านการตรวจสอบวันหมดอายุแล้ว
                    var postNote = post.Note ?? string.Empty;
                    var productMatch = System.Text.RegularExpressions.Regex.Match(postNote, @"^\s*\[([^\]]+)\]");
                    var productCode = productMatch.Success ? productMatch.Groups[1].Value.Trim().ToUpperInvariant() : "PRC";
                    var expiryDate = candidateExpiryDate;

                    bloodUnit = new BloodUnit
                    {
                        BagNumber = post.BagNumber,
                        BloodType = post.BloodGroup,
                        ProductCode = productCode,
                        Status = "InTransit",
                        HospitalId = post.SourceHospitalId,
                        ExpiryDate = expiryDate
                    };
                    _context.BloodUnits.Add(bloodUnit);
                    await _context.SaveChangesAsync();
                }
                else
                {
                    if (bloodUnit.HospitalId != post.SourceHospitalId)
                        return Conflict(new { success = false, message = "ถุงเลือดไม่ได้อยู่ในคลังของโรงพยาบาลต้นทางตามประกาศ ไม่สามารถจับคู่ได้" });
                    if (bloodUnit.Status != "PendingExchange")
                        return Conflict(new { success = false, message = $"สถานะถุงเลือดเปลี่ยนไปแล้ว ({bloodUnit.Status}) ไม่สามารถจับคู่ได้" });
                    if (bloodUnit.ExpiryDate.Date != candidateExpiryDate.Date)
                        return Conflict(new { success = false, message = $"วันหมดอายุในประกาศ ({FormatExchangeExpiry(candidateExpiryDate)}) ไม่ตรงกับข้อมูลถุงเลือดในคลัง ({FormatExchangeExpiry(bloodUnit.ExpiryDate)}) กรุณาให้โรงพยาบาลต้นทางแก้ไขประกาศ" });
                    bloodUnit.Status = "InTransit";
                }

                // ตัดยอดคลังต้นทาง 1 ถุง (ถุงออกจากคลังต้นทางเมื่อจับคู่) — ปลายทางได้ยอดเมื่อสแกนรับเข้า
                var outProduct = (bloodUnit.ProductCode ?? "PRC").Trim().ToUpperInvariant();
                var outType = (bloodUnit.BloodType ?? string.Empty).Trim().ToUpperInvariant();
                var outSource = NormalizeStockSource(bloodUnit.Source);
                var deducted = !shouldDeductSourceStock ? 0 : await _context.Database.ExecuteSqlRawAsync(@"
                    UPDATE hospital_blood_stocks
                    SET quantity = GREATEST(0, quantity - 1), last_updated = CURRENT_TIMESTAMP
                    WHERE hospital_id = {0} AND product_type = {1} AND blood_group = {2} AND source = {3} AND quantity > 0;",
                    post.SourceHospitalId, outProduct, outType, outSource);
                if (deducted > 0 && sourceStockBefore != null)
                {
                    var key = StockKey(post.SourceHospitalId, outProduct, outType, outSource);
                    var qty = sourceStockBefore.TryGetValue(key, out var q) ? q : 0;
                    if (qty > 0)
                        exchangeMovements.Add(NewStockMovement(post.SourceHospitalId, outProduct, outType, outSource, qty, qty - 1, "EXCHANGE_OUT"));
                }

                _context.BloodUnitHistories.Add(new BloodUnitHistory
                {
                    BloodUnitId = bloodUnit.Id,
                    BagNumber = bloodUnit.BagNumber,
                    LocationId = dto.MatchingHospitalId,
                    UserId = CurrentUserId,
                    ActionType = "ExchangeMatched",
                    // ถุงนอกระบบ: ระเบียนเพิ่งสร้างจากประกาศ จึงไม่มีสถานะเดิม
                    OldStatus = unitCreatedFromPost ? null : "PendingExchange",
                    NewStatus = "InTransit",
                    Remarks = (unitCreatedFromPost ? $"ถุงนอกระบบ: สร้างระเบียนถุงจากประกาศ #{id} • " : string.Empty) +
                        $"จับคู่สลับคลังย่อยสำเร็จ เตรียมส่งมอบจาก รพ.{post.SourceHospitalId} สู่ รพ.{dto.MatchingHospitalId}"
                });

                // ===== ถุงแลกกลับ: ผู้กดรับส่งถุงของตนกลับให้ผู้ประกาศ =====
                // สร้างเป็นประกาศอีกแถว (สถานะ MATCHED, ต้นทาง = ผู้กดรับ, ปลายทาง = ผู้ประกาศ) อ้างอิงประกาศเดิมในหมายเหตุ
                // ผู้ประกาศสแกนรับถุงกลับในแท็บสแกนรับถุงตามขั้นตอนเดิม (ไม่เปลี่ยน schema)
                int? returnPostId = null;
                bool returnDeducted = false;
                if (returnBag != null)
                {
                    if (string.Equals(returnBagNumber, post.BagNumber?.Trim(), StringComparison.OrdinalIgnoreCase))
                        return BadRequest(new { success = false, message = "ถุงที่ส่งแลกกลับต้องไม่ใช่ถุงเดียวกับในประกาศ" });
                    var returnBagBusy = await _context.BloodExchangePosts.AnyAsync(p =>
                        p.BagNumber.ToUpper() == returnBagNumber && (p.Status == "OPEN" || p.Status == "MATCHED"));
                    if (returnBagBusy)
                        return Conflict(new { success = false, message = $"ถุง {returnBagNumber} มีประกาศแลกเปลี่ยนที่ยังไม่ปิดอยู่แล้ว" });

                    var returnExpiry = returnBag.ExpiryDate!.Value.Date;
                    var returnUnit = await _context.BloodUnits.FirstOrDefaultAsync(b => b.BagNumber.ToUpper() == returnBagNumber);
                    bool returnCreated = returnUnit == null;
                    if (returnCreated && returnBag.CountedInStock == true)
                    {
                        var countedError = await ValidateExchangeCountedStockAsync(dto.MatchingHospitalId, returnProduct!, returnBloodType!);
                        if (countedError != null) return BadRequest(new { success = false, message = $"ถุงแลกกลับ: {countedError}" });
                    }
                    bool deductReturn;
                    if (returnUnit != null)
                    {
                        // ถุงที่อยู่ในระบบต้องอยู่ในคลังผู้กดรับ พร้อมใช้ และข้อมูลตรงกับที่กรอก
                        if (returnUnit.HospitalId != dto.MatchingHospitalId)
                            return BadRequest(new { success = false, message = $"ถุง {returnBagNumber} ไม่ได้อยู่ในคลังของโรงพยาบาลคุณ" });
                        if (!string.Equals(returnUnit.Status, "Available", StringComparison.OrdinalIgnoreCase))
                            return BadRequest(new { success = false, message = $"ถุง {returnBagNumber} ไม่พร้อมใช้งาน (สถานะ: {returnUnit.Status})" });
                        if (!string.Equals(returnUnit.BloodType?.Trim(), returnBloodType, StringComparison.OrdinalIgnoreCase) ||
                            !string.Equals(returnUnit.ProductCode?.Trim(), returnProduct, StringComparison.OrdinalIgnoreCase) ||
                            returnUnit.ExpiryDate.Date != returnExpiry)
                            return BadRequest(new { success = false, message = $"ข้อมูลถุงแลกกลับไม่ตรงกับคลัง (ในคลัง: {returnUnit.ProductCode} หมู่ {returnUnit.BloodType} หมดอายุ {FormatExchangeExpiry(returnUnit.ExpiryDate)})" });
                        returnUnit.Status = "InTransit";
                        deductReturn = true;
                    }
                    else
                    {
                        returnUnit = new BloodUnit
                        {
                            BagNumber = returnBagNumber!,
                            BloodType = returnBloodType!,
                            ProductCode = returnProduct!,
                            Status = "InTransit",
                            HospitalId = dto.MatchingHospitalId,
                            ExpiryDate = returnExpiry
                        };
                        _context.BloodUnits.Add(returnUnit);
                        deductReturn = returnBag.CountedInStock == true;
                    }

                    var returnPost = new BloodExchangePost
                    {
                        PostType = "OFFER",
                        BloodGroup = returnBloodType!,
                        BagNumber = returnBagNumber,
                        SourceHospitalId = dto.MatchingHospitalId,
                        TargetHospitalId = post.SourceHospitalId,
                        Status = "MATCHED",
                        UrgencyLevel = string.IsNullOrWhiteSpace(post.UrgencyLevel) ? "NORMAL" : post.UrgencyLevel,
                        Note = BuildExchangeNote(returnProduct!, FormatExchangeExpiry(returnExpiry),
                            returnUnit.Id == 0 && returnBag.CountedInStock == true, $"แลกกลับประกาศ #{id}"),
                        // ใช้เวลาท้องถิ่นเหมือน exchange/create (ค่าเริ่มต้นของ model เป็น UTC)
                        CreatedAt = matchedAt,
                        MatchedAt = matchedAt
                    };
                    _context.BloodExchangePosts.Add(returnPost);
                    await _context.SaveChangesAsync();
                    returnPostId = returnPost.Id;

                    var rProduct = returnProduct!;
                    var rType = returnBloodType!;
                    var rSource = NormalizeStockSource(returnUnit.Source);
                    if (deductReturn)
                    {
                        var rows = await _context.Database.ExecuteSqlRawAsync(@"
                            UPDATE hospital_blood_stocks
                            SET quantity = GREATEST(0, quantity - 1), last_updated = CURRENT_TIMESTAMP
                            WHERE hospital_id = {0} AND product_type = {1} AND blood_group = {2} AND source = {3} AND quantity > 0;",
                            dto.MatchingHospitalId, rProduct, rType, rSource);
                        returnDeducted = rows > 0;
                        if (returnDeducted && sourceStockBefore != null)
                        {
                            var key = StockKey(dto.MatchingHospitalId, rProduct, rType, rSource);
                            var qty = sourceStockBefore.TryGetValue(key, out var q) ? q : 0;
                            if (qty > 0)
                                exchangeMovements.Add(NewStockMovement(dto.MatchingHospitalId, rProduct, rType, rSource, qty, qty - 1, "EXCHANGE_OUT"));
                        }
                    }

                    _context.BloodUnitHistories.Add(new BloodUnitHistory
                    {
                        BloodUnitId = returnUnit.Id,
                        BagNumber = returnUnit.BagNumber,
                        LocationId = post.SourceHospitalId,
                        UserId = CurrentUserId,
                        ActionType = "ExchangeMatched",
                        OldStatus = returnCreated ? null : "Available",
                        NewStatus = "InTransit",
                        Remarks = (returnCreated ? "ถุงนอกระบบ: สร้างระเบียนถุงจากข้อมูลแลกกลับ • " : string.Empty) + $"ส่งถุงแลกกลับประกาศ #{id} (รายการ #{returnPost.Id}) จาก รพ.{dto.MatchingHospitalId} สู่ รพ.{post.SourceHospitalId}"
                    });
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();
                await TryLogStockMovementsAsync(exchangeMovements);

                // ── Push: แจ้ง รพ.ต้นทางว่า รพ.ศูนย์อนุมัติคำขอแล้ว (หลัง Commit; ผิดพลาดไม่ย้อนผลธุรกิจ) ──
                if (isHubRequest)
                {
                    try
                    {
                        var requesterUserIds = await _context.Users
                            .Where(u => u.HospitalId == post.SourceHospitalId)
                            .Select(u => u.Id)
                            .ToListAsync();
                        await FirePushToUsersAsync(
                            requesterUserIds,
                            "✅ โรงพยาบาลศูนย์อนุมัติคำขอแลกเปลี่ยนเลือด",
                            $"คำขอแลกเปลี่ยนถุง {post.BagNumber} ได้รับการอนุมัติแล้ว กรุณาเข้าสู่ระบบ CRHRBU เพื่อดูรายละเอียด",
                            "./");
                    }
                    catch (Exception ex)
                    {
                        _logger.LogWarning(ex, "Push exchange/match (hub): แจ้งผู้ใช้งานไม่สำเร็จ");
                    }
                }

                var matchMessage = deducted > 0
                    ? "จับคู่สำเร็จ ระบบเตรียมการขนส่ง (ตัดยอดคลังต้นทางแล้ว ปลายทางสแกนรับเข้าคลังเมื่อได้รับถุง)"
                    : "จับคู่สำเร็จ ระบบเตรียมการขนส่ง (ถุงนี้ไม่ได้นับในยอดคลังต้นทาง จึงไม่ตัดยอด ปลายทางสแกนรับเข้าคลังเมื่อได้รับถุง)";
                if (returnPostId.HasValue)
                    matchMessage += returnDeducted
                        ? $" และบันทึกถุงแลกกลับ {returnBagNumber} แล้ว (ตัดยอดคลังของคุณ 1 ถุง ผู้ประกาศสแกนรับเมื่อได้รับถุง)"
                        : $" และบันทึกถุงแลกกลับ {returnBagNumber} แล้ว (ไม่ตัดยอดคลังของคุณ ผู้ประกาศสแกนรับเมื่อได้รับถุง)";
                return Ok(new
                {
                    success = true,
                    sourceStockDeducted = deducted > 0,
                    returnPostId,
                    returnStockDeducted = returnDeducted,
                    message = matchMessage
                });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการจับคู่ประกาศ", error = ex.Message });
            }
        }

        // ============================================================
        // แลกเปลี่ยนส่งตรงถึง รพ.ศูนย์ (HUB)
        // - คำขอใช้สถานะ PENDING_HUB + TargetHospitalId = รพ.ศูนย์ (ไม่เปลี่ยน schema)
        //   จึงไม่ปรากฏบนกระดานเปิด (exchange/feed) และ รพ. อื่นกดรับไม่ได้
        // - ถุงต้องเหลืออายุไม่น้อยกว่า 7 วัน (ตรวจตอนส่งคำขอ และตอนอนุมัติใน exchange/match)
        // - ไม่ตัดยอดตอนส่งคำขอ: ตัดเมื่อ HUB อนุมัติผ่าน exchange/match (ต้องมีถุงแลกกลับ)
        // - HUB ปฏิเสธผ่าน exchange/hub/reject: ถุงกลับเป็น Available ไม่ตัดยอด
        // ============================================================
        private const int ExchangeHubHospitalId = 1;
        private const int ExchangeHubMinShelfLifeDays = 7;
        private const string ExchangePendingHubStatus = "PENDING_HUB";
        private const string ExchangeHubRejectMarker = "[ปฏิเสธโดย รพ.ศูนย์";

        [HttpPost("exchange/hub/create")]
        public async Task<IActionResult> CreateHubExchangeRequest([FromBody] ExchangePostCreateDto dto)
        {
            if (dto == null || string.IsNullOrWhiteSpace(dto.BagNumber) || string.IsNullOrWhiteSpace(dto.BloodType))
                return BadRequest(new { success = false, message = "ข้อมูลคำขอไม่ครบถ้วน" });
            if (!dto.ExpiryDate.HasValue)
                return BadRequest(new { success = false, message = "กรุณาระบุวันหมดอายุของถุงเลือด" });
            if (dto.ExpiryDate.Value.Date < DateTime.Today.AddDays(ExchangeHubMinShelfLifeDays))
                return BadRequest(new { success = false, message = $"โรงพยาบาลศูนย์รับแลกเฉพาะถุงที่เหลืออายุไม่น้อยกว่า {ExchangeHubMinShelfLifeDays} วัน ถุงนี้เหลืออายุไม่ถึงเกณฑ์" });
            if (dto.FromHospitalId <= 0 || !CanAccessHospital(dto.FromHospitalId)) return ForbiddenScope();
            if (dto.FromHospitalId == ExchangeHubHospitalId)
                return BadRequest(new { success = false, message = "โรงพยาบาลศูนย์ไม่สามารถส่งคำขอแลกเปลี่ยนถึงตนเองได้" });

            var bagNumber = dto.BagNumber.Trim().ToUpperInvariant();
            var productCode = string.IsNullOrWhiteSpace(dto.ProductCode) ? "PRC" : dto.ProductCode.Trim().ToUpperInvariant();
            var bloodGroup = dto.BloodType.Trim().ToUpperInvariant();
            if (!new[] { "O", "A", "B", "AB" }.Contains(bloodGroup))
                return BadRequest(new { success = false, message = "หมู่เลือดไม่ถูกต้อง" });
            if (!await _context.BloodProducts.AsNoTracking().AnyAsync(bp => bp.ProductCode == productCode))
                return BadRequest(new { success = false, message = $"ไม่พบผลิตภัณฑ์ {productCode} ในทะเบียน" });

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var duplicateOpenPost = await _context.BloodExchangePosts.AnyAsync(p =>
                    p.BagNumber == bagNumber && (p.Status == "OPEN" || p.Status == ExchangePendingHubStatus));
                if (duplicateOpenPost)
                    return Conflict(new { success = false, message = "ถุงเลือดหมายเลขนี้มีประกาศหรือคำขอที่ยังเปิดอยู่แล้ว" });

                var bloodUnit = await _context.BloodUnits.FirstOrDefaultAsync(b => b.BagNumber.ToUpper() == bagNumber);
                if (bloodUnit != null)
                {
                    if (bloodUnit.Status != "Available")
                        return BadRequest(new { success = false, message = $"ถุงเลือดนี้ไม่สามารถส่งคำขอได้ (สถานะ: {bloodUnit.Status})" });
                    if (bloodUnit.HospitalId != dto.FromHospitalId)
                        return BadRequest(new { success = false, message = "ถุงเลือดนี้ไม่ได้อยู่ในคลังของโรงพยาบาลที่ส่งคำขอ" });
                    // วันหมดอายุที่กรอกต้องตรงกับถุงในคลัง (ป้องกันกรอกวันที่ใหม่กว่าจริงเพื่อให้ผ่านเกณฑ์ 7 วัน)
                    if (bloodUnit.ExpiryDate.Date != dto.ExpiryDate.Value.Date)
                        return BadRequest(new { success = false, message = $"วันหมดอายุไม่ตรงกับข้อมูลถุงเลือดในคลัง ({FormatExchangeExpiry(bloodUnit.ExpiryDate)})" });
                    bloodUnit.Status = "PendingExchange";
                }

                if (bloodUnit == null && dto.CountedInStock == true)
                {
                    var countedError = await ValidateExchangeCountedStockAsync(dto.FromHospitalId, productCode, bloodGroup);
                    if (countedError != null) return BadRequest(new { success = false, message = countedError });
                }

                var post = new BloodExchangePost
                {
                    PostType = "OFFER",
                    BagNumber = bagNumber,
                    BloodGroup = bloodGroup,
                    SourceHospitalId = dto.FromHospitalId,
                    TargetHospitalId = ExchangeHubHospitalId,
                    Status = ExchangePendingHubStatus,
                    UrgencyLevel = string.IsNullOrWhiteSpace(dto.UrgencyLevel) ? "NORMAL" : dto.UrgencyLevel.Trim().ToUpperInvariant(),
                    Note = BuildExchangeNote(productCode, FormatExchangeExpiry(dto.ExpiryDate.Value),
                        bloodUnit == null && dto.CountedInStock == true, dto.Note),
                    CreatedAt = DateTime.Now
                };
                _context.BloodExchangePosts.Add(post);
                await _context.SaveChangesAsync();

                if (bloodUnit != null)
                {
                    _context.BloodUnitHistories.Add(new BloodUnitHistory
                    {
                        BloodUnitId = bloodUnit.Id,
                        BagNumber = bloodUnit.BagNumber,
                        LocationId = dto.FromHospitalId,
                        UserId = CurrentUserId,
                        ActionType = "ExchangeHubRequested",
                        OldStatus = "Available",
                        NewStatus = "PendingExchange",
                        Remarks = $"ส่งคำขอแลกเปลี่ยนถึง รพ.ศูนย์ (คำขอ #{post.Id})"
                    });
                    await _context.SaveChangesAsync();
                }
                await transaction.CommitAsync();

                // ── Push: แจ้งผู้ดูแล รพ.ศูนย์ หลัง Commit สำเร็จ ──
                try
                {
                    var hubUserIds = await _context.Users
                        .Where(u => u.Role == "HUB_ADMIN")
                        .Select(u => u.Id)
                        .ToListAsync();
                    await FirePushToUsersAsync(
                        hubUserIds,
                        "🔄 มีคำขอแลกเปลี่ยนเลือดถึงโรงพยาบาลศูนย์",
                        $"มีคำขอแลกเปลี่ยนเลือดถุง {bagNumber} รอการอนุมัติ กรุณาเข้าสู่ระบบ CRHRBU เพื่อดูรายละเอียด",
                        "./");
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "Push exchange/hub/create: แจ้งผู้ใช้งานไม่สำเร็จ");
                }

                return Ok(new { success = true, message = "ส่งคำขอแลกเปลี่ยนถึงโรงพยาบาลศูนย์สำเร็จ รอการอนุมัติ", postId = post.Id });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการส่งคำขอ", error = ex.Message });
            }
        }

        // รายการคำขอส่งตรงถึง รพ.ศูนย์
        // - hospitalId = รพ.ศูนย์ (เฉพาะ HUB_ADMIN): คำขอที่รออนุมัติทั้งหมด
        // - hospitalId อื่น: คำขอที่รออนุมัติของ รพ.นั้น + รายการที่ถูกปฏิเสธล่าสุด
        [HttpGet("exchange/hub/pending/{hospitalId}")]
        public async Task<IActionResult> GetHubExchangeRequests(int hospitalId)
        {
            if (!CanAccessHospital(hospitalId)) return ForbiddenScope();

            if (hospitalId == ExchangeHubHospitalId)
            {
                if (!IsHubAdmin) return ForbiddenScope();
                var forHub = await _context.BloodExchangePosts.AsNoTracking()
                    .Where(p => p.Status == ExchangePendingHubStatus && p.TargetHospitalId == ExchangeHubHospitalId)
                    .OrderByDescending(p => p.CreatedAt)
                    .Take(200)
                    .ToListAsync();
                return Ok(forHub);
            }

            var pending = await _context.BloodExchangePosts.AsNoTracking()
                .Where(p => p.Status == ExchangePendingHubStatus && p.SourceHospitalId == hospitalId)
                .OrderByDescending(p => p.CreatedAt)
                .Take(100)
                .ToListAsync();
            var rejected = await _context.BloodExchangePosts.AsNoTracking()
                .Where(p => p.Status == "CANCELLED" && p.TargetHospitalId == ExchangeHubHospitalId
                    && p.SourceHospitalId == hospitalId && p.Note != null && p.Note.Contains(ExchangeHubRejectMarker))
                .OrderByDescending(p => p.CreatedAt)
                .Take(10)
                .ToListAsync();
            return Ok(pending.Concat(rejected).ToList());
        }

        [HttpPost("exchange/hub/reject/{id}")]
        [Authorize(Roles = "HUB_ADMIN")]
        public async Task<IActionResult> RejectHubExchangeRequest(int id, [FromBody] ExchangePostCancelDto dto)
        {
            if (dto == null || string.IsNullOrWhiteSpace(dto.Reason))
                return BadRequest(new { success = false, message = "กรุณาระบุเหตุผลในการปฏิเสธคำขอ" });

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var post = await _context.BloodExchangePosts.FirstOrDefaultAsync(p => p.Id == id);
                if (post == null) return NotFound(new { success = false, message = "ไม่พบคำขอนี้" });
                if (post.Status != ExchangePendingHubStatus || post.TargetHospitalId != ExchangeHubHospitalId)
                    return Conflict(new { success = false, message = "คำขอนี้ไม่ได้อยู่ในสถานะรออนุมัติ (อาจถูกอนุมัติหรือปฏิเสธไปแล้ว)" });

                // Compare-and-set ป้องกันการปฏิเสธชนกับการอนุมัติ
                var changed = await _context.BloodExchangePosts
                    .Where(p => p.Id == id && p.Status == ExchangePendingHubStatus)
                    .ExecuteUpdateAsync(setters => setters.SetProperty(p => p.Status, "CANCELLED"));
                if (changed == 0)
                    return Conflict(new { success = false, message = "คำขอนี้ถูกอนุมัติหรือปฏิเสธไปแล้ว กรุณาโหลดข้อมูลใหม่" });

                var rejectedAt = DateTime.Now;
                var reason = dto.Reason.Trim();
                post.Status = "CANCELLED";
                post.Note = (post.Note ?? string.Empty) +
                    $" {ExchangeHubRejectMarker} เมื่อ {rejectedAt.ToString("yyyy-MM-dd HH:mm:ss", System.Globalization.CultureInfo.InvariantCulture)} โดย UserId {CurrentUserId?.ToString() ?? "ไม่ทราบ"}: {reason}]";

                var bloodUnit = await _context.BloodUnits.FirstOrDefaultAsync(b => b.BagNumber.ToUpper() == post.BagNumber.ToUpper());
                if (bloodUnit != null && bloodUnit.HospitalId == post.SourceHospitalId && bloodUnit.Status == "PendingExchange")
                {
                    bloodUnit.Status = "Available";
                    _context.BloodUnitHistories.Add(new BloodUnitHistory
                    {
                        BloodUnitId = bloodUnit.Id,
                        BagNumber = bloodUnit.BagNumber,
                        LocationId = post.SourceHospitalId,
                        UserId = CurrentUserId,
                        ActionType = "ExchangeHubRejected",
                        OldStatus = "PendingExchange",
                        NewStatus = "Available",
                        Remarks = $"รพ.ศูนย์ปฏิเสธคำขอแลกเปลี่ยน #{id}: {reason}"
                    });
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                // ── Push: แจ้ง รพ.ต้นทางว่าคำขอถูกปฏิเสธ ──
                try
                {
                    var requesterUserIds = await _context.Users
                        .Where(u => u.HospitalId == post.SourceHospitalId)
                        .Select(u => u.Id)
                        .ToListAsync();
                    await FirePushToUsersAsync(
                        requesterUserIds,
                        "❌ โรงพยาบาลศูนย์ปฏิเสธคำขอแลกเปลี่ยนเลือด",
                        $"คำขอแลกเปลี่ยนถุง {post.BagNumber} ถูกปฏิเสธ: {reason}",
                        "./");
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "Push exchange/hub/reject: แจ้งผู้ใช้งานไม่สำเร็จ");
                }

                return Ok(new { success = true, message = "ปฏิเสธคำขอเรียบร้อยแล้ว" });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการปฏิเสธคำขอ", error = ex.Message });
            }
        }

        // รพ.ต้นทางยกเลิกคำขอที่ส่งถึง รพ.ศูนย์เอง (ทำได้เฉพาะตอนยังรออนุมัติ = PENDING_HUB)
        // ถุงในคลังกลับเป็น Available ไม่ตัดยอด; ใช้ marker คนละตัวกับ "ปฏิเสธ" จึงไม่ขึ้นในรายการถูกปฏิเสธ
        [HttpPost("exchange/hub/cancel/{id}")]
        public async Task<IActionResult> CancelHubExchangeRequest(int id, [FromBody] ExchangePostCancelDto dto)
        {
            if (dto == null || string.IsNullOrWhiteSpace(dto.Reason))
                return BadRequest(new { success = false, message = "กรุณาระบุเหตุผลในการยกเลิกคำขอ" });

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var post = await _context.BloodExchangePosts.FirstOrDefaultAsync(p => p.Id == id);
                if (post == null) return NotFound(new { success = false, message = "ไม่พบคำขอนี้" });
                if (!CanAccessHospital(post.SourceHospitalId)) return ForbiddenScope();
                if (post.Status != ExchangePendingHubStatus || post.TargetHospitalId != ExchangeHubHospitalId)
                    return Conflict(new { success = false, message = "ยกเลิกไม่ได้ เนื่องจากคำขอถูกอนุมัติ ปฏิเสธ หรือปิดรายการไปแล้ว" });

                // Compare-and-set ป้องกันการยกเลิกชนกับการอนุมัติของ รพ.ศูนย์
                var changed = await _context.BloodExchangePosts
                    .Where(p => p.Id == id && p.Status == ExchangePendingHubStatus && p.SourceHospitalId == post.SourceHospitalId)
                    .ExecuteUpdateAsync(setters => setters.SetProperty(p => p.Status, "CANCELLED"));
                if (changed == 0)
                    return Conflict(new { success = false, message = "คำขอนี้ถูกอนุมัติหรือปฏิเสธไปแล้ว กรุณาโหลดข้อมูลใหม่" });

                var cancelledAt = DateTime.Now;
                var reason = dto.Reason.Trim();
                post.Status = "CANCELLED";
                post.Note = (post.Note ?? string.Empty) +
                    $" [ยกเลิกโดย รพ.ต้นทาง เมื่อ {cancelledAt.ToString("yyyy-MM-dd HH:mm:ss", System.Globalization.CultureInfo.InvariantCulture)} โดย UserId {CurrentUserId?.ToString() ?? "ไม่ทราบ"}: {reason}]";

                var bloodUnit = await _context.BloodUnits.FirstOrDefaultAsync(b => b.BagNumber.ToUpper() == post.BagNumber.ToUpper());
                if (bloodUnit != null && bloodUnit.HospitalId == post.SourceHospitalId && bloodUnit.Status == "PendingExchange")
                {
                    bloodUnit.Status = "Available";
                    _context.BloodUnitHistories.Add(new BloodUnitHistory
                    {
                        BloodUnitId = bloodUnit.Id,
                        BagNumber = bloodUnit.BagNumber,
                        LocationId = post.SourceHospitalId,
                        UserId = CurrentUserId,
                        ActionType = "ExchangeHubCancelled",
                        OldStatus = "PendingExchange",
                        NewStatus = "Available",
                        Remarks = $"รพ.ต้นทางยกเลิกคำขอแลกเปลี่ยนถึง รพ.ศูนย์ #{id}: {reason}"
                    });
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                // ── Push: แจ้งผู้ดูแล รพ.ศูนย์ว่าคำขอถูกยกเลิก ──
                try
                {
                    var hubUserIds = await _context.Users
                        .Where(u => u.Role == "HUB_ADMIN")
                        .Select(u => u.Id)
                        .ToListAsync();
                    await FirePushToUsersAsync(
                        hubUserIds,
                        "↩️ โรงพยาบาลต้นทางยกเลิกคำขอแลกเปลี่ยนเลือด",
                        $"คำขอแลกเปลี่ยนถุง {post.BagNumber} ถูกยกเลิกโดยโรงพยาบาลต้นทางแล้ว",
                        "./");
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "Push exchange/hub/cancel: แจ้งผู้ใช้งานไม่สำเร็จ");
                }

                return Ok(new { success = true, message = "ยกเลิกคำขอเรียบร้อยแล้ว ถุงเลือดกลับเป็นสถานะพร้อมใช้" });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการยกเลิกคำขอ", error = ex.Message });
            }
        }

        [HttpPost("minstock/update")]
        [Authorize(Roles = "HUB_ADMIN")]
        public async Task<IActionResult> UpdateMinStocks([FromBody] List<MinStockUpdateRequest> requests)
        {
            try
            {
                foreach (var req in requests)
                {
                    var existing = await _context.HospitalMinStocks.FirstOrDefaultAsync(m => m.HospitalId == req.HospitalId && m.ProductCode == req.ProductCode);
                    if (existing != null)
                    {
                        existing.MinO = req.MinO; existing.LimitO = req.LimitO;
                        existing.MinA = req.MinA; existing.LimitA = req.LimitA;
                        existing.MinB = req.MinB; existing.LimitB = req.LimitB;
                        existing.MinAb = req.MinAb; existing.LimitAb = req.LimitAb;
                    }
                    else
                    {
                        _context.HospitalMinStocks.Add(new HospitalMinStock
                        {
                            HospitalId = req.HospitalId,
                            ProductCode = req.ProductCode,
                            MinO = req.MinO,
                            LimitO = req.LimitO,
                            MinA = req.MinA,
                            LimitA = req.LimitA,
                            MinB = req.MinB,
                            LimitB = req.LimitB,
                            MinAb = req.MinAb,
                            LimitAb = req.LimitAb
                        });
                    }
                }
                await _context.SaveChangesAsync();
                return Ok(new { message = "บันทึกเกณฑ์ขั้นต่ำสำเร็จเรียบร้อย" });
            }
            catch (Exception ex) { return StatusCode(500, new { message = "Error", error = ex.Message }); }
        }

        [HttpPost("requests/reject/{id}")]
        [Authorize(Roles = "HUB_ADMIN")]
        public async Task<IActionResult> RejectBloodRequest(int id, [FromBody] RejectRequestDto dto)
        {
            var request = await _context.BloodRequests.FindAsync(id);
            if (request == null) return NotFound("ไม่พบใบคำขอเบิกโลหิต");

            string oldStatus = request.Status;
            var statusLower = oldStatus?.Trim().ToLower();

            if (statusLower != "submitted" && statusLower != "acknowledged" && statusLower != "pending")
                return BadRequest("ใบคำขอนี้ได้รับการดำเนินการไปแล้ว");

            using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                request.Status = "Rejected";
                request.RejectionReason = dto.Reason;

                _context.BloodRequestLogs.Add(new BloodRequestLog
                {
                    RequestId = request.Id,
                    UserId = 0,
                    HospitalId = 1,
                    Action = "Rejected",
                    OldStatus = oldStatus,
                    NewStatus = "Rejected",
                    Reason = dto.Reason,
                    IpAddress = HttpContext.Connection.RemoteIpAddress?.ToString(),
                    CreatedAt = DateTime.Now
                });

                await AddTimelineLogAsync(request.Id, "Rejected", $"ปฏิเสธคำขอเบิกโลหิต (สาเหตุ: {dto.Reason})", CurrentUserId);

                var targetUsers = await _context.Users
                    .Where(u => u.HospitalId == request.RequestingHospitalId)
                    .ToListAsync();

                string notifTitle = "🛑 คำขอถูกปฏิเสธ";
                string notifMsg = $"ใบคำขอเลขที่ #{request.Id} ถูกปฏิเสธโดยธนาคารเลือดศูนย์ (เหตุผล: {dto.Reason})";

                foreach (var user in targetUsers)
                {
                    _context.Notifications.Add(new Notification
                    {
                        UserId = user.Id,
                        ReferenceType = "BloodRequest",
                        ReferenceId = request.Id,
                        Title = notifTitle,
                        Message = notifMsg,
                        Type = "Rejected",
                        IsRead = false,
                        CreatedAt = DateTime.Now
                    });

                    if (user.IsReceiveAlert && !string.IsNullOrEmpty(user.OneplatformToken))
                    {
                        try
                        {
                            //await _oneplatform.SendToUserAsync(user.OneplatformToken, $"{notifTitle}\n{notifMsg}", user.OneplatformToken);
                        }
                        catch (Exception ex)
                        {
                            Console.WriteLine($"[Oneplatform Warning] ไม่สามารถส่งแจ้งเตือนไปยัง User {user.Id}: {ex.Message}");
                        }
                    }
                }

                await _context.SaveChangesAsync();
                await transaction.CommitAsync();

                // ── Push: แจ้ง Users ของ รพ. ที่ส่งคำขอ ──
                await FirePushToUsersAsync(
                    targetUsers.Select(u => u.Id),
                    "🛑 คำขอเบิกเลือดถูกปฏิเสธ",
                    "มีคำขอเบิกเลือดถูกปฏิเสธ กรุณาเข้าสู่ระบบ CRHRBU เพื่อดูรายละเอียด",
                    "./");

                return Ok(new { success = true, message = "❌ ปฏิเสธคำขอและบันทึกระบบเรียบร้อย", request });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการปฏิเสธคำขอ", error = ex.Message });
            }
        }

        // ============================================================
        // Patient Refill: ข้อมูลเพิ่มเติม (เบอร์โทรผู้ป่วย / วันที่ รพ.ปลายทางจะมารับเลือด)
        // เก็บในตาราง patient_refill_details (Scripts/003) — ถ้ายังไม่ได้ติดตั้ง ระบบทำงานแบบเดิม
        // ============================================================
        private const string RefillOutOfRangeNotificationType = "PatientRefillOutOfRange";

        private static bool IsRefillDetailsTableMissing(Exception ex)
        {
            for (var e = ex; e != null; e = e.InnerException)
            {
                if (e is MySqlConnector.MySqlException mysql &&
                    mysql.ErrorCode == MySqlConnector.MySqlErrorCode.NoSuchTable)
                    return true;
            }
            return false;
        }

        private async Task<bool> RefillDetailsAvailableAsync()
        {
            try
            {
                await _context.PatientRefillDetails.AsNoTracking().AnyAsync(d => d.RefillId == -1);
                return true;
            }
            catch (Exception ex) when (IsRefillDetailsTableMissing(ex))
            {
                return false;
            }
        }

        // คืน null ถ้ายังไม่ได้ติดตั้งตาราง
        private async Task<Dictionary<int, RBUAPI.Models.PatientRefillDetail>?> LoadRefillDetailsAsync(List<int> refillIds)
        {
            try
            {
                if (refillIds.Count == 0)
                {
                    await _context.PatientRefillDetails.AsNoTracking().AnyAsync(d => d.RefillId == -1);
                    return new Dictionary<int, RBUAPI.Models.PatientRefillDetail>();
                }
                return await _context.PatientRefillDetails.AsNoTracking()
                    .Where(d => refillIds.Contains(d.RefillId))
                    .ToDictionaryAsync(d => d.RefillId);
            }
            catch (Exception ex) when (IsRefillDetailsTableMissing(ex))
            {
                return null;
            }
        }

        // เบอร์โทร: เก็บเฉพาะตัวเลข 9-10 หลัก (เบอร์บ้าน 9 หลัก / มือถือ 10 หลัก)
        private static string? NormalizeRefillPhone(string? phone)
        {
            if (string.IsNullOrWhiteSpace(phone)) return null;
            var digits = new string(phone.Where(char.IsDigit).ToArray());
            return digits.Length is >= 9 and <= 10 ? digits : "";
        }

        private async Task<string> CurrentUserDisplayNameAsync()
        {
            if (!CurrentUserId.HasValue) return "ไม่ทราบชื่อผู้ใช้";
            var user = await _context.Users.AsNoTracking()
                .Where(u => u.Id == CurrentUserId.Value)
                .Select(u => new { u.FirstName, u.LastName, u.Username })
                .FirstOrDefaultAsync();
            if (user == null) return "ไม่ทราบชื่อผู้ใช้";
            var name = $"{user.FirstName} {user.LastName}".Trim();
            return string.IsNullOrEmpty(name) ? user.Username : name;
        }

        private static object BuildRefillItem(RBUAPI.Models.PatientRefill r, Dictionary<int, string> hospitals,
            Dictionary<int, RBUAPI.Models.PatientRefillDetail>? details, string unknownHospitalName)
        {
            // วันที่ส่งเป็น ค.ศ. เสมอ (ไม่ขึ้นกับ culture ของเครื่องเซิร์ฟเวอร์) ให้หน้าบ้านเทียบกับช่องเลือกวันที่ได้ถูกต้อง
            RBUAPI.Models.PatientRefillDetail? d = null;
            details?.TryGetValue(r.Id, out d);
            return new
            {
                id = r.Id,
                refillNumber = r.RefillNumber,
                patientIdCard = r.PatientIdCard,
                patientName = r.PatientName,
                hn = r.Hn,
                bloodType = r.BloodType,
                productCode = r.ProductCode,
                amount = r.Amount,
                bagNumbers = r.BagNumbers,
                destinationHospitalId = r.DestinationHospitalId,
                destinationHospitalName = hospitals.TryGetValue(r.DestinationHospitalId, out var hn) ? hn : unknownHospitalName,
                appointmentDate = r.AppointmentDate.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture),
                pickupStartDate = r.PickupStartDate.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture),
                pickupEndDate = r.PickupEndDate.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture),
                dispensedDate = r.DispensedDate.HasValue ? r.DispensedDate.Value.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture) : null,
                dispensedBy = r.DispensedBy,
                transfusedDate = r.TransfusedDate.HasValue ? r.TransfusedDate.Value.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture) : null,
                transfusedBy = r.TransfusedBy,
                status = r.Status,
                createdBy = r.CreatedBy,
                createdAt = r.CreatedAt,
                patientPhone = d?.PatientPhone,
                plannedPickupDate = d?.PlannedPickupDate?.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture),
                pickupOutOfRange = d?.PickupOutOfRange ?? false,
                acknowledgedBy = d?.AcknowledgedByName,
                acknowledgedAt = d?.AcknowledgedAt?.ToString("yyyy-MM-dd HH:mm", System.Globalization.CultureInfo.InvariantCulture)
            };
        }

        [HttpPost("patient-refill/create")]
        public async Task<IActionResult> CreatePatientRefill([FromBody] PatientRefillDto model)
        {
            // สร้างรายการส่งต่อได้เฉพาะ HUB (หน้าบ้านตรวจอยู่แล้ว ตรวจซ้ำที่หลังบ้าน)
            if (!IsHubAdmin) return ForbiddenScope();

            if (model == null || string.IsNullOrEmpty(model.PatientIdCard) || string.IsNullOrWhiteSpace(model.PatientName))
                return BadRequest(new { success = false, message = "กรุณากรอกข้อมูลผู้ป่วยให้ครบถ้วน" });

            var detailsAvailable = await RefillDetailsAvailableAsync();
            var phone = NormalizeRefillPhone(model.PatientPhone);
            if (detailsAvailable)
            {
                if (phone == null)
                    return BadRequest(new { success = false, message = "กรุณากรอกเบอร์โทรผู้ป่วย" });
                if (phone == "")
                    return BadRequest(new { success = false, message = "เบอร์โทรผู้ป่วยต้องเป็นตัวเลข 9-10 หลัก" });
            }

            await using var transaction = await _context.Database.BeginTransactionAsync();
            try
            {
                var refillItem = new RBUAPI.Models.PatientRefill
                {
                    RefillNumber = string.IsNullOrEmpty(model.RefillNumber) ? $"RF-{DateTime.Now:yyyyMMddHHmmss}" : model.RefillNumber,
                    PatientIdCard = model.PatientIdCard.Trim(),
                    PatientName = model.PatientName.Trim(),
                    Hn = model.Hn?.Trim(),
                    BloodType = model.BloodType?.Trim().ToUpper(),
                    ProductCode = model.ProductCode?.Trim().ToUpper(),
                    Amount = model.Amount,
                    BagNumbers = model.BagNumbers ?? "",
                    DestinationHospitalId = model.DestinationHospitalId,
                    AppointmentDate = model.AppointmentDate,
                    PickupStartDate = model.PickupStartDate,
                    PickupEndDate = model.PickupEndDate,
                    Status = "Pending",
                    CreatedBy = model.CreatedBy ?? "Staff",
                    CreatedAt = DateTime.Now
                };

                _context.PatientRefills.Add(refillItem);
                await _context.SaveChangesAsync();

                if (detailsAvailable)
                {
                    _context.PatientRefillDetails.Add(new RBUAPI.Models.PatientRefillDetail
                    {
                        RefillId = refillItem.Id,
                        PatientPhone = phone,
                        CreatedAt = DateTime.Now
                    });
                    await _context.SaveChangesAsync();
                }

                await transaction.CommitAsync();

                // แจ้งโรงพยาบาลปลายทาง (กระดิ่ง + Push ไม่มีข้อมูลผู้ป่วย) หลังบันทึกสำเร็จ
                // ข้อผิดพลาดของการแจ้งเตือนไม่ทำให้การบันทึกรายการล้ม
                var refillAlerts = HttpContext.RequestServices
                    .GetRequiredService<CrBloodBank.Api.Services.PatientRefillAlertService>();
                await refillAlerts.NotifyNewRefillAsync(refillItem);

                return Ok(new { success = true, id = refillItem.Id, message = "✅ บันทึกและส่งข้อมูลการส่งต่อผู้ป่วยสำเร็จ!" });
            }
            catch (Exception ex)
            {
                await transaction.RollbackAsync();
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการบันทึกข้อมูล", error = ex.Message });
            }
        }

        // ============================================================
        // Patient Refill Pickup Deadline Notification
        // ใช้ PatientRefillAlertService ร่วมกับ PatientRefillAlertBackgroundService (ตรวจทุก 30 นาที)
        // แจ้งเมื่อเหลือไม่เกิน 2 วัน / วันสุดท้าย / เลยกำหนดแล้วยังไม่รับ (แจ้ง HUB_ADMIN ด้วย)
        // สร้าง Notification ในระบบ + Push (ไม่มีข้อมูลผู้ป่วย) และกันการแจ้งซ้ำรายเหตุการณ์
        // ============================================================
        private async Task<int> CreatePatientRefillDeadlineNotificationsAsync(int hospitalId)
        {
            if (hospitalId <= 0)
                return 0;

            var refillAlerts = HttpContext.RequestServices
                .GetRequiredService<CrBloodBank.Api.Services.PatientRefillAlertService>();
            return await refillAlerts.CheckPickupDeadlinesAsync(hospitalId);
        }

        [HttpGet("patient-refill/inbox/{hospitalId}")]
        public async Task<IActionResult> GetPatientRefillInbox(int hospitalId)
        {
            // ผู้ใช้ที่ไม่ใช่ HUB เห็นเฉพาะรายการของโรงพยาบาลตนเอง (ไม่ใช้ id จาก URL)
            if (!IsHubAdmin)
            {
                if (!CurrentHospitalId.HasValue) return ForbiddenScope();
                hospitalId = CurrentHospitalId.Value;
            }

            try
            {
                // ตรวจ deadline โดยไม่เปลี่ยน Status หรือ Flow ของ Patient Refill
                await CreatePatientRefillDeadlineNotificationsAsync(hospitalId);

                var query = _context.PatientRefills.AsNoTracking().AsQueryable();

                if (hospitalId > 0)
                {
                    query = query.Where(r => r.DestinationHospitalId == hospitalId);
                }

                var items = await query.OrderBy(r => r.AppointmentDate).ToListAsync();
                int unreadCount = items.Count(r => r.Status == "Pending");
                var hospitals = await _context.Hospitals.AsNoTracking().ToDictionaryAsync(h => h.id, h => h.name);
                var details = await LoadRefillDetailsAsync(items.Select(r => r.Id).ToList());

                var resultList = items
                    .Select(r => BuildRefillItem(r, hospitals, details, $"รพ. รหัส #{r.DestinationHospitalId}"))
                    .ToList();

                return Ok(new
                {
                    unreadCount = unreadCount,
                    detailsAvailable = details != null,
                    items = resultList
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการดึงข้อมูล Inbox", error = ex.Message });
            }
        }

        // รพ.ปลายทางรับทราบ พร้อมแจ้งวันที่จะมารับเลือดที่ HUB
        // - วันที่อยู่นอกช่วง pickup_start_date - pickup_end_date: บันทึกได้ แต่ติดป้ายต้องเลื่อนนัด แจ้ง HUB
        //   และส่งเบอร์โทรผู้ป่วยกลับไปให้ รพ.ปลายทางโทรเลื่อนนัด
        // - กดซ้ำได้ระหว่างยังไม่จ่ายเลือด (เปลี่ยนวันที่รับ)
        [HttpPost("patient-refill/acknowledge/{id}")]
        public async Task<IActionResult> AcknowledgePatientRefill(int id, [FromBody] AcknowledgeRefillDto? dto)
        {
            try
            {
                var refill = await _context.PatientRefills.FindAsync(id);
                if (refill == null) return NotFound(new { success = false, message = "ไม่พบรายการส่งต่อนี้ในระบบ" });
                if (!CanAccessHospital(refill.DestinationHospitalId)) return ForbiddenScope();
                if (refill.Status != "Pending" && refill.Status != "Acknowledged")
                    return BadRequest(new { success = false, message = "รายการนี้จ่ายเลือดแล้ว ไม่สามารถรับทราบหรือเปลี่ยนวันที่รับได้" });

                var detailsAvailable = await RefillDetailsAvailableAsync();
                if (!detailsAvailable)
                {
                    // ยังไม่ได้ติดตั้งตาราง: ทำงานแบบเดิม
                    refill.Status = "Acknowledged";
                    await _context.SaveChangesAsync();
                    return Ok(new { success = true, outOfRange = false, message = "✅ รับทราบรายการส่งต่อผู้ป่วยเรียบร้อยแล้ว" });
                }

                if (dto == null || string.IsNullOrWhiteSpace(dto.PlannedPickupDate) ||
                    !DateTime.TryParseExact(dto.PlannedPickupDate.Trim(), "yyyy-MM-dd",
                        System.Globalization.CultureInfo.InvariantCulture,
                        System.Globalization.DateTimeStyles.None, out var plannedDate))
                    return BadRequest(new { success = false, message = "กรุณาระบุวันที่จะมารับเลือดที่โรงพยาบาลศูนย์" });

                var outOfRange = plannedDate.Date < refill.PickupStartDate.Date || plannedDate.Date > refill.PickupEndDate.Date;
                var userName = await CurrentUserDisplayNameAsync();

                var detail = await _context.PatientRefillDetails.FirstOrDefaultAsync(d => d.RefillId == refill.Id);
                if (detail == null)
                {
                    detail = new RBUAPI.Models.PatientRefillDetail { RefillId = refill.Id, CreatedAt = DateTime.Now };
                    _context.PatientRefillDetails.Add(detail);
                }
                var previousDate = detail.PlannedPickupDate;
                detail.PlannedPickupDate = plannedDate.Date;
                detail.PickupOutOfRange = outOfRange;
                detail.AcknowledgedByUserId = CurrentUserId;
                detail.AcknowledgedByName = userName;
                detail.AcknowledgedAt = DateTime.Now;
                refill.Status = "Acknowledged";
                await _context.SaveChangesAsync();

                // แจ้ง HUB เมื่อวันที่รับอยู่นอกช่วง (ไม่ใส่ข้อมูลผู้ป่วยในข้อความ)
                if (outOfRange && (!previousDate.HasValue || previousDate.Value.Date != plannedDate.Date))
                {
                    try
                    {
                        var hospitalName = await _context.Hospitals.AsNoTracking()
                            .Where(h => h.id == refill.DestinationHospitalId)
                            .Select(h => h.name).FirstOrDefaultAsync() ?? $"รพ. รหัส #{refill.DestinationHospitalId}";
                        var hubUserIds = await _context.Users.AsNoTracking()
                            .Where(u => u.Role == "HUB_ADMIN")
                            .Select(u => u.Id).ToListAsync();
                        const string title = "📅 รพ.ปลายทางแจ้งวันรับเลือดนอกช่วงที่กำหนด";
                        var message = $"รายการเติมเลือด #{refill.Id}: {hospitalName} แจ้งมารับเลือดวันที่ {plannedDate:dd/MM/yyyy} " +
                                      $"ซึ่งอยู่นอกช่วงที่กำหนด ({refill.PickupStartDate:dd/MM/yyyy} - {refill.PickupEndDate:dd/MM/yyyy}) " +
                                      "รพ.ปลายทางได้รับแจ้งให้โทรเลื่อนนัดผู้ป่วยแล้ว";
                        foreach (var uid in hubUserIds)
                        {
                            _context.Notifications.Add(new Notification
                            {
                                UserId = uid,
                                ReferenceType = "PatientRefill",
                                ReferenceId = refill.Id,
                                Title = title,
                                Message = message,
                                Type = RefillOutOfRangeNotificationType,
                                IsRead = false,
                                CreatedAt = DateTime.Now
                            });
                        }
                        await _context.SaveChangesAsync();
                        await FirePushToUsersAsync(hubUserIds, title,
                            "มีรายการเติมเลือดที่ รพ.ปลายทางแจ้งวันรับนอกช่วงที่กำหนด กรุณาเข้าสู่ระบบ CRHRBU เพื่อตรวจสอบ", "./");
                    }
                    catch (Exception notifyEx)
                    {
                        _logger.LogWarning(notifyEx, "Patient refill: แจ้ง HUB วันรับนอกช่วงไม่สำเร็จ | RefillId: {RefillId}", refill.Id);
                    }
                }

                return Ok(new
                {
                    success = true,
                    outOfRange,
                    plannedPickupDate = plannedDate.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture),
                    pickupStartDate = refill.PickupStartDate.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture),
                    pickupEndDate = refill.PickupEndDate.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture),
                    patientPhone = outOfRange ? detail.PatientPhone : null,
                    message = outOfRange
                        ? "⚠️ บันทึกแล้ว แต่วันที่รับเลือดอยู่นอกช่วงที่กำหนด กรุณาโทรเลื่อนนัดผู้ป่วย"
                        : "✅ รับทราบรายการและบันทึกวันที่รับเลือดเรียบร้อยแล้ว"
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการอัปเดตสถานะ", error = ex.Message });
            }
        }

        [HttpPost("patient-refill/dispense/{id}")]
        public async Task<IActionResult> DispensePatientRefill(int id, [FromBody] DispenseRefillDto dto)
        {
            // จ่ายเลือดได้เฉพาะ HUB และเฉพาะรายการที่ยังไม่จ่าย
            if (!IsHubAdmin) return ForbiddenScope();

            var item = await _context.PatientRefills.FindAsync(id);
            if (item == null)
                return NotFound(new { message = "ไม่พบรายการเติมเลือดผู้ป่วยนี้" });
            if (item.Status == "Dispensed" || item.Status == "Transfused")
                return BadRequest(new { success = false, message = "รายการนี้บันทึกจ่ายเลือดไปแล้ว" });
            if (dto == null || string.IsNullOrWhiteSpace(dto.BagNumbers))
                return BadRequest(new { success = false, message = "กรุณาระบุหมายเลขถุงเลือด" });

            item.BagNumbers = dto.BagNumbers;
            item.DispensedDate = dto.DispensedDate ?? DateTime.Now;
            item.DispensedBy = dto.DispensedBy ?? "HUB Staff";
            item.Status = "Dispensed";

            await _context.SaveChangesAsync();
            return Ok(new { success = true, message = "บันทึกการจ่ายเลือดสำเร็จ" });
        }

        [HttpGet("patient-refill/outbox/{hospitalId}")]
        public async Task<IActionResult> GetOutboxRefillList(int hospitalId)
        {
            // รายการส่งออกทั้งหมด (มีข้อมูลผู้ป่วยทุกโรงพยาบาล) — เฉพาะ HUB
            if (!IsHubAdmin) return ForbiddenScope();

            try
            {
                var items = await _context.PatientRefills.AsNoTracking()
                    .OrderByDescending(x => x.CreatedAt)
                    .ToListAsync();

                var hospitals = await _context.Hospitals.AsNoTracking().ToDictionaryAsync(h => h.id, h => h.name);
                var details = await LoadRefillDetailsAsync(items.Select(x => x.Id).ToList());

                var result = items
                    .Select(x => BuildRefillItem(x, hospitals, details, "โรงพยาบาลเครือข่าย"))
                    .ToList();

                return Ok(new { detailsAvailable = details != null, items = result });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = ex.Message });
            }
        }

        [HttpGet("patient-refill/hub-summary")]
        [Authorize(Roles = "HUB_ADMIN")]
        public async Task<IActionResult> GetHubRefillSummary()
        {
            var today = DateTime.Today;
            var nearDue = today.AddDays(2);

            var allItems = await _context.PatientRefills.ToListAsync();

            // เมื่อ HUB เปิดสรุป ให้ตรวจรายการใกล้ Deadline ของแต่ละ รพ.ปลายทางด้วย
            // เป็นเพียงการสร้าง Notification ไม่เปลี่ยน Status/Stock/Tracking ใด ๆ
            var deadlineHospitalIds = allItems
                .Where(x => (x.Status == "Pending" || x.Status == "Acknowledged")
                    && x.PickupEndDate.Date >= today
                    && x.PickupEndDate.Date <= nearDue)
                .Select(x => x.DestinationHospitalId)
                .Distinct()
                .Where(id => id > 0)
                .ToList();

            foreach (var destinationHospitalId in deadlineHospitalIds)
            {
                await CreatePatientRefillDeadlineNotificationsAsync(destinationHospitalId);
            }

            var pendingAckCount = allItems.Count(x => x.Status == "Pending");
            var dueSoonCount = allItems.Count(x => x.AppointmentDate <= nearDue
                                               && x.AppointmentDate >= today
                                               && x.Status != "Transfused"
                                               && x.Status != "Dispensed");
            var transfusedCount = allItems.Count(x => x.Status == "Transfused");

            return Ok(new
            {
                pendingAckCount,
                dueSoonCount,
                transfusedCount
            });
        }

        [HttpPost("patient-refill/transfuse/{id}")]
        public async Task<IActionResult> TransfusePatient(int id, [FromBody] TransfuseDto dto)
        {
            var item = await _context.PatientRefills.FindAsync(id);
            if (item == null) return NotFound(new { message = "ไม่พบข้อมูล" });
            // บันทึกให้เลือดได้เฉพาะ รพ.ปลายทางของรายการ (หรือ HUB) และต้องจ่ายเลือดแล้ว
            if (!CanAccessHospital(item.DestinationHospitalId)) return ForbiddenScope();
            if (item.Status != "Dispensed")
                return BadRequest(new { success = false, message = "บันทึกการให้เลือดได้เฉพาะรายการที่โรงพยาบาลศูนย์จ่ายเลือดแล้ว" });

            item.Status = "Transfused";
            item.TransfusedDate = dto?.TransfusedDate ?? DateTime.Now;
            item.TransfusedBy = dto?.TransfusedBy ?? "Community Staff";

            await _context.SaveChangesAsync();
            return Ok(new { success = true, message = "บันทึกการให้เลือดผู้ป่วยสำเร็จ" });
        }

        [HttpGet("requests/tracking")]
        public async Task<IActionResult> GetBloodRequestTracking(
            [FromQuery] string? patientName,
            [FromQuery] int? hospitalId,
            [FromQuery] string? hospitalName,
            [FromQuery] string? status)
        {
            try
            {
                var query = _context.BloodRequests.AsQueryable();

                if (!string.IsNullOrWhiteSpace(patientName))
                {
                    query = query.Where(r => r.PatientName != null && r.PatientName.Contains(patientName.Trim()));
                }

                if (hospitalId.HasValue && hospitalId.Value > 0)
                {
                    query = query.Where(r => r.RequestingHospitalId == hospitalId.Value);
                }

                if (!string.IsNullOrWhiteSpace(status))
                {
                    var cleanStatus = status.Trim().ToLower();
                    query = query.Where(r => r.Status != null && r.Status.ToLower() == cleanStatus);
                }

                var hospitals = await _context.Hospitals.ToDictionaryAsync(h => h.id, h => h.name);
                var requests = await query.OrderByDescending(r => r.CreatedAt).ToListAsync();
                var requestIds = requests.Select(r => r.Id).ToList();

                var bloodUnits = await _context.BloodUnits
                    .Where(u => u.BloodRequestId.HasValue && requestIds.Contains(u.BloodRequestId.Value))
                    .ToListAsync();

                var requestDonors = await _context.BloodRequestDonors
                    .Where(d => requestIds.Contains(d.BloodRequestId))
                    .ToListAsync();

                var unitIds = bloodUnits.Select(u => u.Id).ToList();
                var unitHistories = await _context.BloodUnitHistories
                    .Where(h => unitIds.Contains(h.BloodUnitId))
                    .ToListAsync();

                var result = requests.Select(r => {
                    var donorsForThisRequest = requestDonors.Where(d => d.BloodRequestId == r.Id).ToList();
                    var reqUnits = bloodUnits.Where(u => u.BloodRequestId == r.Id).ToList();
                    var reqUnitIds = reqUnits.Select(u => u.Id).ToList();
                    var reqHistories = unitHistories.Where(h => reqUnitIds.Contains(h.BloodUnitId)).ToList();

                    var shippingHistory = reqHistories.FirstOrDefault(h => h.ActionType == "Shipping");
                    var receiveHistory = reqHistories.FirstOrDefault(h => h.ActionType == "Receive");

                    var bagNumbersList = reqUnits.Select(u => u.BagNumber).Where(b => !string.IsNullOrEmpty(b)).ToList();

                    return new
                    {
                        RequestId = r.Id,
                        RequestingHospitalId = r.RequestingHospitalId,
                        HospitalName = hospitals.ContainsKey(r.RequestingHospitalId)
                            ? hospitals[r.RequestingHospitalId]
                            : $"รพ. รหัส #{r.RequestingHospitalId}",
                        RequestType = r.RequestType,
                        PatientName = r.PatientName,
                        Diagnosis = r.Diagnosis,
                        RequestReason = r.RequestReason,
                        AllergyHistory = r.AllergyHistory,
                        BloodType = r.BloodType,
                        Amount = r.Amount,
                        ApprovedQuantity = r.ApprovedQuantity,
                        OutstandingQuantity = r.OutstandingQuantity,
                        OutstandingRemark = r.OutstandingRemark,
                        Status = r.Status,
                        CreatedAt = r.CreatedAt,
                        PickupDeadline = r.PickupDeadline,
                        ShippingDate = shippingHistory?.CreatedAt,
                        ReceivedDate = receiveHistory?.CreatedAt,

                        BagNumbers = bagNumbersList,

                        DispensedUnits = reqUnits.Select(u => new
                        {
                            UnitId = u.Id,
                            BagNumber = u.BagNumber,
                            BloodGroup = u.BloodType,
                            ProductCode = u.ProductCode,
                            ExpiryDate = u.ExpiryDate.ToString("yyyy-MM-dd"),
                            Status = u.Status
                        }).ToList(),

                        BagNumbersSummary = string.Join(", ", bagNumbersList),

                        Donors = donorsForThisRequest.Select(d => new
                        {
                            Id = d.Id,
                            RelativeName = d.RelativeName,
                            Relationship = d.Relationship,
                            Telephone = d.Telephone,
                            DonationBagNumber = d.DonationBagNumber,
                            DonationDate = d.DonationDate,
                            Status = d.Status,
                            Remark = d.Remark
                        }).ToList(),

                        HasDonor = donorsForThisRequest.Any(),
                        DonorCount = donorsForThisRequest.Count,
                        DonorsSummary = donorsForThisRequest.Any()
                            ? string.Join(", ", donorsForThisRequest.Select(d => $"{d.RelativeName} ({d.Relationship})"))
                            : "ไม่มีญาติบริจาค"
                    };
                });

                return Ok(result);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการดึงข้อมูล Tracking", error = ex.Message });
            }
        }

        [HttpGet("reports/provincial-overview")]
        public async Task<IActionResult> GetProvincialBloodOverviewReport(
            [FromQuery] DateTime? startDate,
            [FromQuery] DateTime? endDate,
            [FromQuery] int? hospitalId)
        {
            try
            {
                int? targetHospitalId = hospitalId;
                if (!IsHubAdmin)
                {
                    if (!CurrentHospitalId.HasValue)
                    {
                        return StatusCode(StatusCodes.Status403Forbidden, new { success = false, message = "ไม่พบสังกัดโรงพยาบาลของผู้ใช้งาน" });
                    }
                    targetHospitalId = CurrentHospitalId.Value;
                }

                var hospitalsQuery = _context.Hospitals.AsQueryable();
                if (targetHospitalId.HasValue && targetHospitalId.Value > 0)
                {
                    hospitalsQuery = hospitalsQuery.Where(h => h.id == targetHospitalId.Value);
                }
                var hospitals = await hospitalsQuery.ToListAsync();
                var hospitalIds = hospitals.Select(h => h.id).ToList();

                var stockList = new List<(int HospitalId, string ProductType, string BloodGroup, string Source, int Quantity)>();
                if (hospitalIds.Count > 0)
                {
                    var connection = _context.Database.GetDbConnection();
                    bool wasClosed = connection.State == ConnectionState.Closed;
                    if (wasClosed) await connection.OpenAsync();
                    try
                    {
                        using var command = connection.CreateCommand();
                        var paramNames = new List<string>();
                        for (int i = 0; i < hospitalIds.Count; i++)
                        {
                            var pName = $"@h{i}";
                            paramNames.Add(pName);
                            var p = command.CreateParameter();
                            p.ParameterName = pName;
                            p.Value = hospitalIds[i];
                            command.Parameters.Add(p);
                        }

                        command.CommandText = $"SELECT * FROM hospital_blood_stocks WHERE hospital_id IN ({string.Join(",", paramNames)})";
                        using var reader = await command.ExecuteReaderAsync();

                        int hidOrd = -1, prodOrd = -1, bgOrd = -1, qtyOrd = -1, srcOrd = -1;
                        try { hidOrd = reader.GetOrdinal("hospital_id"); } catch { }
                        try { prodOrd = reader.GetOrdinal("product_type"); } catch { }
                        try { bgOrd = reader.GetOrdinal("blood_group"); } catch { }
                        try { qtyOrd = reader.GetOrdinal("quantity"); } catch { }
                        try { srcOrd = reader.GetOrdinal("source"); } catch { }

                        while (await reader.ReadAsync())
                        {
                            int hid = (hidOrd >= 0 && !reader.IsDBNull(hidOrd)) ? Convert.ToInt32(reader.GetValue(hidOrd)) : 0;
                            string pType = (prodOrd >= 0 && !reader.IsDBNull(prodOrd)) ? (reader.GetValue(prodOrd)?.ToString()?.Trim() ?? "") : "";
                            string bGroup = (bgOrd >= 0 && !reader.IsDBNull(bgOrd)) ? (reader.GetValue(bgOrd)?.ToString()?.Trim() ?? "") : "";
                            string src = (srcOrd >= 0 && !reader.IsDBNull(srcOrd)) ? (reader.GetValue(srcOrd)?.ToString()?.Trim() ?? "CENTER") : "CENTER";
                            int qty = (qtyOrd >= 0 && !reader.IsDBNull(qtyOrd)) ? Math.Max(0, Convert.ToInt32(reader.GetValue(qtyOrd))) : 0;

                            stockList.Add((
                                HospitalId: hid,
                                ProductType: pType,
                                BloodGroup: bGroup,
                                Source: src,
                                Quantity: qty
                            ));
                        }
                    }
                    finally
                    {
                        if (wasClosed) await connection.CloseAsync();
                    }
                }

                var requests = new List<BloodRequest>();
                if (hospitalIds.Count > 0)
                {
                    var reqQuery = _context.BloodRequests.Where(r => hospitalIds.Contains(r.RequestingHospitalId));
                    if (startDate.HasValue)
                    {
                        var startUtc = startDate.Value.Date;
                        reqQuery = reqQuery.Where(r => r.CreatedAt >= startUtc);
                    }
                    if (endDate.HasValue)
                    {
                        var endExclusive = endDate.Value.Date.AddDays(1);
                        reqQuery = reqQuery.Where(r => r.CreatedAt < endExclusive);
                    }
                    requests = await reqQuery.OrderByDescending(r => r.CreatedAt).ToListAsync();
                }

                var inTransitUnits = new List<BloodUnit>();
                if (hospitalIds.Count > 0)
                {
                    inTransitUnits = await _context.BloodUnits
                        .Where(u => u.Status == "InTransit" && hospitalIds.Contains(u.HospitalId))
                        .ToListAsync();
                }

                var nonTerminalStatuses = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
                {
                    "Submitted", "Acknowledged", "Approved", "Shipping", "Outstanding"
                };

                var terminalStatuses = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
                {
                    "Cancelled", "Rejected", "PickupExpired", "Completed"
                };

                int totalRequests = requests.Count;
                int pendingRequests = requests.Count(r => nonTerminalStatuses.Contains(r.Status ?? string.Empty));
                int outstandingRequests = requests.Count(r =>
                    string.Equals(r.Status, "Outstanding", StringComparison.OrdinalIgnoreCase) ||
                    (r.OutstandingQuantity.HasValue && r.OutstandingQuantity.Value > 0 && !terminalStatuses.Contains(r.Status ?? string.Empty)));
                int completedRequests = requests.Count(r => string.Equals(r.Status, "Completed", StringComparison.OrdinalIgnoreCase));
                int cancelledRequests = requests.Count(r =>
                    string.Equals(r.Status, "Cancelled", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(r.Status, "PickupExpired", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(r.Status, "Rejected", StringComparison.OrdinalIgnoreCase));
                int inTransitRequests = requests.Count(r => string.Equals(r.Status, "Shipping", StringComparison.OrdinalIgnoreCase));

                int totalStockQuantity = stockList.Sum(s => s.Quantity);
                var stockByGroup = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase)
                {
                    ["O"] = stockList.Where(s => string.Equals(s.BloodGroup?.Trim(), "O", StringComparison.OrdinalIgnoreCase)).Sum(s => s.Quantity),
                    ["A"] = stockList.Where(s => string.Equals(s.BloodGroup?.Trim(), "A", StringComparison.OrdinalIgnoreCase)).Sum(s => s.Quantity),
                    ["B"] = stockList.Where(s => string.Equals(s.BloodGroup?.Trim(), "B", StringComparison.OrdinalIgnoreCase)).Sum(s => s.Quantity),
                    ["AB"] = stockList.Where(s => string.Equals(s.BloodGroup?.Trim(), "AB", StringComparison.OrdinalIgnoreCase)).Sum(s => s.Quantity)
                };

                var defaultProducts = new[] { "PRC", "FFP", "PC", "CRYO" };
                var stockByProduct = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
                foreach (var p in defaultProducts) stockByProduct[p] = 0;
                foreach (var s in stockList)
                {
                    if (string.IsNullOrWhiteSpace(s.ProductType)) continue;
                    var prodKey = s.ProductType.Trim().ToUpper();
                    stockByProduct[prodKey] = stockByProduct.GetValueOrDefault(prodKey, 0) + s.Quantity;
                }

                int totalInTransitBags = inTransitUnits.Count;
                var inTransitBagsByGroup = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase)
                {
                    ["O"] = inTransitUnits.Where(u => string.Equals(u.BloodType?.Trim(), "O", StringComparison.OrdinalIgnoreCase)).Count(),
                    ["A"] = inTransitUnits.Where(u => string.Equals(u.BloodType?.Trim(), "A", StringComparison.OrdinalIgnoreCase)).Count(),
                    ["B"] = inTransitUnits.Where(u => string.Equals(u.BloodType?.Trim(), "B", StringComparison.OrdinalIgnoreCase)).Count(),
                    ["AB"] = inTransitUnits.Where(u => string.Equals(u.BloodType?.Trim(), "AB", StringComparison.OrdinalIgnoreCase)).Count()
                };

                var hospitalSummaries = hospitals.Select(h =>
                {
                    var hStocks = stockList.Where(s => s.HospitalId == h.id).ToList();
                    var hRequests = requests.Where(r => r.RequestingHospitalId == h.id).ToList();
                    var hInTransit = inTransitUnits.Where(u => u.HospitalId == h.id).ToList();

                    int hTotalStock = hStocks.Sum(s => s.Quantity);
                    var hStockByGroup = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase)
                    {
                        ["O"] = hStocks.Where(s => string.Equals(s.BloodGroup?.Trim(), "O", StringComparison.OrdinalIgnoreCase)).Sum(s => s.Quantity),
                        ["A"] = hStocks.Where(s => string.Equals(s.BloodGroup?.Trim(), "A", StringComparison.OrdinalIgnoreCase)).Sum(s => s.Quantity),
                        ["B"] = hStocks.Where(s => string.Equals(s.BloodGroup?.Trim(), "B", StringComparison.OrdinalIgnoreCase)).Sum(s => s.Quantity),
                        ["AB"] = hStocks.Where(s => string.Equals(s.BloodGroup?.Trim(), "AB", StringComparison.OrdinalIgnoreCase)).Sum(s => s.Quantity)
                    };

                    var hStockByProduct = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
                    foreach (var p in defaultProducts) hStockByProduct[p] = 0;
                    foreach (var s in hStocks)
                    {
                        if (string.IsNullOrWhiteSpace(s.ProductType)) continue;
                        var prodKey = s.ProductType.Trim().ToUpper();
                        hStockByProduct[prodKey] = hStockByProduct.GetValueOrDefault(prodKey, 0) + s.Quantity;
                    }

                    return new
                    {
                        HospitalId = h.id,
                        HospitalName = h.name,
                        HospitalType = h.type,
                        TotalStock = hTotalStock,
                        StockByGroup = hStockByGroup,
                        StockByProduct = hStockByProduct,
                        TotalRequests = hRequests.Count,
                        PendingRequests = hRequests.Count(r => nonTerminalStatuses.Contains(r.Status ?? string.Empty)),
                        OutstandingRequests = hRequests.Count(r =>
                            string.Equals(r.Status, "Outstanding", StringComparison.OrdinalIgnoreCase) ||
                            (r.OutstandingQuantity.HasValue && r.OutstandingQuantity.Value > 0 && !terminalStatuses.Contains(r.Status ?? string.Empty))),
                        InTransitRequests = hRequests.Count(r => string.Equals(r.Status, "Shipping", StringComparison.OrdinalIgnoreCase)),
                        InTransitBags = hInTransit.Count
                    };
                }).OrderBy(h => h.HospitalType == "HUB" ? 0 : h.HospitalType == "NODE" ? 1 : 2).ThenBy(h => h.HospitalName).ToList();

                var requestItems = requests.Select(r => new
                {
                    Id = r.Id,
                    HospitalId = r.RequestingHospitalId,
                    HospitalName = hospitals.FirstOrDefault(h => h.id == r.RequestingHospitalId)?.name ?? $"รพ. #{r.RequestingHospitalId}",
                    RequestType = r.RequestType,
                    PatientName = r.PatientName,
                    Diagnosis = r.Diagnosis,
                    BloodType = r.BloodType,
                    ProductCode = r.productCode,
                    Amount = r.Amount,
                    ApprovedQuantity = r.ApprovedQuantity,
                    OutstandingQuantity = r.OutstandingQuantity,
                    Status = r.Status,
                    CreatedAt = r.CreatedAt
                }).ToList();

                return Ok(new
                {
                    success = true,
                    scope = new
                    {
                        IsHub = IsHubAdmin,
                        FilteredHospitalId = targetHospitalId,
                        StartDate = startDate,
                        EndDate = endDate
                    },
                    kpi = new
                    {
                        // ใช้ชื่อ camelCase เพียงชุดเดียว เพื่อป้องกัน JSON property name ชนกัน
                        totalStockBags = totalStockQuantity,
                        totalRequestsInPeriod = totalRequests,
                        pendingRequests = pendingRequests,
                        outstandingRequests = outstandingRequests,
                        completedRequests = completedRequests,
                        cancelledRequests = cancelledRequests,
                        inTransitBags = totalInTransitBags,
                        inTransitRequests = inTransitRequests
                    },
                    stockByGroup = stockByGroup,
                    stockByProduct = stockByProduct,
                    inTransitBagsByGroup = inTransitBagsByGroup,
                    hospitalSummaries = hospitalSummaries,
                    requests = requestItems
                });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "เกิดข้อผิดพลาดในการสร้างรายงานภาพรวมสถานการณ์เลือด");
                return StatusCode(500, new { success = false, message = "เกิดข้อผิดพลาดในการสร้างรายงาน", error = ex.Message, details = ex.ToString() });
            }
        }

        // Phase 3.3: Movement history comes directly from one persisted history row per event.
        // Source/destination are intentionally not inferred because BloodUnitHistory has no such fields.
        [HttpGet("reports/blood-movement-history")]
        public async Task<IActionResult> GetBloodMovementHistoryReport(
            [FromQuery] DateTime? startDate,
            [FromQuery] DateTime? endDate,
            [FromQuery] string? bloodGroup,
            [FromQuery] string? productCode,
            [FromQuery] int? hospitalId)
        {
            int? targetHospitalId = hospitalId;
            if (!IsHubAdmin)
            {
                if (!CurrentHospitalId.HasValue)
                    return StatusCode(StatusCodes.Status403Forbidden,
                        new { success = false, message = "ไม่พบสังกัดโรงพยาบาลของผู้ใช้งาน" });
                targetHospitalId = CurrentHospitalId.Value;
            }

            var historyQuery = _context.BloodUnitHistories.AsNoTracking().AsQueryable();
            if (targetHospitalId.HasValue && targetHospitalId.Value > 0)
                historyQuery = historyQuery.Where(history => history.LocationId == targetHospitalId.Value);
            if (startDate.HasValue)
                historyQuery = historyQuery.Where(history => history.CreatedAt >= startDate.Value.Date);
            if (endDate.HasValue)
                historyQuery = historyQuery.Where(history => history.CreatedAt < endDate.Value.Date.AddDays(1));

            var query = from history in historyQuery
                        join unit in _context.BloodUnits.AsNoTracking() on history.BloodUnitId equals unit.Id
                        join hospital in _context.Hospitals.AsNoTracking() on history.LocationId equals hospital.id
                        join userRow in _context.Users.AsNoTracking() on history.UserId equals (int?)userRow.Id into userRows
                        from user in userRows.DefaultIfEmpty()
                        select new { history, unit, hospital, user };

            if (!string.IsNullOrWhiteSpace(bloodGroup))
                query = query.Where(row => row.unit.BloodType == bloodGroup.Trim());
            if (!string.IsNullOrWhiteSpace(productCode))
                query = query.Where(row => row.unit.ProductCode == productCode.Trim());

            var items = await query
                .OrderByDescending(row => row.history.CreatedAt)
                .ThenByDescending(row => row.history.Id)
                .Select(row => new
                {
                    historyId = row.history.Id,
                    createdAt = row.history.CreatedAt,
                    actionType = row.history.ActionType,
                    bagNumber = row.history.BagNumber,
                    bloodGroup = row.unit.BloodType,
                    productCode = row.unit.ProductCode,
                    locationHospitalId = row.history.LocationId,
                    locationHospitalName = row.hospital.name,
                    sourceHospitalName = (string?)null,
                    destinationHospitalName = (string?)null,
                    operatorName = row.user == null
                        ? null
                        : (row.user.FirstName + " " + row.user.LastName).Trim(),
                    oldStatus = row.history.OldStatus,
                    newStatus = row.history.NewStatus,
                    // ประวัติการใช้เลือดเก็บ HN / ชื่อผู้ป่วยในหมายเหตุ จึงไม่ส่งออกในรายงาน
                    remarks = row.history.ActionType == "Transfuse" || row.history.ActionType == "TransfuseCorrection"
                        || row.history.ActionType == "TransfuseUndo" || row.history.ActionType == "TransfuseUndone"
                        ? null
                        : row.history.Remarks
                })
                .ToListAsync();

            // Only HUB_ADMIN needs the province-wide hospital filter list.
            var hospitals = IsHubAdmin
                ? await _context.Hospitals.AsNoTracking()
                    .OrderBy(hospital => hospital.name)
                    .Select(hospital => new { id = hospital.id, name = hospital.name })
                    .ToListAsync()
                : await _context.Hospitals.AsNoTracking()
                    .Where(hospital => hospital.id == targetHospitalId)
                    .Select(hospital => new { id = hospital.id, name = hospital.name })
                    .ToListAsync();

            return Ok(new
            {
                success = true,
                scope = new { isHub = IsHubAdmin, filteredHospitalId = targetHospitalId },
                filters = new { startDate, endDate, bloodGroup, productCode },
                hospitals,
                items
            });
        }

        // Phase 3.2: Snapshot of expiry and loss indicators.
        // A unit is considered confirmed destroyed only when its persisted history explicitly records
        // a destruction/disposal action or status. Expired/non-available status alone is not a loss.
        [HttpGet("reports/expiry-monitoring")]
        public async Task<IActionResult> GetExpiryMonitoringReport([FromQuery] int? hospitalId)
        {
            int? targetHospitalId = hospitalId;
            if (!IsHubAdmin)
            {
                if (!CurrentHospitalId.HasValue)
                    return StatusCode(StatusCodes.Status403Forbidden,
                        new { success = false, message = "ไม่พบสังกัดโรงพยาบาลของผู้ใช้งาน" });
                targetHospitalId = CurrentHospitalId.Value;
            }

            var today = DateTime.Today;
            var warningEndDate = today.AddDays(7);

            // The evidence is limited to explicit words in the existing audit fields; do not infer
            // destruction from expiry date or generic statuses such as Issued/Approved/Unavailable.
            var destructionHistoryQuery = _context.BloodUnitHistories.AsNoTracking().AsQueryable();
            if (targetHospitalId.HasValue && targetHospitalId.Value > 0)
                destructionHistoryQuery = destructionHistoryQuery.Where(history => history.LocationId == targetHospitalId.Value);

            var destroyedUnitIds = await destructionHistoryQuery
                .Where(history =>
                    EF.Functions.Like(history.ActionType ?? string.Empty, "%destroy%") ||
                    EF.Functions.Like(history.ActionType ?? string.Empty, "%discard%") ||
                    EF.Functions.Like(history.ActionType ?? string.Empty, "%dispos%") ||
                    EF.Functions.Like(history.ActionType ?? string.Empty, "%write-off%") ||
                    EF.Functions.Like(history.ActionType ?? string.Empty, "%ทำลาย%") ||
                    EF.Functions.Like(history.ActionType ?? string.Empty, "%ตัดจำหน่าย%") ||
                    EF.Functions.Like(history.ActionType ?? string.Empty, "%กำจัด%") ||
                    EF.Functions.Like(history.NewStatus ?? string.Empty, "%destroy%") ||
                    EF.Functions.Like(history.NewStatus ?? string.Empty, "%discard%") ||
                    EF.Functions.Like(history.NewStatus ?? string.Empty, "%disposed%") ||
                    EF.Functions.Like(history.NewStatus ?? string.Empty, "%ทำลาย%") ||
                    EF.Functions.Like(history.NewStatus ?? string.Empty, "%ตัดจำหน่าย%") ||
                    EF.Functions.Like(history.NewStatus ?? string.Empty, "%กำจัด%") ||
                    EF.Functions.Like(history.Remarks ?? string.Empty, "%destroyed%") ||
                    EF.Functions.Like(history.Remarks ?? string.Empty, "%discarded%") ||
                    EF.Functions.Like(history.Remarks ?? string.Empty, "%disposed%") ||
                    EF.Functions.Like(history.Remarks ?? string.Empty, "%written off%") ||
                    EF.Functions.Like(history.Remarks ?? string.Empty, "%ทำลายแล้ว%") ||
                    EF.Functions.Like(history.Remarks ?? string.Empty, "%ทำลายเรียบร้อย%") ||
                    EF.Functions.Like(history.Remarks ?? string.Empty, "%ตัดจำหน่ายแล้ว%") ||
                    EF.Functions.Like(history.Remarks ?? string.Empty, "%กำจัดแล้ว%"))
                .Select(history => history.BloodUnitId)
                .Distinct()
                .ToListAsync();

            var query = _context.BloodUnits.AsNoTracking().AsQueryable();
            if (targetHospitalId.HasValue && targetHospitalId.Value > 0)
                query = query.Where(unit => unit.HospitalId == targetHospitalId.Value);

            query = query.Where(unit =>
                unit.Status != "Available" ||
                unit.ExpiryDate.Date <= warningEndDate ||
                destroyedUnitIds.Contains(unit.Id));

            var units = await query
                .OrderBy(unit => unit.ExpiryDate)
                .ThenBy(unit => unit.HospitalId)
                .Select(unit => new
                {
                    unit.Id,
                    unit.BagNumber,
                    unit.BloodType,
                    unit.ProductCode,
                    unit.ExpiryDate,
                    unit.Status,
                    unit.HospitalId
                })
                .ToListAsync();

            var hospitals = await _context.Hospitals.AsNoTracking()
                .Where(hospital => targetHospitalId == null || hospital.id == targetHospitalId.Value)
                .ToDictionaryAsync(hospital => hospital.id, hospital => hospital.name);

            var items = units.Select(unit =>
            {
                var isConfirmedDestroyed = destroyedUnitIds.Contains(unit.Id);
                var isAvailable = string.Equals(unit.Status, "Available", StringComparison.OrdinalIgnoreCase);
                var isExpired = unit.ExpiryDate.Date < today;
                var category = isConfirmedDestroyed
                    ? "DestroyedConfirmed"
                    : isAvailable
                        ? (isExpired ? "Expired" : "NearExpiry")
                        : (isExpired ? "RequiresVerification" : "Unavailable");

                return new
                {
                    unit.Id,
                    unit.BagNumber,
                    unit.BloodType,
                    unit.ProductCode,
                    ExpiryDate = unit.ExpiryDate.ToString("yyyy-MM-dd"),
                    unit.Status,
                    unit.HospitalId,
                    HospitalName = hospitals.GetValueOrDefault(unit.HospitalId, $"รพ. #{unit.HospitalId}"),
                    DaysUntilExpiry = (unit.ExpiryDate.Date - today).Days,
                    Category = category
                };
            }).ToList();

            return Ok(new
            {
                success = true,
                scope = new { isHub = IsHubAdmin, filteredHospitalId = targetHospitalId },
                asOfDate = today.ToString("yyyy-MM-dd"),
                warningDays = 7,
                kpi = new
                {
                    nearExpiryCount = items.Count(item => item.Category == "NearExpiry"),
                    expiredCount = items.Count(item => item.Category == "Expired"),
                    destroyedConfirmedCount = items.Count(item => item.Category == "DestroyedConfirmed"),
                    requiresVerificationCount = items.Count(item => item.Category == "RequiresVerification"),
                    unavailableCount = items.Count(item => item.Category == "Unavailable")
                },
                items
            });
        }

        // Phase 2: Blood Demand & Shortage report
        // Uses real BloodRequests data; cancelled/rejected/expired requests are excluded from demand totals.
        [HttpGet("reports/blood-demand-shortage")]
        public async Task<IActionResult> GetBloodDemandShortageReport(
            [FromQuery] DateTime? startDate,
            [FromQuery] DateTime? endDate,
            [FromQuery] int? hospitalId)
        {
            try
            {
                int? targetHospitalId = hospitalId;
                if (!IsHubAdmin)
                {
                    if (!CurrentHospitalId.HasValue)
                        return StatusCode(StatusCodes.Status403Forbidden, new { success = false, message = "ไม่พบสังกัดโรงพยาบาลของผู้ใช้งาน" });
                    targetHospitalId = CurrentHospitalId.Value;
                }

                var query = _context.BloodRequests.AsNoTracking().AsQueryable();
                if (targetHospitalId.HasValue && targetHospitalId.Value > 0)
                    query = query.Where(r => r.RequestingHospitalId == targetHospitalId.Value);
                if (startDate.HasValue)
                    query = query.Where(r => r.CreatedAt >= startDate.Value.Date);
                if (endDate.HasValue)
                    query = query.Where(r => r.CreatedAt < endDate.Value.Date.AddDays(1));

                var excludedStatuses = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
                    { "Cancelled", "Rejected", "PickupExpired", "Expired" };
                var allRequests = await query.OrderByDescending(r => r.CreatedAt).ToListAsync();
                var eligible = allRequests.Where(r => !excludedStatuses.Contains(r.Status ?? string.Empty)).ToList();
                var hospitals = await _context.Hospitals.AsNoTracking().ToDictionaryAsync(h => h.id, h => h.name);

                string HospitalName(int id) => hospitals.TryGetValue(id, out var name) ? name : $"รพ. #{id}";
                var details = eligible.Select(r => new
                {
                    requestId = r.Id,
                    hospitalId = r.RequestingHospitalId,
                    hospitalName = HospitalName(r.RequestingHospitalId),
                    requestType = r.RequestType,
                    productCode = r.productCode ?? "ไม่ระบุ",
                    bloodGroup = r.BloodType ?? "ไม่ระบุ",
                    requestedBags = Math.Max(0, r.Amount),
                    approvedBags = Math.Max(0, Math.Min(r.Amount, r.ApprovedQuantity ?? 0)),
                    outstandingBags = Math.Max(0, r.OutstandingQuantity ?? (r.Amount - (r.ApprovedQuantity ?? 0))),
                    status = r.Status ?? "ไม่ระบุ",
                    requestDate = r.CreatedAt
                }).ToList();

                var totalRequested = details.Sum(x => x.requestedBags);
                var totalApproved = details.Sum(x => x.approvedBags);
                var totalOutstanding = details.Sum(x => x.outstandingBags);
                var pendingStatuses = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
                    { "Submitted", "Acknowledged", "Approved", "Shipping", "Outstanding" };

                var byHospital = details.GroupBy(x => new { x.hospitalId, x.hospitalName })
                    .Select(g => new { hospitalId = g.Key.hospitalId, hospitalName = g.Key.hospitalName,
                        requestCount = g.Count(), requestedBags = g.Sum(x => x.requestedBags),
                        approvedBags = g.Sum(x => x.approvedBags), outstandingBags = g.Sum(x => x.outstandingBags) })
                    .OrderByDescending(x => x.outstandingBags).ThenByDescending(x => x.requestedBags).ToList();

                var byProduct = details.GroupBy(x => x.productCode)
                    .Select(g => new { productCode = g.Key, requestCount = g.Count(), requestedBags = g.Sum(x => x.requestedBags),
                        approvedBags = g.Sum(x => x.approvedBags), outstandingBags = g.Sum(x => x.outstandingBags) })
                    .OrderByDescending(x => x.requestedBags).ToList();

                var byBloodGroup = details.GroupBy(x => x.bloodGroup)
                    .Select(g => new { bloodGroup = g.Key, requestCount = g.Count(), requestedBags = g.Sum(x => x.requestedBags),
                        approvedBags = g.Sum(x => x.approvedBags), outstandingBags = g.Sum(x => x.outstandingBags) })
                    .OrderByDescending(x => x.requestedBags).ToList();

                var monthlyTrend = details
                    .Where(x => x.requestDate.HasValue)
                    .GroupBy(x => new
                    {
                        year = x.requestDate.Value.Year,
                        month = x.requestDate.Value.Month
                    })
                    .Select(g => new
                    {
                        year = g.Key.year,
                        month = g.Key.month,
                        monthLabel = $"{g.Key.year}-{g.Key.month:00}",
                        requestCount = g.Count(),
                        requestedBags = g.Sum(x => x.requestedBags),
                        approvedBags = g.Sum(x => x.approvedBags),
                        outstandingBags = g.Sum(x => x.outstandingBags)
                    })
                    .OrderBy(x => x.year)
                    .ThenBy(x => x.month)
                    .ToList();

                return Ok(new {
                    success = true,
                    scope = new { isHub = IsHubAdmin, filteredHospitalId = targetHospitalId, startDate, endDate },
                    kpi = new { requestCount = details.Count, pendingRequestCount = details.Count(x => pendingStatuses.Contains(x.status)),
                        requestedBags = totalRequested, approvedBags = totalApproved, outstandingBags = totalOutstanding,
                        fulfillmentPercent = totalRequested > 0 ? Math.Round((double)totalApproved * 100.0 / totalRequested, 1) : 0 },
                    byHospital, byProduct, byBloodGroup, monthlyTrend, requests = details
                });
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "เกิดข้อผิดพลาดในการสร้างรายงานความต้องการเลือดและภาวะขาดแคลน");
                return StatusCode(500, new { success = false, message = "ไม่สามารถสร้างรายงานความต้องการเลือดได้", error = ex.Message });
            }
        }

        [HttpGet("requests/approved-summary")]
        public async Task<IActionResult> GetApprovedSummary([FromQuery] int? hospitalId)
        {
            try
            {
                var query = _context.BloodRequests.Where(r => r.Status == "Approved" || r.Status == "Shipping" || r.Status == "Outstanding");

                if (hospitalId.HasValue && hospitalId.Value > 0)
                {
                    query = query.Where(r => r.RequestingHospitalId == hospitalId.Value);
                }

                var approvedRequests = await query.ToListAsync();

                int totalApprovedRequests = approvedRequests.Count;
                int totalApprovedUnits = approvedRequests.Sum(r => r.Amount);

                var approvedRequestIds = approvedRequests.Select(r => r.Id).ToList();
                int actualDispensedBagsCount = await _context.BloodUnits
                    .CountAsync(u => u.BloodRequestId.HasValue && approvedRequestIds.Contains(u.BloodRequestId.Value));

                return Ok(new
                {
                    success = true,
                    totalApprovedRequests = totalApprovedRequests,
                    totalApprovedUnits = totalApprovedUnits,
                    actualDispensedBags = actualDispensedBagsCount
                });
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, error = ex.Message });
            }
        }

        [HttpGet("exchange/matched-history/{hospitalId}")]
        public async Task<IActionResult> GetMatchedExchangeHistory(int hospitalId)
        {
            try
            {
                var history = await _context.BloodExchangePosts
                    .Where(p => p.Status == "MATCHED" || p.Status == "COMPLETED")
                    .OrderByDescending(p => p.MatchedAt)
                    .ToListAsync();

                return Ok(history);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { success = false, message = "Error loading matched history", error = ex.Message });
            }
        }

        [HttpGet("requests/read-ids/{userId}")]
        public async Task<IActionResult> GetReadRequestIds(int userId)
        {
            if (!CanAccessUser(userId)) return ForbiddenScope();

            try
            {
                var readIds = await _context.BloodRequestReadLogs
                    .Where(x => x.UserId == userId)
                    .Select(x => x.RequestId)
                    .ToListAsync();

                return Ok(readIds);
            }
            catch (Exception ex)
            {
                return StatusCode(500, new { message = "เกิดข้อผิดพลาดในการดึงประวัติการอ่าน", error = ex.Message });
            }
        }

        public class ReadLogDto
        {
            public int RequestId { get; set; }
            public int UserId { get; set; }
            public int HospitalId { get; set; }
        }

        public class DispenseRefillDto
        {
            public string BagNumbers { get; set; } = string.Empty;
            public DateTime? DispensedDate { get; set; }
            public string? DispensedBy { get; set; }
        }

        public class BloodRequestCreateV2Dto
        {
            public int RequestingHospitalId { get; set; }
            public string RequestType { get; set; } = "Patient";
            public string? PatientName { get; set; }
            public string? Diagnosis { get; set; }
            public decimal? HbLevel { get; set; }
            public decimal? HctLevel { get; set; }
            public string? RequestReason { get; set; }
            public string? AllergyHistory { get; set; }
            public string Urgency { get; set; } = "Normal";
            public string BloodType { get; set; } = "O";
            public string ProductCode { get; set; } = "PRC";
            public int Amount { get; set; }
            public List<DonorItemDto>? Donors { get; set; }
        }

        public class BloodRequestBatchCreateDto
        {
            public int RequestingHospitalId { get; set; }
            public string? RequestReason { get; set; }
            public string Urgency { get; set; } = "Normal";
            public List<BloodRequestBatchItemDto>? Items { get; set; }
        }

        public class BloodRequestBatchItemDto
        {
            public string? BloodType { get; set; }
            public string? ProductCode { get; set; }
            public int Amount { get; set; }
        }

        public class DonorItemDto
        {
            public string RelativeName { get; set; } = string.Empty;
            public string? Relationship { get; set; }
            public string? Telephone { get; set; }
            public DateTime? DonationDate { get; set; }
            public string? DonationBagNumber { get; set; }
            public int? DonationHospitalId { get; set; }
            public string? Remark { get; set; }
        }

        public class ApproveV2Payload
        {
            public int ApprovedQuantity { get; set; }
            public string? OutstandingRemark { get; set; }
            public List<string>? BagNumbers { get; set; }
        }

        public class CancelRequestDto
        {
            public int UserId { get; set; }
            public int HospitalId { get; set; }
            public string Reason { get; set; } = string.Empty;
        }

        public class ReorderRequestDto
        {
            // จำนวนชั่วโมงที่ต่อ (1–48); ไม่ส่งมา = 48
            public int? ExtendHours { get; set; }
        }

        public class ReplaceBagDto
        {
            public string? OldBagNumber { get; set; }
            public string? NewBagNumber { get; set; }
            public string? Reason { get; set; }
        }

        public class RemoveBagDto
        {
            public string? BagNumber { get; set; }
            public string? Reason { get; set; }
        }

        public class BagCorrectionReasonDto
        {
            public string? Reason { get; set; }
        }

        public class RequestEditDto
        {
            public string? PatientName { get; set; }
            public string? Diagnosis { get; set; }
            public decimal? HbLevel { get; set; }
            public decimal? HctLevel { get; set; }
            public string? AllergyHistory { get; set; }
            public string? RequestReason { get; set; }
            public string? Urgency { get; set; }
            public string? BloodType { get; set; }
            public string? ProductCode { get; set; }
            public int? Amount { get; set; }
            public List<RequestEditDonorDto>? Donors { get; set; }
            public string? Reason { get; set; }
            // สถานะที่หน้าบ้านเห็นตอนเปิดฟอร์ม — ถ้าเปลี่ยนไประหว่างแก้ไขจะปฏิเสธ
            public string? ExpectedStatus { get; set; }
        }

        public class TransfusionCorrectionDto
        {
            public string? PatientId { get; set; }
            public string? PatientName { get; set; }
            public string? Ward { get; set; }
            public decimal? HbLevel { get; set; }
            public decimal? HctLevel { get; set; }
            public string? Reason { get; set; }
        }

        public class IntakeCorrectionDto
        {
            public string? BagNumber { get; set; }
            public string? ProductCode { get; set; }
            public string? BloodType { get; set; }
            public string? Source { get; set; }
            public DateTime? ExpiryDate { get; set; }
            public string? Reason { get; set; }
        }

        public class RequestEditDonorDto
        {
            public int? Id { get; set; }
            public string RelativeName { get; set; } = string.Empty;
            public string? Relationship { get; set; }
            public string? Telephone { get; set; }
            public DateTime? DonationDate { get; set; }
            public string? DonationBagNumber { get; set; }
            public int? DonationHospitalId { get; set; }
            public string? Remark { get; set; }
        }

        public class UseBagPayload
        {
            public string? PatientId { get; set; }
            public string? PatientName { get; set; }
            public string? Diagnosis { get; set; }
            public string? Ward { get; set; }
            public decimal? HbLevel { get; set; }
            public decimal? HctLevel { get; set; }
            public int? UserId { get; set; }
        }

        public class ApprovePayload
        {
            public List<string> BagNumbers { get; set; } = new List<string>();
            public int DeadlineHours { get; set; } = 48;
        }

        public class ReceiveBloodRequestPayload
        {
            public List<string> BagNumbers { get; set; } = new List<string>();
            public Dictionary<string, DateTime>? ExpiryDates { get; set; }
        }

        public class BloodProductDto
        {
            public string ProductCode { get; set; }
            public string ProductName { get; set; }
        }

        public class UserViewPayload
        {
            public int UserId { get; set; }
            public List<int>? HiddenHospitalIds { get; set; } = new List<int>();
            public Dictionary<string, string[]>? HiddenProductNames { get; set; } = new Dictionary<string, string[]>();
        }

        public class UserRegisterPayload
        {
            public string Username { get; set; }
            public string Password { get; set; }
            public string Role { get; set; }
            public int hospital_id { get; set; }
            public string Firstname { get; set; }
            public string Lastname { get; set; }
            public string? NationId { get; set; }
        }

        public class ExchangePostCreateDto
        {
            public string BagNumber { get; set; }
            public string BloodType { get; set; }
            public string Rh { get; set; }
            public string ProductCode { get; set; }
            public DateTime? ExpiryDate { get; set; }
            public int FromHospitalId { get; set; }
            public string Note { get; set; }
            public string UrgencyLevel { get; set; }
            // ถุงที่ไม่ได้อยู่ในระบบ: นับอยู่ในยอดคลังแล้วหรือไม่ (ใช้ตัดสินว่าจะตัดยอดตอนจับคู่)
            public bool? CountedInStock { get; set; }
        }

        public class ExchangePostEditDto
        {
            public string BagNumber { get; set; } = string.Empty;
            public string BloodType { get; set; } = "O";
            public string ProductCode { get; set; } = "PRC";
            public DateTime? ExpiryDate { get; set; }
            public string? Note { get; set; }
            public string? UrgencyLevel { get; set; }
            // เหตุผลการแก้ไข (ไม่บังคับ) — เก็บในประวัติการแก้ไขประกาศ
            public string? EditReason { get; set; }
            // ถุงที่ไม่ได้อยู่ในระบบ: นับอยู่ในยอดคลังแล้วหรือไม่ (ใช้ตัดสินว่าจะตัดยอดตอนจับคู่)
            public bool? CountedInStock { get; set; }
        }

        public class ExchangePostCancelDto
        {
            public string Reason { get; set; } = string.Empty;
        }

        public class ExchangeMatchDto
        {
            public int MatchingHospitalId { get; set; }
            // ถุงที่โรงพยาบาลผู้กดรับส่งกลับให้ผู้ประกาศ (แลกหนึ่งต่อหนึ่ง) — ไม่ส่งมา = รับอย่างเดียว
            public ExchangeReturnBagDto? ReturnBag { get; set; }
        }

        public class ExchangeReturnBagDto
        {
            public string BagNumber { get; set; } = string.Empty;
            public string BloodType { get; set; } = string.Empty;
            public string? ProductCode { get; set; }
            public DateTime? ExpiryDate { get; set; }
            // ถุงที่ไม่ได้อยู่ในระบบ: นับอยู่ในยอดคลังแล้วหรือไม่ (ใช้ตัดสินว่าจะตัดยอดผู้ส่งกลับ)
            public bool? CountedInStock { get; set; }
        }

        public class MinStockUpdateRequest
        {
            public int HospitalId { get; set; }
            public string ProductCode { get; set; }
            public int MinO { get; set; }
            public int LimitO { get; set; }
            public int MinA { get; set; }
            public int LimitA { get; set; }
            public int MinB { get; set; }
            public int LimitB { get; set; }
            public int MinAb { get; set; }
            public int LimitAb { get; set; }
        }

        public class StockQuantityUpdateDto
        {
            public int HospitalId { get; set; }
            public string ProductType { get; set; } = string.Empty;
            public string BloodGroup { get; set; } = string.Empty;
            public string Source { get; set; } = "CENTER";
            public int Quantity { get; set; }
        }

        public class UserUpdatePayload
        {
            public string? Password { get; set; }
            public string Role { get; set; }
            public int hospital_id { get; set; }
            public string Firstname { get; set; }
            public string Lastname { get; set; }
            public string? NationId { get; set; }
            [JsonPropertyName("OneplatformToken")] public string? OneplatformToken { get; set; }
            [JsonPropertyName("IsReceiveAlert")] public bool IsReceiveAlert { get; set; }
        }

        public class RejectRequestDto { public string Reason { get; set; } }
        public class UserViewDto { public int UserId { get; set; } public int RequestId { get; set; } }

        public class PatientRefillDto
        {
            public string? RefillNumber { get; set; }
            public string PatientIdCard { get; set; } = string.Empty;
            public string PatientName { get; set; } = string.Empty;
            public string? Hn { get; set; }
            public string? BloodType { get; set; }
            public string? ProductCode { get; set; }
            public int Amount { get; set; } = 1;
            public string? BagNumbers { get; set; }
            public string? PatientPhone { get; set; }
            public int DestinationHospitalId { get; set; }
            public DateTime AppointmentDate { get; set; }
            public DateTime PickupStartDate { get; set; }
            public DateTime PickupEndDate { get; set; }
            public string? CreatedBy { get; set; }
        }

        public class DispenseDto
        {
            public string BagNumbers { get; set; }
            public DateTime DispensedDate { get; set; }
            public string DispensedBy { get; set; }
        }

        public class AcknowledgeRefillDto
        {
            // yyyy-MM-dd
            public string? PlannedPickupDate { get; set; }
        }

        public class TransfuseDto
        {
            public DateTime? TransfusedDate { get; set; }
            public string? TransfusedBy { get; set; }
        }
    }
}
