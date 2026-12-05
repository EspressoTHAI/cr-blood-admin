using System.Data;
using CrBloodBank.Api.Data;
using CrBloodBank.Api.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RBUAPI.Models;

namespace CrBloodBank.Api.Controllers
{
    [ApiController]
    [Route("api/reports")]
    [Authorize]
    public sealed class ReportsController : ControllerBase
    {
        private const int MaxRequestDetails = 2000;
        private readonly AppDbContext _context;

        public ReportsController(AppDbContext context)
        {
            _context = context;
        }

        [HttpGet("provincial-overview")]
        public async Task<IActionResult> GetProvincialOverview(
            [FromQuery] DateTime? startDate,
            [FromQuery] DateTime? endDate,
            [FromQuery] int? hospitalId,
            [FromQuery] int? limit,
            CancellationToken cancellationToken)
        {
            if (startDate.HasValue && endDate.HasValue && startDate.Value.Date > endDate.Value.Date)
                return BadRequest(new { success = false, message = "วันเริ่มต้นต้องไม่อยู่หลังวันสิ้นสุด" });

            var isHubAdmin = User.IsInRole("HUB_ADMIN");
            int? scopedHospitalId = hospitalId;
            if (!isHubAdmin)
            {
                var claimValue = User.FindFirst("hospital_id")?.Value;
                if (!int.TryParse(claimValue, out var currentHospitalId) || currentHospitalId <= 0)
                    return StatusCode(StatusCodes.Status403Forbidden, new { success = false, message = "ไม่พบโรงพยาบาลของผู้ใช้งาน" });

                scopedHospitalId = currentHospitalId;
            }
            else if (scopedHospitalId is <= 0)
            {
                scopedHospitalId = null;
            }

            var requestLimit = Math.Clamp(limit ?? MaxRequestDetails, 1, MaxRequestDetails);
            var hospitalsQuery = _context.Hospitals.AsNoTracking().AsQueryable();
            if (scopedHospitalId.HasValue)
                hospitalsQuery = hospitalsQuery.Where(hospital => hospital.id == scopedHospitalId.Value);

            var hospitals = await hospitalsQuery
                .OrderBy(hospital => hospital.name)
                .Select(hospital => new
                {
                    hospitalId = hospital.id,
                    hospitalName = hospital.name,
                    hospitalType = hospital.type
                })
                .ToListAsync(cancellationToken);
            var requestQuery = _context.BloodRequests.AsNoTracking().AsQueryable();
            if (scopedHospitalId.HasValue)
                requestQuery = requestQuery.Where(request => request.RequestingHospitalId == scopedHospitalId.Value);
            if (startDate.HasValue)
            {
                var start = startDate.Value.Date;
                requestQuery = requestQuery.Where(request => request.CreatedAt >= start);
            }
            if (endDate.HasValue)
            {
                var endExclusive = endDate.Value.Date.AddDays(1);
                requestQuery = requestQuery.Where(request => request.CreatedAt < endExclusive);
            }

            var requestSummaries = await requestQuery
                .GroupBy(request => request.RequestingHospitalId)
                .Select(group => new
                {
                    hospitalId = group.Key,
                    totalRequests = group.Count(),
                    pendingRequests = group.Count(request => request.Status == "Submitted" || request.Status == "Acknowledged" || request.Status == "Approved" || request.Status == "Shipping" || request.Status == "Outstanding"),
                    outstandingRequests = group.Count(request => request.Status == "Outstanding" || (request.OutstandingQuantity > 0 && request.Status != "Cancelled" && request.Status != "Rejected" && request.Status != "PickupExpired" && request.Status != "Completed")),
                    completedRequests = group.Count(request => request.Status == "Completed"),
                    cancelledRequests = group.Count(request => request.Status == "Cancelled" || request.Status == "Rejected" || request.Status == "PickupExpired"),
                    inTransitRequests = group.Count(request => request.Status == "Shipping")
                })
                .ToListAsync(cancellationToken);

            var requestDetailsQuery = requestQuery
                .OrderByDescending(request => request.CreatedAt)
                .ThenByDescending(request => request.Id)
                .Select(request => new
                {
                    id = request.Id,
                    hospitalId = request.RequestingHospitalId,
                    requestType = request.RequestType,
                    // ไม่ดึงชื่อผู้ป่วยและการวินิจฉัย (รายงานภาพรวมไม่แสดงข้อมูลผู้ป่วย)
                    bloodType = request.BloodType,
                    productCode = request.productCode,
                    amount = request.Amount,
                    approvedQuantity = request.ApprovedQuantity,
                    outstandingQuantity = request.OutstandingQuantity,
                    status = request.Status,
                    createdAt = request.CreatedAt
                });
            var requestDetails = await requestDetailsQuery
                .Take(requestLimit + 1)
                .ToListAsync(cancellationToken);
            var isTruncated = requestDetails.Count > requestLimit;
            if (isTruncated)
                requestDetails.RemoveAt(requestDetails.Count - 1);

            var requestCountByHospital = requestSummaries.ToDictionary(summary => summary.hospitalId);
            var stockRows = await ReadStockSummaryAsync(scopedHospitalId, cancellationToken);
            // ชนิดผลิตภัณฑ์ที่ต้องแสดงแม้ยอดเป็น 0: ใช้ทะเบียน bloodproducts ถ้าไม่มีข้อมูลใช้ค่าเดิม PRC / FFP / PC / CRYO
            var registeredProductCodes = await _context.BloodProducts
                .AsNoTracking()
                .Select(product => product.ProductCode)
                .ToListAsync(cancellationToken);
            var defaultProductKeys = registeredProductCodes
                .Where(code => !string.IsNullOrWhiteSpace(code))
                .Select(code => code.Trim())
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToArray();
            if (defaultProductKeys.Length == 0)
                defaultProductKeys = new[] { "PRC", "FFP", "PC", "CRYO" };
            var inTransitRows = await _context.BloodUnits
                .AsNoTracking()
                .Where(unit => unit.Status == "InTransit" && (!scopedHospitalId.HasValue || unit.HospitalId == scopedHospitalId.Value))
                .GroupBy(unit => new { unit.HospitalId, unit.BloodType })
                .Select(group => new TransitSummaryRow(group.Key.HospitalId, group.Key.BloodType, group.Count()))
                .ToListAsync(cancellationToken);

            // ค่าขั้นต่ำจาก hospital_min_stocks: คอลัมน์ใน DB เป็น nullable จึง project เป็น int? แล้วถือว่า null = 0
            // ตารางไม่มี unique key (hospital_id, product_code) ถ้ามีแถวซ้ำใช้แถวที่ id มากที่สุด
            var minStockQuery = _context.HospitalMinStocks.AsNoTracking().AsQueryable();
            if (scopedHospitalId.HasValue)
                minStockQuery = minStockQuery.Where(min => min.HospitalId == scopedHospitalId.Value);
            var minStockRows = await minStockQuery
                .Select(min => new
                {
                    min.Id,
                    min.HospitalId,
                    min.ProductCode,
                    MinO = (int?)min.MinO,
                    MinA = (int?)min.MinA,
                    MinB = (int?)min.MinB,
                    MinAb = (int?)min.MinAb
                })
                .ToListAsync(cancellationToken);
            var minStockByHospital = minStockRows
                .Where(row => !string.IsNullOrWhiteSpace(row.ProductCode))
                .GroupBy(row => row.HospitalId)
                .ToDictionary(
                    hospitalGroup => hospitalGroup.Key,
                    hospitalGroup => hospitalGroup
                        .GroupBy(row => row.ProductCode!.Trim().ToUpperInvariant())
                        .ToDictionary(
                            productGroup => productGroup.Key,
                            productGroup =>
                            {
                                var latest = productGroup.OrderByDescending(row => row.Id).First();
                                return new Dictionary<string, int>
                                {
                                    ["O"] = Math.Max(0, latest.MinO ?? 0),
                                    ["A"] = Math.Max(0, latest.MinA ?? 0),
                                    ["B"] = Math.Max(0, latest.MinB ?? 0),
                                    ["AB"] = Math.Max(0, latest.MinAb ?? 0)
                                };
                            }));

            var stockByHospital = stockRows.GroupBy(row => row.HospitalId).ToDictionary(group => group.Key, group => group.ToList());
            var transitByHospital = inTransitRows.GroupBy(row => row.HospitalId).ToDictionary(group => group.Key, group => group.ToList());
            var hospitalSummaries = hospitals.Select(hospital =>
            {
                var stocks = stockByHospital.GetValueOrDefault(hospital.hospitalId) ?? new List<StockSummaryRow>();
                var transit = transitByHospital.GetValueOrDefault(hospital.hospitalId) ?? new List<TransitSummaryRow>();
                requestCountByHospital.TryGetValue(hospital.hospitalId, out var requests);
                var stockByGroup = BuildQuantityMap(stocks, row => row.BloodGroup, new[] { "O", "A", "B", "AB" });
                var stockByProduct = BuildQuantityMap(stocks, row => row.ProductCode, defaultProductKeys);
                var transitByGroup = transit.ToDictionary(row => row.BloodGroup ?? "", row => row.Quantity, StringComparer.OrdinalIgnoreCase);
                return new
                {
                    hospitalId = hospital.hospitalId,
                    hospitalName = hospital.hospitalName,
                    hospitalType = hospital.hospitalType,
                    totalStock = stocks.Sum(row => row.Quantity),
                    stockByGroup,
                    stockByProduct,
                    totalRequests = requests?.totalRequests ?? 0,
                    pendingRequests = requests?.pendingRequests ?? 0,
                    outstandingRequests = requests?.outstandingRequests ?? 0,
                    inTransitRequests = requests?.inTransitRequests ?? 0,
                    inTransitBags = transit.Sum(row => row.Quantity),
                    transitByGroup,
                    minStock = minStockByHospital.GetValueOrDefault(hospital.hospitalId) ?? new Dictionary<string, Dictionary<string, int>>(),
                    stockByProductAndGroup = stocks
                        .Where(row => row.ProductCode.Length > 0)
                        .GroupBy(row => row.ProductCode)
                        .ToDictionary(
                            productGroup => productGroup.Key,
                            productGroup => new[] { "O", "A", "B", "AB" }.ToDictionary(
                                group => group,
                                group => productGroup.Where(row => row.BloodGroup == group).Sum(row => row.Quantity)))
                };
            })
            .OrderBy(hospital => hospital.hospitalType == "HUB" ? 0 : hospital.hospitalType == "NODE" ? 1 : 2)
            .ThenBy(hospital => hospital.hospitalName)
            .ToList();

            var stockByGroupOverall = BuildQuantityMap(stockRows, row => row.BloodGroup, new[] { "O", "A", "B", "AB" });
            var stockByProductOverall = BuildQuantityMap(stockRows, row => row.ProductCode, defaultProductKeys);
            var transitByGroupOverall = inTransitRows
                .GroupBy(row => row.BloodGroup ?? "", StringComparer.OrdinalIgnoreCase)
                .ToDictionary(group => group.Key, group => group.Sum(row => row.Quantity), StringComparer.OrdinalIgnoreCase);
            var hospitalNames = hospitals.ToDictionary(hospital => hospital.hospitalId, hospital => hospital.hospitalName);
            var requests = requestDetails.Select(request => new
            {
                request.id,
                request.hospitalId,
                hospitalName = hospitalNames.GetValueOrDefault(request.hospitalId, $"รพ. #{request.hospitalId}"),
                request.requestType,
                request.bloodType,
                request.productCode,
                request.amount,
                request.approvedQuantity,
                request.outstandingQuantity,
                request.status,
                request.createdAt
            }).ToList();

            var totalRequests = requestSummaries.Sum(summary => summary.totalRequests);
            // HUB_ADMIN เห็นตัวชี้วัดระดับเครือข่ายเสมอ (ไม่ใช้ตัวกรอง รพ.) ส่วนผู้ใช้อื่นเห็นเฉพาะ รพ. ตัวเอง
            var kpi2569 = isHubAdmin
                ? await BuildCommunityDonorKpiAsync(startDate, endDate, cancellationToken)
                : await BuildOwnHospitalDonorKpiAsync(scopedHospitalId!.Value, startDate, endDate, cancellationToken);
            return Ok(new
            {
                success = true,
                kpi2569,
                scope = new { isHub = isHubAdmin, filteredHospitalId = scopedHospitalId, startDate, endDate },
                kpi = new
                {
                    totalStockBags = stockRows.Sum(row => row.Quantity),
                    totalRequestsInPeriod = totalRequests,
                    pendingRequests = requestSummaries.Sum(summary => summary.pendingRequests),
                    outstandingRequests = requestSummaries.Sum(summary => summary.outstandingRequests),
                    completedRequests = requestSummaries.Sum(summary => summary.completedRequests),
                    cancelledRequests = requestSummaries.Sum(summary => summary.cancelledRequests),
                    inTransitBags = inTransitRows.Sum(row => row.Quantity),
                    inTransitRequests = requestSummaries.Sum(summary => summary.inTransitRequests)
                },
                stockByGroup = stockByGroupOverall,
                stockByProduct = stockByProductOverall,
                inTransitBagsByGroup = transitByGroupOverall,
                hospitalSummaries,
                requests,
                totalRequestCount = totalRequests,
                limit = requestLimit,
                isTruncated
            });
        }

        [HttpGet("blood-demand-shortage")]
        public async Task<IActionResult> GetBloodDemandShortage(
            [FromQuery] DateTime? startDate,
            [FromQuery] DateTime? endDate,
            [FromQuery] int? hospitalId,
            [FromQuery] int? limit,
            CancellationToken cancellationToken)
        {
            if (startDate.HasValue && endDate.HasValue && startDate.Value.Date > endDate.Value.Date)
                return BadRequest(new { success = false, message = "วันเริ่มต้นต้องไม่อยู่หลังวันสิ้นสุด" });

            var isHubAdmin = User.IsInRole("HUB_ADMIN");
            int? scopedHospitalId = hospitalId;
            if (!isHubAdmin)
            {
                var claimValue = User.FindFirst("hospital_id")?.Value;
                if (!int.TryParse(claimValue, out var currentHospitalId) || currentHospitalId <= 0)
                    return StatusCode(StatusCodes.Status403Forbidden, new { success = false, message = "ไม่พบโรงพยาบาลของผู้ใช้งาน" });

                scopedHospitalId = currentHospitalId;
            }
            else if (scopedHospitalId is <= 0)
            {
                scopedHospitalId = null;
            }

            var detailLimit = Math.Clamp(limit ?? MaxRequestDetails, 1, MaxRequestDetails);
            var excludedStatuses = new[] { "cancelled", "rejected", "expired", "pickupexpired" };
            var requestQuery = _context.BloodRequests.AsNoTracking().AsQueryable();
            if (scopedHospitalId.HasValue)
                requestQuery = requestQuery.Where(request => request.RequestingHospitalId == scopedHospitalId.Value);

            // Demand is grouped by request creation date. Date-only query values are interpreted
            // in the same server-local date basis as the existing report endpoint.
            if (startDate.HasValue)
            {
                var start = startDate.Value.Date;
                requestQuery = requestQuery.Where(request => request.CreatedAt >= start);
            }
            if (endDate.HasValue)
            {
                var endExclusive = endDate.Value.Date.AddDays(1);
                requestQuery = requestQuery.Where(request => request.CreatedAt < endExclusive);
            }
            requestQuery = requestQuery.Where(request => request.CreatedAt.HasValue &&
                (request.Status == null || !excludedStatuses.Contains(request.Status.ToLower())));

            // All demand metrics are aggregated directly from request rows before any joins.
            var totalRequests = await requestQuery.Select(request => request.Id).Distinct().CountAsync(cancellationToken);
            var totals = await requestQuery
                .GroupBy(_ => 1)
                .Select(group => new
                {
                    totalRequested = group.Sum(request => request.Amount > 0 ? request.Amount : 0),
                    totalApproved = group.Sum(request => request.Amount > 0 && (request.ApprovedQuantity ?? 0) > 0
                        ? ((request.ApprovedQuantity ?? 0) < request.Amount ? (request.ApprovedQuantity ?? 0) : request.Amount)
                        : 0),
                    totalOutstanding = group.Sum(request => (request.OutstandingQuantity ?? 0) > 0 ? request.OutstandingQuantity!.Value : 0),
                    waitingApprovalRequests = group.Count(request => request.Status == "Submitted" || request.Status == "Acknowledged")
                })
                .FirstOrDefaultAsync(cancellationToken);

            var byBloodGroup = await requestQuery
                .GroupBy(request => request.BloodType)
                .Select(group => new
                {
                    bloodGroup = group.Key,
                    totalRequests = group.Select(request => request.Id).Distinct().Count(),
                    totalRequested = group.Sum(request => request.Amount > 0 ? request.Amount : 0)
                })
                .OrderByDescending(row => row.totalRequested)
                .ToListAsync(cancellationToken);

            var productAggregates = await requestQuery
                .GroupBy(request => request.productCode)
                .Select(group => new
                {
                    productCode = group.Key,
                    totalRequests = group.Select(request => request.Id).Distinct().Count(),
                    totalRequested = group.Sum(request => request.Amount > 0 ? request.Amount : 0)
                })
                .ToListAsync(cancellationToken);
            var productCodes = productAggregates.Where(row => row.productCode != null).Select(row => row.productCode!).Distinct().ToList();
            var productNames = await _context.BloodProducts.AsNoTracking()
                .Where(product => productCodes.Contains(product.ProductCode))
                .Select(product => new { product.ProductCode, product.ProductName })
                .ToDictionaryAsync(product => product.ProductCode, product => product.ProductName, cancellationToken);
            var byProduct = productAggregates
                .Select(row => new
                {
                    productCode = row.productCode,
                    productName = row.productCode != null && productNames.TryGetValue(row.productCode, out var name) ? name : null,
                    totalRequests = row.totalRequests,
                    totalRequested = row.totalRequested
                })
                .OrderByDescending(row => row.totalRequested)
                .ToList();

            var monthlyTrendRows = await requestQuery
                .GroupBy(request => new { Year = request.CreatedAt!.Value.Year, Month = request.CreatedAt.Value.Month })
                .Select(group => new
                {
                    year = group.Key.Year,
                    month = group.Key.Month,
                    totalRequests = group.Select(request => request.Id).Distinct().Count(),
                    totalRequested = group.Sum(request => request.Amount > 0 ? request.Amount : 0)
                })
                .OrderBy(row => row.year).ThenBy(row => row.month)
                .ToListAsync(cancellationToken);
            var monthlyTrend = monthlyTrendRows.Select(row => new
            {
                row.year,
                row.month,
                monthKey = $"{row.year:D4}-{row.month:D2}",
                row.totalRequests,
                row.totalRequested
            }).ToList();

            var hospitalAggregates = await requestQuery
                .GroupBy(request => request.RequestingHospitalId)
                .Select(group => new
                {
                    hospitalId = group.Key,
                    totalRequests = group.Select(request => request.Id).Distinct().Count(),
                    totalRequested = group.Sum(request => request.Amount > 0 ? request.Amount : 0),
                    totalApproved = group.Sum(request => request.Amount > 0 && (request.ApprovedQuantity ?? 0) > 0
                        ? ((request.ApprovedQuantity ?? 0) < request.Amount ? (request.ApprovedQuantity ?? 0) : request.Amount)
                        : 0),
                    totalOutstanding = group.Sum(request => (request.OutstandingQuantity ?? 0) > 0 ? request.OutstandingQuantity!.Value : 0)
                })
                .ToListAsync(cancellationToken);
            var hospitalIds = hospitalAggregates.Select(row => row.hospitalId).Distinct().ToList();
            var hospitalNames = await _context.Hospitals.AsNoTracking()
                .Where(hospital => hospitalIds.Contains(hospital.id))
                .Select(hospital => new { hospital.id, hospital.name })
                .ToDictionaryAsync(hospital => hospital.id, hospital => hospital.name, cancellationToken);
            var byHospital = hospitalAggregates
                .Select(row => new
                {
                    hospitalId = row.hospitalId,
                    hospitalName = hospitalNames.GetValueOrDefault(row.hospitalId, $"รพ. #{row.hospitalId}"),
                    totalRequests = row.totalRequests,
                    totalRequested = row.totalRequested,
                    totalApproved = row.totalApproved,
                    totalOutstanding = row.totalOutstanding
                })
                .OrderByDescending(row => row.totalRequested)
                .ThenBy(row => row.hospitalName)
                .ToList();

            var hospitalNamesInScope = await _context.Hospitals.AsNoTracking()
                .Where(hospital => !scopedHospitalId.HasValue || hospital.id == scopedHospitalId.Value)
                .Select(hospital => new { hospital.id, hospital.name })
                .ToDictionaryAsync(hospital => hospital.id, hospital => hospital.name, cancellationToken);
            var requestDetailsQuery = requestQuery
                .OrderByDescending(request => request.CreatedAt)
                .ThenByDescending(request => request.Id)
                .Select(request => new
                {
                    requestId = request.Id,
                    hospitalId = request.RequestingHospitalId,
                    createdAt = request.CreatedAt,
                    bloodGroup = request.BloodType,
                    productCode = request.productCode,
                    amount = request.Amount > 0 ? request.Amount : 0,
                    approvedQuantity = request.Amount > 0 && (request.ApprovedQuantity ?? 0) > 0
                        ? ((request.ApprovedQuantity ?? 0) < request.Amount ? (request.ApprovedQuantity ?? 0) : request.Amount)
                        : 0,
                    outstandingQuantity = (request.OutstandingQuantity ?? 0) > 0 ? request.OutstandingQuantity!.Value : 0,
                    status = request.Status
                });
            var requestTotalCount = await requestQuery.CountAsync(cancellationToken);
            var requestDetails = await requestDetailsQuery.Take(detailLimit + 1).ToListAsync(cancellationToken);
            var requestsTruncated = requestDetails.Count > detailLimit;
            if (requestsTruncated) requestDetails.RemoveAt(requestDetails.Count - 1);
            var requests = requestDetails.Select(row => new
            {
                row.requestId,
                row.hospitalId,
                hospitalName = hospitalNamesInScope.GetValueOrDefault(row.hospitalId, $"รพ. #{row.hospitalId}"),
                row.createdAt,
                row.bloodGroup,
                row.productCode,
                row.amount,
                row.approvedQuantity,
                row.outstandingQuantity,
                row.status
            }).ToList();

            // Event date filters are applied to the event timestamp, independently from the
            // request-created date filter used for demand and current request snapshot metrics.
            var eventStart = startDate?.Date;
            var eventEndExclusive = endDate?.Date.AddDays(1);
            var statusEventQuery = from log in _context.RequestStatusLogs.AsNoTracking()
                                   join request in _context.BloodRequests.AsNoTracking() on log.RequestId equals request.Id
                                   where (!scopedHospitalId.HasValue || request.RequestingHospitalId == scopedHospitalId.Value)
                                      && (log.Status == "Approved" || log.Status == "Outstanding" || log.Status == "Shipping")
                                      && (!eventStart.HasValue || log.CreatedAt >= eventStart.Value)
                                      && (!eventEndExclusive.HasValue || log.CreatedAt < eventEndExclusive.Value)
                                   select new
                                   {
                                       requestId = request.Id,
                                       hospitalId = request.RequestingHospitalId,
                                       log.Status,
                                       log.Description,
                                       log.CreatedAt
                                   };
            var statusEventCount = await statusEventQuery.CountAsync(cancellationToken);
            var statusEvents = await statusEventQuery.OrderByDescending(row => row.CreatedAt).ThenByDescending(row => row.requestId)
                .Take(detailLimit + 1).ToListAsync(cancellationToken);
            var statusEventsTruncated = statusEvents.Count > detailLimit;
            if (statusEventsTruncated) statusEvents.RemoveAt(statusEvents.Count - 1);
            var requestStatusEvents = statusEvents.Select(row => new
            {
                eventLevel = "Request",
                eventType = row.Status,
                row.requestId,
                hospitalId = row.hospitalId,
                hospitalName = hospitalNamesInScope.GetValueOrDefault(row.hospitalId, $"รพ. #{row.hospitalId}"),
                eventDate = row.CreatedAt,
                description = row.Description
            }).ToList();

            var actionTypes = new[] { "ApproveAllocation", "ApproveOutstandingAllocation", "Shipping", "ShippingUndo", "Receive", "Transfuse" };
            var linkedHistoryQuery = from history in _context.BloodUnitHistories.AsNoTracking()
                                     join unit in _context.BloodUnits.AsNoTracking() on history.BloodUnitId equals unit.Id
                                     join request in _context.BloodRequests.AsNoTracking() on unit.BloodRequestId equals request.Id
                                     where actionTypes.Contains(history.ActionType)
                                        && (!scopedHospitalId.HasValue || request.RequestingHospitalId == scopedHospitalId.Value)
                                        && (!eventStart.HasValue || history.CreatedAt >= eventStart.Value)
                                        && (!eventEndExclusive.HasValue || history.CreatedAt < eventEndExclusive.Value)
                                     select new
                                     {
                                         history.Id,
                                         eventType = history.ActionType,
                                         requestId = request.Id,
                                         hospitalId = request.RequestingHospitalId,
                                         unitId = unit.Id,
                                         bagNumber = unit.BagNumber,
                                         bloodGroup = unit.BloodType,
                                         productCode = unit.ProductCode,
                                         eventDate = history.CreatedAt,
                                         history.OldStatus,
                                         history.NewStatus,
                                         history.LocationId
                                     };

            var eventBagCounts = await linkedHistoryQuery
                .Where(row => row.eventType == "Receive" || row.eventType == "Transfuse")
                .GroupBy(row => row.eventType)
                .Select(group => new { eventType = group.Key, bagCount = group.Select(row => row.unitId).Distinct().Count() })
                .ToListAsync(cancellationToken);
            var receivedBags = eventBagCounts.FirstOrDefault(row => row.eventType == "Receive")?.bagCount ?? 0;
            var transfusedBags = eventBagCounts.FirstOrDefault(row => row.eventType == "Transfuse")?.bagCount ?? 0;

            var unitEventCount = await linkedHistoryQuery.CountAsync(cancellationToken);
            var unitEventRows = await linkedHistoryQuery.OrderByDescending(row => row.eventDate).ThenByDescending(row => row.Id)
                .Take(detailLimit + 1).ToListAsync(cancellationToken);
            var unitEventsTruncated = unitEventRows.Count > detailLimit;
            if (unitEventsTruncated) unitEventRows.RemoveAt(unitEventRows.Count - 1);
            var unitEvents = unitEventRows.Select(row => new
            {
                eventLevel = "BloodUnit",
                row.eventType,
                row.requestId,
                hospitalId = row.hospitalId,
                hospitalName = hospitalNamesInScope.GetValueOrDefault(row.hospitalId, $"รพ. #{row.hospitalId}"),
                row.unitId,
                row.bagNumber,
                row.bloodGroup,
                row.productCode,
                row.eventDate,
                row.OldStatus,
                row.NewStatus,
                row.LocationId
            }).ToList();
            var approvalShippingEvents = unitEvents.Where(row => row.eventType == "ApproveAllocation" || row.eventType == "ApproveOutstandingAllocation" || row.eventType == "Shipping" || row.eventType == "ShippingUndo").ToList();
            var receiveTransfuseEvents = unitEvents.Where(row => row.eventType == "Receive" || row.eventType == "Transfuse").ToList();

            return Ok(new
            {
                success = true,
                scope = new { isHub = isHubAdmin, filteredHospitalId = scopedHospitalId },
                filters = new { startDate, endDate, demandDateField = "BloodRequest.CreatedAt", eventDateField = "Event.CreatedAt", endDateInclusive = true },
                kpi = new
                {
                    totalRequests,
                    totalRequested = totals?.totalRequested ?? 0,
                    totalApproved = totals?.totalApproved ?? 0,
                    totalOutstanding = totals?.totalOutstanding ?? 0,
                    waitingApprovalRequests = totals?.waitingApprovalRequests ?? 0,
                    receivedBags,
                    transfusedBags,
                    requestSnapshotNote = "ApprovedQuantity และ OutstandingQuantity เป็นค่าปัจจุบันของคำขอที่สร้างในช่วงวันที่เลือก",
                    eventMetricNote = "Received/Transfused นับ BloodUnitId ไม่ซ้ำจาก Event Date เฉพาะถุงที่เชื่อมกลับ Request ได้"
                },
                byBloodGroup,
                byProduct,
                monthlyTrend,
                byHospital,
                requests,
                requestStatusEvents,
                approvalShippingEvents,
                receiveTransfuseEvents,
                detailCounts = new
                {
                    requests = requestTotalCount,
                    requestStatusEvents = statusEventCount,
                    unitEvents = unitEventCount
                },
                limit = detailLimit,
                isTruncated = requestsTruncated || statusEventsTruncated || unitEventsTruncated,
                truncation = new { requests = requestsTruncated, requestStatusEvents = statusEventsTruncated, unitEvents = unitEventsTruncated },
                dataLimitations = new[]
                {
                    "Demand ใช้วันสร้าง BloodRequest.CreatedAt; ApprovedQuantity และ OutstandingQuantity เป็นค่าปัจจุบัน ไม่ใช่ยอดย้อนหลัง",
                    "คำขอที่ไม่มี CreatedAt จะไม่ถูกรวม เพราะไม่สามารถใช้จัดเข้าช่วงวันที่และแนวโน้มรายเดือนได้",
                    "OutstandingQuantity คือจำนวนที่ยังไม่ได้รับอนุมัติ ไม่ใช่จำนวนอนุมัติแล้วแต่ยังไม่ได้รับเลือด",
                    "Received/Transfused และประวัติระดับถุงแสดงเฉพาะ Unit ที่ยังเชื่อมกลับ BloodRequest ได้; รายการที่ BloodRequestId ถูกล้างจะไม่ปรากฏ",
                    "Status Log เป็น Event ระดับคำขอ ส่วน BloodUnitHistory เป็น Event ระดับถุง ห้ามนำจำนวน Event มาบวกเป็นจำนวนถุง",
                    "Product แสดงตาม ProductCode และชื่อจาก bloodproducts เมื่อพบข้อมูลตรงกัน; ไม่กำหนดชื่อทดแทนเมื่อไม่มีข้อมูล"
                }
            });
        }

        [HttpGet("wait-time")]
        public async Task<IActionResult> GetWaitTimeReport(
            [FromQuery] DateTime? startDate,
            [FromQuery] DateTime? endDate,
            [FromQuery] int? hospitalId,
            [FromQuery] string? status,
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 50,
            CancellationToken cancellationToken = default)
        {
            if (startDate.HasValue && endDate.HasValue && startDate.Value.Date > endDate.Value.Date)
                return BadRequest(new { success = false, message = "วันเริ่มต้นต้องไม่อยู่หลังวันสิ้นสุด" });

            var isHubAdmin = User.IsInRole("HUB_ADMIN");
            int? scopedHospitalId = hospitalId;
            if (!isHubAdmin)
            {
                var claimValue = User.FindFirst("hospital_id")?.Value;
                if (!int.TryParse(claimValue, out var currentHospitalId) || currentHospitalId <= 0)
                    return StatusCode(StatusCodes.Status403Forbidden, new { success = false, message = "ไม่พบโรงพยาบาลของผู้ใช้งาน" });

                scopedHospitalId = currentHospitalId;
            }
            else if (scopedHospitalId is <= 0)
            {
                scopedHospitalId = null;
            }

            var requestedPage = Math.Max(1, page);
            var safePageSize = Math.Clamp(pageSize, 1, 200);
            var now = DateTime.Now;
            var statusFilter = string.IsNullOrWhiteSpace(status) ? null : status.Trim();
            var scopeQuery = _context.BloodRequests.AsNoTracking().AsQueryable();
            if (scopedHospitalId.HasValue)
                scopeQuery = scopeQuery.Where(request => request.RequestingHospitalId == scopedHospitalId.Value);
            if (statusFilter != null)
                scopeQuery = scopeQuery.Where(request => request.Status == statusFilter);

            var requestQuery = scopeQuery;
            if (startDate.HasValue)
            {
                var start = startDate.Value.Date;
                requestQuery = requestQuery.Where(request => request.CreatedAt >= start);
            }
            if (endDate.HasValue)
            {
                var endExclusive = endDate.Value.Date.AddDays(1);
                requestQuery = requestQuery.Where(request => request.CreatedAt < endExclusive);
            }

            var completedStatuses = new[] { "Completed" };
            var activeStatuses = new[] { "Submitted", "Pending", "Acknowledged", "Approved", "Outstanding", "Shipping" };
            var totalRequests = await requestQuery.Select(request => request.Id).Distinct().CountAsync(cancellationToken);
            var completedCount = await requestQuery.CountAsync(request => request.Status != null && completedStatuses.Contains(request.Status), cancellationToken);
            var inProgressQuery = requestQuery.Where(request => request.Status != null && activeStatuses.Contains(request.Status));
            var inProgressCount = await inProgressQuery.Select(request => request.Id).Distinct().CountAsync(cancellationToken);
            var missingCreatedAtCount = await scopeQuery.CountAsync(request => !request.CreatedAt.HasValue, cancellationToken);

            // Event tables are reduced to one timestamp per request before they are joined to requests.
            var completedAtByRequest = _context.RequestStatusLogs.AsNoTracking()
                .Where(log => log.Status == "Completed")
                .GroupBy(log => log.RequestId)
                .Select(group => new { RequestId = group.Key, EventAt = group.Min(log => log.CreatedAt) });
            var acknowledgedAtByRequest = _context.RequestStatusLogs.AsNoTracking()
                .Where(log => log.Status == "Acknowledged")
                .GroupBy(log => log.RequestId)
                .Select(group => new { RequestId = group.Key, EventAt = group.Min(log => log.CreatedAt) });

            var approvalAtByRequest = from history in _context.BloodUnitHistories.AsNoTracking()
                                      join unit in _context.BloodUnits.AsNoTracking() on history.BloodUnitId equals unit.Id
                                      join request in requestQuery on unit.BloodRequestId equals (int?)request.Id
                                      where history.ActionType == "ApproveAllocation" || history.ActionType == "ApproveOutstandingAllocation"
                                      group history by request.Id into allocationGroup
                                      select new { RequestId = allocationGroup.Key, EventAt = allocationGroup.Min(history => history.CreatedAt) };
            var shippingAtByRequest = from history in _context.BloodUnitHistories.AsNoTracking()
                                      join unit in _context.BloodUnits.AsNoTracking() on history.BloodUnitId equals unit.Id
                                      join request in requestQuery on unit.BloodRequestId equals (int?)request.Id
                                      // ไม่นับการส่งที่ถูกยกเลิกภายหลัง (มี ShippingUndo ของถุงเดียวกันบันทึกตามหลัง)
                                      where history.ActionType == "Shipping"
                                         && !_context.BloodUnitHistories.Any(undo => undo.BloodUnitId == history.BloodUnitId && undo.ActionType == "ShippingUndo" && undo.Id > history.Id)
                                      group history by request.Id into shippingGroup
                                      select new { RequestId = shippingGroup.Key, EventAt = shippingGroup.Min(history => history.CreatedAt) };

            var completedDurations = from request in requestQuery
                                     join completion in completedAtByRequest on request.Id equals completion.RequestId
                                     where request.Status != null && completedStatuses.Contains(request.Status)
                                        && request.CreatedAt.HasValue && completion.EventAt >= request.CreatedAt.Value
                                     select EF.Functions.DateDiffMinute(request.CreatedAt!.Value, completion.EventAt);
            var completedDurationCount = await completedDurations.CountAsync(cancellationToken);
            var averageCompletedMinutes = await completedDurations.Select(minutes => (double?)minutes).AverageAsync(cancellationToken);

            var currentWaitDurations = inProgressQuery
                .Where(request => request.CreatedAt.HasValue && request.CreatedAt.Value <= now)
                .Select(request => EF.Functions.DateDiffMinute(request.CreatedAt!.Value, now));
            var currentWaitCount = await currentWaitDurations.CountAsync(cancellationToken);
            var maximumCurrentWaitMinutes = await currentWaitDurations.Select(minutes => (int?)minutes).MaxAsync(cancellationToken);

            var submitToAcknowledge = requestQuery
                .Where(request => request.CreatedAt.HasValue && request.AcknowledgedDate.HasValue && request.AcknowledgedDate.Value >= request.CreatedAt.Value)
                .Select(request => EF.Functions.DateDiffMinute(request.CreatedAt!.Value, request.AcknowledgedDate!.Value));
            var submitToAcknowledgeCount = await submitToAcknowledge.CountAsync(cancellationToken);
            var averageSubmitToAcknowledgeMinutes = await submitToAcknowledge.Select(minutes => (double?)minutes).AverageAsync(cancellationToken);

            var acknowledgeToAllocation = from request in requestQuery
                                         join approval in approvalAtByRequest on request.Id equals approval.RequestId
                                         where request.AcknowledgedDate.HasValue && approval.EventAt >= request.AcknowledgedDate.Value
                                         select EF.Functions.DateDiffMinute(request.AcknowledgedDate!.Value, approval.EventAt);
            var acknowledgeToAllocationCount = await acknowledgeToAllocation.CountAsync(cancellationToken);
            var averageAcknowledgeToAllocationMinutes = await acknowledgeToAllocation.Select(minutes => (double?)minutes).AverageAsync(cancellationToken);

            var allocationToShipping = from request in requestQuery
                                       join approval in approvalAtByRequest on request.Id equals approval.RequestId
                                       join shipping in shippingAtByRequest on request.Id equals shipping.RequestId
                                       where shipping.EventAt >= approval.EventAt
                                       select EF.Functions.DateDiffMinute(approval.EventAt, shipping.EventAt);
            var allocationToShippingCount = await allocationToShipping.CountAsync(cancellationToken);
            var averageAllocationToShippingMinutes = await allocationToShipping.Select(minutes => (double?)minutes).AverageAsync(cancellationToken);

            // ช่วง "ส่ง → รับ": Receive แรกของคำขอที่เกิดตั้งแต่ Shipping แรก (ตัด Receive ที่ HUB ก่อนส่งออก)
            var receiveAtByRequest = from history in _context.BloodUnitHistories.AsNoTracking()
                                     join unit in _context.BloodUnits.AsNoTracking() on history.BloodUnitId equals unit.Id
                                     join shipping in shippingAtByRequest on unit.BloodRequestId equals (int?)shipping.RequestId
                                     where history.ActionType == "Receive" && history.CreatedAt >= shipping.EventAt
                                     group history by shipping.RequestId into receiveGroup
                                     select new { RequestId = receiveGroup.Key, EventAt = receiveGroup.Min(history => history.CreatedAt) };
            var shippingToReceive = from request in requestQuery
                                    join shipping in shippingAtByRequest on request.Id equals shipping.RequestId
                                    join receive in receiveAtByRequest on request.Id equals receive.RequestId
                                    where receive.EventAt >= shipping.EventAt
                                    select EF.Functions.DateDiffMinute(shipping.EventAt, receive.EventAt);
            var shippingToReceiveCount = await shippingToReceive.CountAsync(cancellationToken);
            var averageShippingToReceiveMinutes = await shippingToReceive.Select(minutes => (double?)minutes).AverageAsync(cancellationToken);

            // Median / P90: ดึงเฉพาะตัวเลขนาที (+ urgency, request_type สำหรับแยกกลุ่ม) ของ cohort มาคำนวณในหน่วยความจำ
            var segmentSources = new (string Key, string Label, IQueryable<WaitSample> Query)[]
            {
                ("completion", "ส่งคำขอ → เสร็จสิ้น",
                    from request in requestQuery
                    join completion in completedAtByRequest on request.Id equals completion.RequestId
                    where request.Status != null && completedStatuses.Contains(request.Status)
                       && request.CreatedAt.HasValue && completion.EventAt >= request.CreatedAt.Value
                    select new WaitSample { Minutes = EF.Functions.DateDiffMinute(request.CreatedAt!.Value, completion.EventAt), Urgency = request.Urgency, RequestType = request.RequestType, CreatedAt = request.CreatedAt }),
                ("currentWait", "เวลารอของคำขอที่ยังดำเนินการ (ถึงเวลาประเมิน)",
                    inProgressQuery
                        .Where(request => request.CreatedAt.HasValue && request.CreatedAt.Value <= now)
                        .Select(request => new WaitSample { Minutes = EF.Functions.DateDiffMinute(request.CreatedAt!.Value, now), Urgency = request.Urgency, RequestType = request.RequestType, CreatedAt = request.CreatedAt })),
                ("submitToAcknowledged", "ส่งคำขอ → รับทราบ",
                    requestQuery
                        .Where(request => request.CreatedAt.HasValue && request.AcknowledgedDate.HasValue && request.AcknowledgedDate.Value >= request.CreatedAt.Value)
                        .Select(request => new WaitSample { Minutes = EF.Functions.DateDiffMinute(request.CreatedAt!.Value, request.AcknowledgedDate!.Value), Urgency = request.Urgency, RequestType = request.RequestType, CreatedAt = request.CreatedAt })),
                ("acknowledgedToFirstAllocation", "รับทราบ → จัดสรรถุงครั้งแรก",
                    from request in requestQuery
                    join approval in approvalAtByRequest on request.Id equals approval.RequestId
                    where request.AcknowledgedDate.HasValue && approval.EventAt >= request.AcknowledgedDate.Value
                    select new WaitSample { Minutes = EF.Functions.DateDiffMinute(request.AcknowledgedDate!.Value, approval.EventAt), Urgency = request.Urgency, RequestType = request.RequestType, CreatedAt = request.CreatedAt }),
                ("firstAllocationToFirstShipping", "จัดสรรถุงครั้งแรก → ส่งถุงแรก",
                    from request in requestQuery
                    join approval in approvalAtByRequest on request.Id equals approval.RequestId
                    join shipping in shippingAtByRequest on request.Id equals shipping.RequestId
                    where shipping.EventAt >= approval.EventAt
                    select new WaitSample { Minutes = EF.Functions.DateDiffMinute(approval.EventAt, shipping.EventAt), Urgency = request.Urgency, RequestType = request.RequestType, CreatedAt = request.CreatedAt }),
                ("firstShippingToFirstReceive", "ส่งถุงแรก → รับถุงแรก",
                    from request in requestQuery
                    join shipping in shippingAtByRequest on request.Id equals shipping.RequestId
                    join receive in receiveAtByRequest on request.Id equals receive.RequestId
                    where receive.EventAt >= shipping.EventAt
                    select new WaitSample { Minutes = EF.Functions.DateDiffMinute(shipping.EventAt, receive.EventAt), Urgency = request.Urgency, RequestType = request.RequestType, CreatedAt = request.CreatedAt })
            };
            var waitSegments = new List<object>();
            var anyWaitSegmentTruncated = false;
            foreach (var segment in segmentSources)
            {
                // วนตามช่วงเวลา (6 ช่วงคงที่) ไม่ใช่ตามแถวข้อมูล: แต่ละช่วงใช้ 2 query (นับทั้งหมด + ดึงค่าไม่เกิน 20,000)
                var totalSamples = await segment.Query.CountAsync(cancellationToken);
                var values = await segment.Query
                    .OrderByDescending(sample => sample.CreatedAt)
                    .Take(WaitValueLimit + 1)
                    .Select(sample => new WaitSample { Minutes = sample.Minutes, Urgency = sample.Urgency, RequestType = sample.RequestType })
                    .ToListAsync(cancellationToken);
                var truncated = values.Count > WaitValueLimit;
                if (truncated)
                    values = values.Take(WaitValueLimit).ToList();
                anyWaitSegmentTruncated |= truncated;
                waitSegments.Add(new
                {
                    key = segment.Key,
                    label = segment.Label,
                    totalSamples,
                    usedSamples = values.Count,
                    truncated,
                    overall = WaitStats("all", values),
                    byUrgency = new[] { "Emergency", "Normal" }
                        .Select(key => WaitStats(key, values.Where(value => string.Equals(value.Urgency, key, StringComparison.OrdinalIgnoreCase))))
                        .ToList(),
                    byRequestType = new[] { "Patient", "Stock" }
                        .Select(key => WaitStats(key, values.Where(value => string.Equals(value.RequestType, key, StringComparison.OrdinalIgnoreCase))))
                        .ToList()
                });
            }

            // คำขอที่ค้างอยู่ตอนนี้: ไม่ใช้ตัวกรองวันที่/สถานะ (เพื่อไม่ให้คำขอเก่าที่ค้างหายไป) แต่ใช้ขอบเขตโรงพยาบาล
            var pendingQuery = _context.BloodRequests.AsNoTracking()
                .Where(request => request.Status != null && activeStatuses.Contains(request.Status));
            if (scopedHospitalId.HasValue)
                pendingQuery = pendingQuery.Where(request => request.RequestingHospitalId == scopedHospitalId.Value);
            var pendingTotal = await pendingQuery.CountAsync(cancellationToken);
            var pendingBaseRows = await pendingQuery
                .OrderBy(request => request.CreatedAt == null)
                .ThenBy(request => request.CreatedAt)
                .ThenBy(request => request.Id)
                .Take(PendingRequestLimit)
                .Select(request => new
                {
                    request.Id,
                    request.RequestingHospitalId,
                    request.CreatedAt,
                    request.AcknowledgedDate,
                    request.Status,
                    request.Urgency,
                    request.RequestType
                })
                .ToListAsync(cancellationToken);
            var pendingIds = pendingBaseRows.Select(row => row.Id).ToList();
            var pendingAcknowledged = await _context.RequestStatusLogs.AsNoTracking()
                .Where(log => pendingIds.Contains(log.RequestId) && log.Status == "Acknowledged")
                .GroupBy(log => log.RequestId)
                .Select(group => new { requestId = group.Key, acknowledgedAt = group.Min(log => log.CreatedAt) })
                .ToDictionaryAsync(row => row.requestId, row => (DateTime?)row.acknowledgedAt, cancellationToken);
            var pendingUnitTimes = await (from history in _context.BloodUnitHistories.AsNoTracking()
                                          join unit in _context.BloodUnits.AsNoTracking() on history.BloodUnitId equals unit.Id
                                          where unit.BloodRequestId.HasValue && pendingIds.Contains(unit.BloodRequestId.Value)
                                             // ตัดประวัติการส่งที่ถูกยกเลิก เพื่อให้ "ส่งถุงแรก" เป็นการส่งที่ยังมีผล
                                             && !(history.ActionType == "Shipping" && !_context.BloodUnitHistories.Any(undo => undo.BloodUnitId == history.BloodUnitId && undo.ActionType == "ShippingUndo" && undo.Id > history.Id))
                                          group history by unit.BloodRequestId!.Value into unitGroup
                                          select new
                                          {
                                              requestId = unitGroup.Key,
                                              firstApprovalAt = unitGroup.Where(history => history.ActionType == "ApproveAllocation" || history.ActionType == "ApproveOutstandingAllocation").Select(history => (DateTime?)history.CreatedAt).Min(),
                                              firstShippingAt = unitGroup.Where(history => history.ActionType == "Shipping").Select(history => (DateTime?)history.CreatedAt).Min()
                                          })
                .ToDictionaryAsync(row => row.requestId, cancellationToken);
            var pendingHospitalIds = pendingBaseRows.Select(row => row.RequestingHospitalId).Distinct().ToList();
            var pendingHospitalNames = await _context.Hospitals.AsNoTracking()
                .Where(hospital => pendingHospitalIds.Contains(hospital.id))
                .ToDictionaryAsync(hospital => hospital.id, hospital => hospital.name, cancellationToken);
            var pendingRequests = pendingBaseRows.Select(row =>
            {
                pendingUnitTimes.TryGetValue(row.Id, out var unitTimes);
                var acknowledgedAt = row.AcknowledgedDate ?? pendingAcknowledged.GetValueOrDefault(row.Id);
                var (stageKey, stageLabel, stageSince) = row.Status switch
                {
                    "Submitted" or "Pending" => ("awaitingAcknowledge", "รอรับเรื่อง", row.CreatedAt),
                    "Acknowledged" => ("awaitingApproval", "รออนุมัติ", acknowledgedAt ?? row.CreatedAt),
                    "Outstanding" => ("awaitingApproval", "รออนุมัติ (ส่วนที่ค้าง)", unitTimes?.firstApprovalAt ?? acknowledgedAt ?? row.CreatedAt),
                    "Approved" => ("awaitingShipping", "รอส่ง", unitTimes?.firstApprovalAt ?? acknowledgedAt ?? row.CreatedAt),
                    "Shipping" => ("awaitingReceive", "รอรับ", unitTimes?.firstShippingAt ?? unitTimes?.firstApprovalAt ?? row.CreatedAt),
                    _ => ("other", row.Status ?? "ไม่ระบุ", row.CreatedAt)
                };
                return new
                {
                    requestId = row.Id,
                    hospitalId = row.RequestingHospitalId,
                    hospitalName = pendingHospitalNames.GetValueOrDefault(row.RequestingHospitalId, $"รพ. #{row.RequestingHospitalId}"),
                    submittedAt = row.CreatedAt,
                    status = row.Status,
                    urgency = row.Urgency,
                    requestType = row.RequestType,
                    stageKey,
                    stageLabel,
                    stageSinceAt = stageSince,
                    totalWaitMinutes = DurationMinutes(row.CreatedAt, now),
                    stageWaitMinutes = DurationMinutes(stageSince, now)
                };
            }).ToList();

            var completedDurationRows = from request in requestQuery
                                        join completion in completedAtByRequest on request.Id equals completion.RequestId
                                        where request.Status == "Completed" && request.CreatedAt.HasValue && completion.EventAt >= request.CreatedAt.Value
                                        select new
                                        {
                                            hospitalId = request.RequestingHospitalId,
                                            submittedDate = request.CreatedAt!.Value.Date,
                                            minutes = EF.Functions.DateDiffMinute(request.CreatedAt.Value, completion.EventAt)
                                        };
            var hospitalWaitRows = await completedDurationRows
                .GroupBy(row => row.hospitalId)
                .Select(group => new
                {
                    hospitalId = group.Key,
                    completedRequests = group.Count(),
                    averageCompletionMinutes = group.Average(row => row.minutes)
                })
                .OrderByDescending(row => row.averageCompletionMinutes)
                .Take(2000)
                .ToListAsync(cancellationToken);
            var hospitalIds = hospitalWaitRows.Select(row => row.hospitalId).ToList();
            var hospitalNames = await _context.Hospitals.AsNoTracking()
                .Where(hospital => hospitalIds.Contains(hospital.id))
                .ToDictionaryAsync(hospital => hospital.id, hospital => hospital.name, cancellationToken);
            var averageWaitByHospital = hospitalWaitRows.Select(row => new
            {
                row.hospitalId,
                hospitalName = hospitalNames.GetValueOrDefault(row.hospitalId, $"รพ. #{row.hospitalId}"),
                row.completedRequests,
                averageCompletionMinutes = (double?)row.averageCompletionMinutes
            }).ToList();

            var dailyWaitDays = completedDurationRows.GroupBy(row => row.submittedDate);
            var dailyWaitTotalDays = await dailyWaitDays.CountAsync(cancellationToken);
            var dailyWaitTrend = await dailyWaitDays
                .Select(group => new
                {
                    date = group.Key,
                    completedRequests = group.Count(),
                    averageCompletionMinutes = group.Average(row => row.minutes)
                })
                .OrderBy(row => row.date)
                .Take(366)
                .ToListAsync(cancellationToken);

            var totalPages = (int)Math.Ceiling(totalRequests / (double)safePageSize);
            var safePage = totalPages == 0 ? 1 : Math.Min(requestedPage, totalPages);
            var pageRows = await requestQuery
                .OrderByDescending(request => request.CreatedAt)
                .ThenByDescending(request => request.Id)
                .Skip((safePage - 1) * safePageSize)
                .Take(safePageSize)
                .Select(request => new
                {
                    request.Id,
                    request.RequestingHospitalId,
                    request.CreatedAt,
                    request.AcknowledgedDate,
                    request.Status
                })
                .ToListAsync(cancellationToken);

            var pageRequestIds = pageRows.Select(row => row.Id).ToList();
            var pageStatusTimes = await _context.RequestStatusLogs.AsNoTracking()
                .Where(log => pageRequestIds.Contains(log.RequestId))
                .GroupBy(log => log.RequestId)
                .Select(group => new
                {
                    requestId = group.Key,
                    completedAt = group.Where(log => log.Status == "Completed").Select(log => (DateTime?)log.CreatedAt).Min(),
                    acknowledgedAt = group.Where(log => log.Status == "Acknowledged").Select(log => (DateTime?)log.CreatedAt).Min(),
                    lastStatusAt = group.Max(log => log.CreatedAt)
                })
                .ToDictionaryAsync(row => row.requestId, cancellationToken);
            var pageUnitTimes = await (from history in _context.BloodUnitHistories.AsNoTracking()
                                       join unit in _context.BloodUnits.AsNoTracking() on history.BloodUnitId equals unit.Id
                                       where unit.BloodRequestId.HasValue && pageRequestIds.Contains(unit.BloodRequestId.Value)
                                          // ตัดประวัติการส่งที่ถูกยกเลิก เพื่อให้ "ส่งถุงแรก" เป็นการส่งที่ยังมีผล
                                          && !(history.ActionType == "Shipping" && !_context.BloodUnitHistories.Any(undo => undo.BloodUnitId == history.BloodUnitId && undo.ActionType == "ShippingUndo" && undo.Id > history.Id))
                                       group history by unit.BloodRequestId!.Value into unitGroup
                                       select new
                                       {
                                           requestId = unitGroup.Key,
                                           firstApprovalAt = unitGroup.Where(history => history.ActionType == "ApproveAllocation" || history.ActionType == "ApproveOutstandingAllocation").Select(history => (DateTime?)history.CreatedAt).Min(),
                                           firstShippingAt = unitGroup.Where(history => history.ActionType == "Shipping").Select(history => (DateTime?)history.CreatedAt).Min(),
                                           lastUnitEventAt = unitGroup.Max(history => history.CreatedAt)
                                       })
                .ToDictionaryAsync(row => row.requestId, cancellationToken);
            var pageHospitalIds = pageRows.Select(row => row.RequestingHospitalId).Distinct().ToList();
            var pageHospitalNames = await _context.Hospitals.AsNoTracking()
                .Where(hospital => pageHospitalIds.Contains(hospital.id))
                .ToDictionaryAsync(hospital => hospital.id, hospital => hospital.name, cancellationToken);

            var detailRows = pageRows.Select(row =>
            {
                pageStatusTimes.TryGetValue(row.Id, out var statusTimes);
                pageUnitTimes.TryGetValue(row.Id, out var unitTimes);
                var completedAt = statusTimes?.completedAt;
                var isCompleted = row.Status == "Completed";
                var isInProgress = row.Status != null && activeStatuses.Contains(row.Status);
                var completionDuration = isCompleted ? DurationMinutes(row.CreatedAt, completedAt) : null;
                var currentWait = isInProgress ? DurationMinutes(row.CreatedAt, now) : null;
                var lastActivityAt = statusTimes?.lastStatusAt;
                if (unitTimes?.lastUnitEventAt is DateTime unitEventAt && (!lastActivityAt.HasValue || unitEventAt > lastActivityAt.Value))
                    lastActivityAt = unitEventAt;
                return new
                {
                    requestId = row.Id,
                    hospitalId = row.RequestingHospitalId,
                    hospitalName = pageHospitalNames.GetValueOrDefault(row.RequestingHospitalId, $"รพ. #{row.RequestingHospitalId}"),
                    submittedAt = row.CreatedAt,
                    status = row.Status,
                    isCompleted,
                    isInProgress,
                    completionDurationMinutes = completionDuration,
                    currentWaitMinutes = currentWait,
                    lastActivityAt = lastActivityAt ?? row.CreatedAt,
                    acknowledgedAt = row.AcknowledgedDate ?? statusTimes?.acknowledgedAt,
                    firstAllocationAt = unitTimes?.firstApprovalAt,
                    firstShippingAt = unitTimes?.firstShippingAt,
                    completedAt
                };
            }).ToList();

            var missingCompletionTimestampCount = Math.Max(0, completedCount - completedDurationCount);
            var missingCurrentWaitTimestampCount = Math.Max(0, inProgressCount - currentWaitCount);
            return Ok(new
            {
                success = true,
                scope = new { isHub = isHubAdmin, filteredHospitalId = scopedHospitalId },
                filters = new { startDate, endDate, hospitalId = scopedHospitalId, status = statusFilter, dateField = "BloodRequest.CreatedAt", endDateInclusive = true },
                evaluatedAt = now,
                timeBasis = "เวลาท้องถิ่นของ Server ตาม DateTime.Now ที่ใช้ใน Workflow เดิม",
                kpi = new
                {
                    totalRequests,
                    averageCompletedWaitMinutes = averageCompletedMinutes,
                    maximumCurrentWaitMinutes = maximumCurrentWaitMinutes,
                    completedRequests = completedCount,
                    inProgressRequests = inProgressCount,
                    completedWithValidDuration = completedDurationCount,
                    inProgressWithValidWait = currentWaitCount,
                    completedMissingOrInvalidTimestamp = missingCompletionTimestampCount,
                    inProgressMissingOrFutureCreatedAt = missingCurrentWaitTimestampCount,
                    missingCreatedAt = missingCreatedAtCount,
                    averageSubmitToAcknowledgedMinutes = await submitToAcknowledge.Select(minutes => (double?)minutes).AverageAsync(cancellationToken),
                    submitToAcknowledgedSamples = submitToAcknowledgeCount,
                    averageAcknowledgedToFirstAllocationMinutes = averageAcknowledgeToAllocationMinutes,
                    acknowledgedToFirstAllocationSamples = acknowledgeToAllocationCount,
                    averageFirstAllocationToFirstShippingMinutes = averageAllocationToShippingMinutes,
                    firstAllocationToFirstShippingSamples = allocationToShippingCount,
                    averageFirstShippingToFirstReceiveMinutes = averageShippingToReceiveMinutes,
                    firstShippingToFirstReceiveSamples = shippingToReceiveCount
                },
                waitTimeStats = new
                {
                    valueLimit = WaitValueLimit,
                    minimumSample = WaitMinimumSample,
                    percentileMethod = "P90 แบบ nearest-rank: เรียงค่าแล้วใช้ลำดับที่ ceil(0.9 × n); มัธยฐานกรณี n คู่ใช้ค่าเฉลี่ยของสองค่ากลาง",
                    anyTruncated = anyWaitSegmentTruncated,
                    segments = waitSegments
                },
                pendingRequests,
                pendingRequestsTotal = pendingTotal,
                pendingRequestsLimit = PendingRequestLimit,
                pendingRequestsTruncated = pendingTotal > PendingRequestLimit,
                averageWaitByHospital,
                dailyWaitTrend,
                dailyWaitTrendTotalDays = dailyWaitTotalDays,
                dailyWaitTrendTruncated = dailyWaitTotalDays > 366,
                requests = detailRows,
                pagination = new { page = safePage, pageSize = safePageSize, totalRequests, totalPages },
                limitations = new[]
                {
                    "เวลาสำเร็จใช้ RequestStatusLog ที่มี Status=Completed; รายการ Completed ที่ไม่มี Log หรือเวลาติดลบไม่ถูกรวมใน Average",
                    "เวลาอนุมัติใช้เวลาแรกของ BloodUnitHistory ApproveAllocation/ApproveOutstandingAllocation ที่ยังเชื่อม BloodRequestId ได้ จึงแทนเวลาอนุมัติระดับคำขอได้เฉพาะกรณีมีการจัดสรรถุง",
                    "เวลาจัดส่งใช้เวลาแรกของ BloodUnitHistory ActionType=Shipping; เป็นเวลาเริ่มส่งถุงแรก ไม่ใช่เวลาส่งครบทั้งคำขอ",
                    "คำขอที่ยกเลิก ปฏิเสธ หมดอายุ หรือสถานะสิ้นสุดอื่นยังอยู่ในจำนวนคำขอตามตัวกรอง แต่ไม่นำไปคำนวณ Completion Wait; รายการที่กำลังดำเนินการใช้เวลา ณ evaluatedAt",
                    "การกรองวันที่ใช้วันสร้างคำขอ; Event ของคำขอใน cohort อาจเกิดหลัง endDate และยังใช้คำนวณระยะเวลาตลอดวงจร",
                    "วันที่และเวลาถูกเก็บ/สร้างด้วย DateTime.Now ใน Workflow เดิม จึงรายงานตามเวลาท้องถิ่นของ Server ไม่แปลงเป็น UTC",
                    "ไม่มีการแสดงชื่อหรือเลขประจำตัวผู้ป่วย",
                    "มัธยฐานและ P90 คำนวณจากค่านาทีของ cohort ไม่เกิน 20,000 ค่าต่อช่วง (คำขอใหม่สุดก่อน) ถ้าเกินจะแจ้งว่าถูกตัด; P90 ใช้วิธี nearest-rank",
                    "ช่วง ส่ง → รับ ใช้ Shipping แรกของคำขอ ถึง Receive แรกของคำขอที่เกิดตั้งแต่ Shipping แรก จาก BloodUnitHistory (Receive ที่ HUB ก่อนส่งออกไม่นับ)",
                    "กลุ่มที่มีตัวอย่างน้อยกว่า 5 รายการแสดงว่า \"ข้อมูลน้อย\" ค่าสถิติอาจคลาดเคลื่อนสูง",
                    "ตารางคำขอที่ค้างอยู่ตอนนี้ไม่ใช้ตัวกรองวันที่และสถานะ (แสดงทุกคำขอที่ยังดำเนินการในขอบเขตโรงพยาบาล) เรียงจากรอนานสุด แสดงไม่เกิน 200 รายการ; สถานะ Outstanding ถือเป็นขั้นรออนุมัติส่วนที่ค้าง"
                }
            });
        }

        private const int WaitValueLimit = 20000;
        private const int WaitMinimumSample = 5;
        private const int PendingRequestLimit = 200;

        private sealed class WaitSample
        {
            public int Minutes { get; set; }
            public string? Urgency { get; set; }
            public string? RequestType { get; set; }
            public DateTime? CreatedAt { get; set; }
        }

        private static object WaitStats(string key, IEnumerable<WaitSample> samples)
        {
            var sorted = samples.Select(sample => sample.Minutes).OrderBy(minutes => minutes).ToList();
            var n = sorted.Count;
            double? median = null;
            int? p90 = null;
            if (n > 0)
            {
                median = n % 2 == 1 ? sorted[n / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2.0;
                p90 = sorted[Math.Max(0, (int)Math.Ceiling(0.9 * n) - 1)];
            }
            return new
            {
                key,
                samples = n,
                lowSample = n < WaitMinimumSample,
                medianMinutes = median,
                p90Minutes = p90,
                averageMinutes = n > 0 ? Math.Round(sorted.Average(), 1) : (double?)null
            };
        }

        private static long? DurationMinutes(DateTime? start, DateTime? end)
        {
            if (!start.HasValue || !end.HasValue || end.Value < start.Value)
                return null;
            return (long)Math.Floor((end.Value - start.Value).TotalMinutes);
        }

        [HttpGet("bag-journey/search")]
        public async Task<IActionResult> SearchBagJourney(
            [FromQuery] string? barcode,
            [FromQuery] string? bloodGroup,
            [FromQuery] string? productCode,
            [FromQuery] int? hospitalId,
            [FromQuery] string? status,
            [FromQuery] DateTime? startDate,
            [FromQuery] DateTime? endDate,
            [FromQuery] int? limit,
            CancellationToken cancellationToken)
        {
            if (startDate.HasValue && endDate.HasValue && startDate.Value.Date > endDate.Value.Date)
                return BadRequest(new { success = false, message = "วันที่เริ่มต้นต้องไม่อยู่หลังวันที่สิ้นสุด" });

            var isHubAdmin = User.IsInRole("HUB_ADMIN");
            int? scopedHospitalId = hospitalId;
            if (!isHubAdmin)
            {
                var claimValue = User.FindFirst("hospital_id")?.Value;
                if (!int.TryParse(claimValue, out var currentHospitalId) || currentHospitalId <= 0)
                    return StatusCode(StatusCodes.Status403Forbidden, new { success = false, message = "ไม่พบโรงพยาบาลของผู้ใช้งาน" });
                scopedHospitalId = currentHospitalId;
            }
            else if (scopedHospitalId is <= 0)
            {
                scopedHospitalId = null;
            }

            var query = _context.BloodUnits.AsNoTracking().AsQueryable();
            if (scopedHospitalId.HasValue)
                query = query.Where(unit => unit.HospitalId == scopedHospitalId.Value);

            var normalizedBarcode = barcode?.Trim();
            if (!string.IsNullOrWhiteSpace(normalizedBarcode))
                query = query.Where(unit => unit.BagNumber == normalizedBarcode);
            if (!string.IsNullOrWhiteSpace(bloodGroup))
                query = query.Where(unit => unit.BloodType == bloodGroup.Trim());
            if (!string.IsNullOrWhiteSpace(productCode))
                query = query.Where(unit => unit.ProductCode == productCode.Trim());
            if (!string.IsNullOrWhiteSpace(status))
                query = query.Where(unit => unit.Status == status.Trim());
            if (isHubAdmin && scopedHospitalId.HasValue)
                query = query.Where(unit => unit.HospitalId == scopedHospitalId.Value);

            var eventQuery = _context.BloodUnitHistories.AsNoTracking();
            if (startDate.HasValue)
            {
                var start = startDate.Value.Date;
                eventQuery = eventQuery.Where(history => history.CreatedAt >= start);
            }
            if (endDate.HasValue)
            {
                var endExclusive = endDate.Value.Date.AddDays(1);
                eventQuery = eventQuery.Where(history => history.CreatedAt < endExclusive);
            }
            if (startDate.HasValue || endDate.HasValue)
            {
                query = query.Where(unit => eventQuery.Any(history => history.BloodUnitId == unit.Id));
            }

            const int maxResults = 200;
            var safeLimit = Math.Clamp(limit ?? 50, 1, maxResults);
            var units = await query
                .OrderByDescending(unit => unit.Id)
                .Take(safeLimit + 1)
                .Select(unit => new
                {
                    unit.Id,
                    unit.BagNumber,
                    bloodGroup = unit.BloodType,
                    unit.ProductCode,
                    unit.ExpiryDate,
                    currentStatus = unit.Status,
                    currentHospitalId = unit.HospitalId
                })
                .ToListAsync(cancellationToken);
            var isTruncated = units.Count > safeLimit;
            if (isTruncated)
                units.RemoveAt(units.Count - 1);

            var unitIds = units.Select(unit => unit.Id).ToArray();
            var historyByUnit = unitIds.Length == 0
                ? new Dictionary<int, BagHistorySummary>()
                : await _context.BloodUnitHistories.AsNoTracking()
                    .Where(history => unitIds.Contains(history.BloodUnitId))
                    .GroupBy(history => history.BloodUnitId)
                    .Select(group => new BagHistorySummary(
                        group.Key,
                        group.Count(),
                        group.Max(history => (DateTime?)history.CreatedAt)))
                    .ToDictionaryAsync(summary => summary.BloodUnitId, cancellationToken);

            var hospitalIds = units.Select(unit => unit.currentHospitalId).Distinct().ToArray();
            var hospitalNames = hospitalIds.Length == 0
                ? new Dictionary<int, string>()
                : await _context.Hospitals.AsNoTracking()
                    .Where(hospital => hospitalIds.Contains(hospital.id))
                    .ToDictionaryAsync(hospital => hospital.id, hospital => hospital.name, cancellationToken);
            var productCodes = units.Where(unit => unit.ProductCode != null)
                .Select(unit => unit.ProductCode!).Distinct().ToArray();
            var productNames = productCodes.Length == 0
                ? new Dictionary<string, string>()
                : await _context.BloodProducts.AsNoTracking()
                    .Where(product => productCodes.Contains(product.ProductCode))
                    .ToDictionaryAsync(product => product.ProductCode, product => product.ProductName, cancellationToken);

            var results = units.Select(unit => new
            {
                bloodUnitId = unit.Id,
                unit.BagNumber,
                unit.bloodGroup,
                unit.ProductCode,
                productName = unit.ProductCode != null && productNames.TryGetValue(unit.ProductCode, out var productName) ? productName : null,
                unit.ExpiryDate,
                unit.currentStatus,
                unit.currentHospitalId,
                currentHospitalName = hospitalNames.GetValueOrDefault(unit.currentHospitalId),
                historyCount = historyByUnit.GetValueOrDefault(unit.Id)?.Count ?? 0,
                lastHistoryAt = historyByUnit.GetValueOrDefault(unit.Id)?.LastHistoryAt
            }).ToList();

            return Ok(new { success = true, items = results, isTruncated, limit = safeLimit,
                limitations = new[] { "วันที่กรองค้นหาจาก BloodUnitHistory.CreatedAt; ข้อมูลสรุปสถานะและโรงพยาบาลเป็นค่าปัจจุบัน", "ขอบเขตผู้ใช้โรงพยาบาลจำกัดด้วย BloodUnit.HospitalId ตาม hospital_id ใน Claims" } });
        }

        [HttpGet("bag-journey/{bloodUnitId:int}")]
        public async Task<IActionResult> GetBagJourney(int bloodUnitId, CancellationToken cancellationToken)
        {
            var unitQuery = _context.BloodUnits.AsNoTracking().Where(unit => unit.Id == bloodUnitId);
            if (!User.IsInRole("HUB_ADMIN"))
            {
                var claimValue = User.FindFirst("hospital_id")?.Value;
                if (!int.TryParse(claimValue, out var currentHospitalId) || currentHospitalId <= 0)
                    return StatusCode(StatusCodes.Status403Forbidden, new { success = false, message = "ไม่พบโรงพยาบาลของผู้ใช้งาน" });
                unitQuery = unitQuery.Where(unit => unit.HospitalId == currentHospitalId);
            }

            var unit = await unitQuery.Select(row => new
            {
                bloodUnitId = row.Id,
                row.BagNumber,
                bloodGroup = row.BloodType,
                row.ProductCode,
                row.ExpiryDate,
                currentStatus = row.Status,
                currentHospitalId = row.HospitalId
            }).SingleOrDefaultAsync(cancellationToken);
            if (unit == null)
                return NotFound(new { success = false, message = "ไม่พบถุงเลือดในขอบเขตที่ผู้ใช้เข้าถึงได้" });

            var history = await _context.BloodUnitHistories.AsNoTracking()
                .Where(row => row.BloodUnitId == bloodUnitId)
                .OrderByDescending(row => row.CreatedAt)
                .ThenByDescending(row => row.Id)
                .Select(row => new
                {
                    row.Id,
                    row.CreatedAt,
                    row.ActionType,
                    previousStatus = row.OldStatus,
                    newStatus = row.NewStatus,
                    hospitalId = row.LocationId,
                    row.UserId,
                    // ประวัติการใช้เลือดทุกแบบเก็บ HN / ชื่อผู้ป่วยในหมายเหตุ จึงไม่ส่งออกในรายงาน
                    remarks = TransfuseRemarkActionTypes.Contains(row.ActionType) ? null : row.Remarks
                })
                .Take(2001)
                .ToListAsync(cancellationToken);
            var historyTruncated = history.Count > 2000;
            if (historyTruncated)
                history.RemoveAt(history.Count - 1);
            history.Reverse();

            var locationIds = history.Select(row => row.hospitalId).Append(unit.currentHospitalId).Distinct().ToArray();
            var locationNames = await _context.Hospitals.AsNoTracking()
                .Where(hospital => locationIds.Contains(hospital.id))
                .ToDictionaryAsync(hospital => hospital.id, hospital => hospital.name, cancellationToken);
            var userIds = history.Where(row => row.UserId.HasValue).Select(row => row.UserId!.Value).Distinct().ToArray();
            var actorNames = userIds.Length == 0
                ? new Dictionary<int, string>()
                : await _context.Users.AsNoTracking()
                    .Where(user => userIds.Contains(user.Id))
                    .ToDictionaryAsync(user => user.Id, user => (user.FirstName + " " + user.LastName).Trim(), cancellationToken);
            var productName = unit.ProductCode == null ? null : await _context.BloodProducts.AsNoTracking()
                .Where(product => product.ProductCode == unit.ProductCode)
                .Select(product => product.ProductName)
                .FirstOrDefaultAsync(cancellationToken);

            return Ok(new
            {
                success = true,
                bloodUnit = new
                {
                    unit.bloodUnitId,
                    unit.BagNumber,
                    unit.bloodGroup,
                    unit.ProductCode,
                    productName,
                    collectionDate = (DateTime?)null,
                    unit.ExpiryDate,
                    unit.currentStatus,
                    unit.currentHospitalId,
                    currentHospitalName = locationNames.GetValueOrDefault(unit.currentHospitalId),
                    lastUpdated = history.LastOrDefault()?.CreatedAt
                },
                timeline = history.Select(row => new
                {
                    row.Id,
                    row.CreatedAt,
                    row.ActionType,
                    row.previousStatus,
                    row.newStatus,
                    row.hospitalId,
                    hospitalName = locationNames.GetValueOrDefault(row.hospitalId),
                    actorName = row.UserId.HasValue ? actorNames.GetValueOrDefault(row.UserId.Value) : null,
                    row.remarks
                }),
                historyTruncated,
                limitations = new[] { "Timeline แสดงเฉพาะ BloodUnitHistory ที่บันทึกจริง เรียงตาม CreatedAt และ Id", "ไม่พบวันที่เก็บเลือดใน BloodUnit Model จึงไม่แสดง Collection Date", "ไม่แสดง PatientId และซ่อนหมายเหตุของการใช้เลือด (Transfuse, การแก้ไขและการยกเลิกบันทึกใช้) เพราะบันทึก HN และชื่อผู้ป่วยในช่อง Remarks", "การส่งขนส่งที่ถูกยกเลิกยังแสดงใน Timeline ตามที่เกิดขึ้นจริง ตามด้วยเหตุการณ์ยกเลิกการส่งขนส่ง", "Last Updated หมายถึงเวลาของประวัติล่าสุดที่มี ไม่ใช่เวลาแก้ไข BloodUnit" }
            });
        }

        [HttpGet("hospital-issue-summary")]
        public async Task<IActionResult> GetHospitalIssueSummary(
            [FromQuery] DateTime? startDate,
            [FromQuery] DateTime? endDate,
            [FromQuery] int? hospitalId,
            [FromQuery] int? limit,
            CancellationToken cancellationToken)
        {
            if (startDate.HasValue && endDate.HasValue && startDate.Value.Date > endDate.Value.Date)
                return BadRequest(new { success = false, message = "วันที่เริ่มต้นต้องไม่อยู่หลังวันที่สิ้นสุด" });

            var isHubAdmin = User.IsInRole("HUB_ADMIN");
            int scopedHospitalId;
            if (isHubAdmin)
            {
                if (!hospitalId.HasValue || hospitalId.Value <= 0)
                    return BadRequest(new { success = false, message = "กรุณาเลือกโรงพยาบาลปลายทาง" });
                scopedHospitalId = hospitalId.Value;
            }
            else
            {
                var claimValue = User.FindFirst("hospital_id")?.Value;
                if (!int.TryParse(claimValue, out scopedHospitalId) || scopedHospitalId <= 0)
                    return StatusCode(StatusCodes.Status403Forbidden, new { success = false, message = "ไม่พบโรงพยาบาลของผู้ใช้งาน" });
            }

            var destinationHospital = await _context.Hospitals.AsNoTracking()
                .Where(hospital => hospital.id == scopedHospitalId)
                .Select(hospital => new { hospital.id, hospital.name, hospital.type })
                .FirstOrDefaultAsync(cancellationToken);
            if (destinationHospital == null || destinationHospital.type == "HUB")
                return BadRequest(new { success = false, message = "โรงพยาบาลปลายทางไม่ถูกต้อง" });

            var issuerHospital = await _context.Hospitals.AsNoTracking()
                .Where(hospital => hospital.type == "HUB")
                .OrderBy(hospital => hospital.id)
                .Select(hospital => new { hospital.id, hospital.name })
                .FirstOrDefaultAsync(cancellationToken);
            if (issuerHospital == null)
                return StatusCode(StatusCodes.Status500InternalServerError, new { success = false, message = "ไม่พบโรงพยาบาลศูนย์" });

            var start = startDate?.Date;
            var endExclusive = endDate?.Date.AddDays(1);
            var histories = _context.BloodUnitHistories.AsNoTracking();
            var candidates =
                from unit in _context.BloodUnits.AsNoTracking()
                // เวลาอนุมัติจ่ายครั้งแรกของถุง: Receive ที่ HUB จาก add-batch (ก่อนอนุมัติ) จะไม่ถูกนับเป็นการรับของ รพ.ปลายทาง
                let firstApprovalAt = histories.Where(history => history.BloodUnitId == unit.Id
                        && (history.ActionType == "ApproveAllocation" || history.ActionType == "ApproveOutstandingAllocation"))
                    .Min(history => (DateTime?)history.CreatedAt)
                let receive = histories.Where(history => history.BloodUnitId == unit.Id && history.ActionType == "Receive"
                        && history.CreatedAt >= firstApprovalAt)
                    .OrderBy(history => history.CreatedAt).ThenBy(history => history.Id)
                    .Select(history => new { history.CreatedAt, history.LocationId }).FirstOrDefault()
                // ไม่นับการส่งที่ถูกยกเลิกภายหลัง (ถุงกลับไปอยู่ HUB แล้ว ไม่ใช่ "ส่งแล้ว ยังไม่รับ")
                let shipping = histories.Where(history => history.BloodUnitId == unit.Id && history.ActionType == "Shipping"
                        && history.CreatedAt >= firstApprovalAt
                        && !histories.Any(undo => undo.BloodUnitId == history.BloodUnitId && undo.ActionType == "ShippingUndo" && undo.Id > history.Id))
                    .OrderBy(history => history.CreatedAt).ThenBy(history => history.Id)
                    .Select(history => new { history.CreatedAt, history.LocationId }).FirstOrDefault()
                let latestAction = histories.Where(history => history.BloodUnitId == unit.Id)
                    .OrderByDescending(history => history.CreatedAt).ThenByDescending(history => history.Id)
                    .Select(history => history.ActionType).FirstOrDefault()
                where histories.Any(history => history.BloodUnitId == unit.Id
                    && (history.ActionType == "ApproveAllocation" || history.ActionType == "ApproveOutstandingAllocation"))
                    && latestAction != "CancelExpiredReturn"
                select new { Unit = unit, Receive = receive, Shipping = shipping };

            var eligible =
                from candidate in candidates
                join request in _context.BloodRequests.AsNoTracking()
                    on candidate.Unit.BloodRequestId equals (int?)request.Id into requestGroup
                from request in requestGroup.DefaultIfEmpty()
                where (request == null || request.Status == null
                    || (request.Status != "Cancelled" && request.Status != "Rejected"))
                    && ((candidate.Receive != null
                            && (!start.HasValue || candidate.Receive.CreatedAt >= start.Value)
                            && (!endExclusive.HasValue || candidate.Receive.CreatedAt < endExclusive.Value)
                            && candidate.Receive.LocationId == scopedHospitalId)
                        || (candidate.Receive == null && candidate.Shipping != null
                            && (!start.HasValue || candidate.Shipping.CreatedAt >= start.Value)
                            && (!endExclusive.HasValue || candidate.Shipping.CreatedAt < endExclusive.Value)
                            && candidate.Shipping.LocationId == scopedHospitalId))
                select new
                {
                    candidate.Unit,
                    candidate.Receive,
                    candidate.Shipping,
                    IsReceived = candidate.Receive != null
                };

            var reportQuery =
                from row in eligible
                join product in _context.BloodProducts.AsNoTracking()
                    on row.Unit.ProductCode equals product.ProductCode into productGroup
                from product in productGroup.DefaultIfEmpty()
                select new
                {
                    bloodUnitId = row.Unit.Id,
                    requestNumber = row.Unit.BloodRequestId,
                    bagNumber = row.Unit.BagNumber,
                    productCode = row.Unit.ProductCode,
                    productName = product == null ? null : product.ProductName,
                    bloodType = row.Unit.BloodType,
                    expiryDate = row.Unit.ExpiryDate,
                    shippingDate = row.Shipping == null ? (DateTime?)null : row.Shipping.CreatedAt,
                    receivedDate = row.Receive == null ? (DateTime?)null : row.Receive.CreatedAt,
                    groupFlag = row.IsReceived ? "received" : "sent-not-received"
                };

            var matchedCount = await reportQuery.CountAsync(cancellationToken);
            var safeLimit = Math.Clamp(limit ?? MaxRequestDetails, 1, MaxRequestDetails);
            var productTotals = await reportQuery
                .GroupBy(row => new { row.groupFlag, row.productCode, row.productName, row.bloodType })
                .Select(group => new
                {
                    groupFlag = group.Key.groupFlag,
                    productCode = group.Key.productCode,
                    productName = group.Key.productName,
                    bloodType = group.Key.bloodType,
                    count = group.Count()
                })
                .OrderBy(row => row.groupFlag).ThenBy(row => row.productName).ThenBy(row => row.bloodType)
                .ToListAsync(cancellationToken);
            var receivedTotal = await reportQuery.CountAsync(row => row.groupFlag == "received", cancellationToken);
            var sentNotReceivedTotal = matchedCount - receivedTotal;
            var rows = await reportQuery.OrderBy(row => row.bagNumber).ThenBy(row => row.bloodUnitId)
                .Take(safeLimit).ToListAsync(cancellationToken);
            var totals = new
            {
                received = new { total = receivedTotal, byProductAndBloodType = productTotals.Where(row => row.groupFlag == "received") },
                sentNotReceived = new { total = sentNotReceivedTotal, byProductAndBloodType = productTotals.Where(row => row.groupFlag == "sent-not-received") },
                grandTotal = matchedCount
            };

            return Ok(new
            {
                success = true,
                issuerHospitalName = issuerHospital.name,
                hospitalId = destinationHospital.id,
                hospitalName = destinationHospital.name,
                startDate = start,
                endDate = endDate?.Date,
                evaluatedAt = DateTime.Now,
                items = rows,
                totals,
                totalMatched = matchedCount,
                isTruncated = matchedCount > safeLimit,
                limit = safeLimit,
                limitations = new[]
                {
                    "ยอดสรุปคำนวณจากรายการทั้งหมดในฐานข้อมูล ส่วนรายละเอียดแสดงได้ไม่เกิน 2,000 ถุง",
                    "กลุ่มรับแล้วนับจาก Receive รายการแรกที่เกิดตั้งแต่เวลาอนุมัติจ่ายครั้งแรกของถุง (ApproveAllocation/ApproveOutstandingAllocation); กลุ่มส่งแล้วไม่พบรับนับถุงที่มี Shipping ตั้งแต่เวลาอนุมัติแรก แต่ยังไม่มี Receive ตั้งแต่เวลานั้น (Receive ที่ HUB ก่อนอนุมัติไม่นับ)",
                    "ปลายทางอ้างอิง LocationId จากประวัติ Receive หรือ Shipping ไม่ใช่ BloodUnit.HospitalId"
                }
            });
        }
        [HttpGet("rational-use")]
        public async Task<IActionResult> GetRationalUseReport(
            [FromQuery] DateTime? startDate,
            [FromQuery] DateTime? endDate,
            [FromQuery] int? hospitalId,
            [FromQuery] string? productCode,
            CancellationToken cancellationToken)
        {
            if (startDate.HasValue && endDate.HasValue && startDate.Value.Date > endDate.Value.Date)
                return BadRequest(new { success = false, message = "วันเริ่มต้นต้องไม่อยู่หลังวันสิ้นสุด" });

            var isHubAdmin = User.IsInRole("HUB_ADMIN");
            int? scopedHospitalId = hospitalId;
            if (!isHubAdmin)
            {
                var claimValue = User.FindFirst("hospital_id")?.Value;
                if (!int.TryParse(claimValue, out var currentHospitalId) || currentHospitalId <= 0)
                    return StatusCode(StatusCodes.Status403Forbidden, new { success = false, message = "ไม่พบโรงพยาบาลของผู้ใช้งาน" });
                scopedHospitalId = currentHospitalId;
            }
            else if (scopedHospitalId is <= 0)
            {
                scopedHospitalId = null;
            }

            var productFilter = string.IsNullOrWhiteSpace(productCode) ? null : productCode.Trim().ToUpperInvariant();

            // Cohort: คำขอที่ไม่ถูกปฏิเสธ/ยกเลิก กรองวันที่ด้วย bloodrequests.created_at ใน SQL
            var cohort = _context.BloodRequests.AsNoTracking()
                .Where(request => request.Status == null || (request.Status != "Rejected" && request.Status != "Cancelled"));
            if (scopedHospitalId.HasValue)
                cohort = cohort.Where(request => request.RequestingHospitalId == scopedHospitalId.Value);
            if (startDate.HasValue)
            {
                var start = startDate.Value.Date;
                cohort = cohort.Where(request => request.CreatedAt >= start);
            }
            if (endDate.HasValue)
            {
                var endExclusive = endDate.Value.Date.AddDays(1);
                cohort = cohort.Where(request => request.CreatedAt < endExclusive);
            }

            // ส่วนที่ 1: สัดส่วน Stock / Patient (ใช้ตัวกรองผลิตภัณฑ์)
            var typeQuery = productFilter == null
                ? cohort
                : cohort.Where(request => request.productCode != null && request.productCode.Trim() == productFilter);
            var typeRows = await typeQuery
                .GroupBy(request => new { request.RequestingHospitalId, request.RequestType })
                .Select(group => new RequestTypeMixRow(group.Key.RequestingHospitalId, group.Key.RequestType, group.Count(), group.Sum(request => request.Amount)))
                .ToListAsync(cancellationToken);

            // ส่วนที่ 2: Hb ก่อนขอ PRC (Patient + product_code = PRC เสมอ ไม่ใช้ตัวกรองผลิตภัณฑ์)
            var patientCohort = cohort.Where(request => request.RequestType == "Patient");
            var hbRows = await patientCohort
                .Where(request => request.productCode != null && request.productCode.Trim() == "PRC")
                .Select(request => new
                {
                    hospitalId = request.RequestingHospitalId,
                    urgency = request.Urgency,
                    bucket = request.HbLevel == null ? "missing"
                        : request.HbLevel < 1m || request.HbLevel > 25m ? "outOfRange"
                        : request.HbLevel < 7m ? "lt7"
                        : request.HbLevel < 8m ? "7to7.9"
                        : request.HbLevel < 10m ? "8to9.9"
                        : "gte10"
                })
                .GroupBy(row => new { row.hospitalId, row.urgency, row.bucket })
                .Select(group => new HbBucketRow(group.Key.hospitalId, group.Key.urgency, group.Key.bucket, group.Count()))
                .ToListAsync(cancellationToken);
            var patientRequestsWithoutProduct = await patientCohort
                .CountAsync(request => request.productCode == null || request.productCode.Trim() == "", cancellationToken);

            var hospitalIds = typeRows.Select(row => row.HospitalId).Concat(hbRows.Select(row => row.HospitalId)).Distinct().ToList();
            var hospitalInfo = await _context.Hospitals.AsNoTracking()
                .Where(hospital => hospitalIds.Contains(hospital.id))
                .Select(hospital => new { hospital.id, hospital.name, hospital.type })
                .ToDictionaryAsync(hospital => hospital.id, cancellationToken);
            string HospitalName(int id) => hospitalInfo.TryGetValue(id, out var info) ? info.name : $"รพ. #{id}";
            string? HospitalType(int id) => hospitalInfo.TryGetValue(id, out var info) ? info.type : null;

            object BuildMix(IEnumerable<RequestTypeMixRow> source)
            {
                var rows = source.ToList();
                int Requests(string type) => rows.Where(row => string.Equals(row.RequestType, type, StringComparison.OrdinalIgnoreCase)).Sum(row => row.Requests);
                int Bags(string type) => rows.Where(row => string.Equals(row.RequestType, type, StringComparison.OrdinalIgnoreCase)).Sum(row => row.Bags);
                var totalRequests = rows.Sum(row => row.Requests);
                var totalBags = rows.Sum(row => row.Bags);
                var patientRequests = Requests("Patient");
                var stockRequests = Requests("Stock");
                var patientBags = Bags("Patient");
                var stockBags = Bags("Stock");
                return new
                {
                    totalRequests,
                    totalBags,
                    patientRequests,
                    patientBags,
                    stockRequests,
                    stockBags,
                    otherRequests = totalRequests - patientRequests - stockRequests,
                    otherBags = totalBags - patientBags - stockBags,
                    patientRequestPercent = Percent(patientRequests, totalRequests),
                    stockRequestPercent = Percent(stockRequests, totalRequests),
                    patientBagPercent = Percent(patientBags, totalBags),
                    stockBagPercent = Percent(stockBags, totalBags)
                };
            }

            var requestTypeByHospital = typeRows
                .GroupBy(row => row.HospitalId)
                .Select(group => new { hospitalId = group.Key, hospitalName = HospitalName(group.Key), hospitalType = HospitalType(group.Key), mix = BuildMix(group) })
                .OrderBy(row => row.hospitalName)
                .ToList();

            var bucketKeys = new[] { "lt7", "7to7.9", "8to9.9", "gte10", "missing", "outOfRange" };
            object BuildHbGroup(string key, string label, IEnumerable<HbBucketRow> source)
            {
                var rows = source.ToList();
                var n = rows.Sum(row => row.Count);
                return new
                {
                    key,
                    label,
                    n,
                    lowSample = n < RationalUseMinimumSample,
                    buckets = bucketKeys.Select(bucket =>
                    {
                        var count = rows.Where(row => row.Bucket == bucket).Sum(row => row.Count);
                        return new { key = bucket, count, percent = Percent(count, n) };
                    }).ToList()
                };
            }

            string UrgencyKey(string? urgency) => string.Equals(urgency, "Emergency", StringComparison.OrdinalIgnoreCase) ? "Emergency"
                : string.Equals(urgency, "Normal", StringComparison.OrdinalIgnoreCase) ? "Normal" : "Unknown";
            var urgencyLabels = new Dictionary<string, string> { ["Emergency"] = "ฉุกเฉิน (Emergency)", ["Normal"] = "ปกติ (Normal)", ["Unknown"] = "ไม่ระบุความเร่งด่วน" };
            var hbByUrgency = hbRows
                .GroupBy(row => UrgencyKey(row.Urgency))
                .OrderBy(group => group.Key == "Emergency" ? 0 : group.Key == "Normal" ? 1 : 2)
                .Select(group => BuildHbGroup(group.Key, urgencyLabels[group.Key], group))
                .ToList();
            var hbByHospital = hbRows
                .GroupBy(row => row.HospitalId)
                .Select(group => new { hospitalId = group.Key, hospitalName = HospitalName(group.Key), hospitalType = HospitalType(group.Key), distribution = BuildHbGroup($"hospital-{group.Key}", HospitalName(group.Key), group) })
                .OrderBy(row => row.hospitalName)
                .ToList();

            var productOptions = await _context.BloodProducts.AsNoTracking()
                .OrderBy(product => product.ProductCode)
                .Select(product => new { productCode = product.ProductCode, productName = product.ProductName })
                .ToListAsync(cancellationToken);

            return Ok(new
            {
                success = true,
                scope = new { isHub = isHubAdmin, filteredHospitalId = scopedHospitalId },
                filters = new { startDate = startDate?.Date, endDate = endDate?.Date, hospitalId = scopedHospitalId, productCode = productFilter, dateField = "bloodrequests.created_at", endDateInclusive = true, excludedStatuses = new[] { "Rejected", "Cancelled" } },
                evaluatedAt = DateTime.Now,
                requestTypeMix = new
                {
                    productFilterApplied = productFilter != null,
                    network = BuildMix(typeRows),
                    byHospital = requestTypeByHospital
                },
                hbDistribution = new
                {
                    productCode = "PRC",
                    requestType = "Patient",
                    usesProductFilter = false,
                    minimumSample = RationalUseMinimumSample,
                    buckets = new[]
                    {
                        new { key = "lt7", label = "น้อยกว่า 7 g/dL" },
                        new { key = "7to7.9", label = "7.0–7.9 g/dL" },
                        new { key = "8to9.9", label = "8.0–9.9 g/dL" },
                        new { key = "gte10", label = "ตั้งแต่ 10 g/dL ขึ้นไป" },
                        new { key = "missing", label = "ไม่ได้ระบุ Hb" },
                        new { key = "outOfRange", label = "ค่านอกช่วงที่เป็นไปได้" }
                    },
                    overall = BuildHbGroup("all", "ทั้งหมด", hbRows),
                    byUrgency = hbByUrgency,
                    byHospital = hbByHospital,
                    patientRequestsWithoutProduct
                },
                productOptions,
                limitations = new[]
                {
                    "ระบบไม่มีข้อมูล crossmatch จึงคำนวณ C/T ratio ไม่ได้",
                    "Hb เป็นค่าที่กรอกตอนขอเลือด อาจไม่ใช่ค่าล่าสุดก่อนให้เลือด",
                    "ตั้งแต่เวอร์ชัน 1.3.0 แบบฟอร์มขอเลือดให้กรอก Hb หรือ Hct อย่างน้อย 1 ช่อง คำขอที่กรอกเฉพาะ Hct จะถูกนับเป็น \"ไม่มีค่า Hb\"",
                    "ยังวัด \"ร้อยละการให้เลือดตามแนวปฏิบัติ\" ไม่ได้ เพราะระบบไม่มีการบันทึกข้อบ่งชี้ตามแนวปฏิบัติ",
                    "ค่า Hb ที่น้อยกว่า 1 หรือมากกว่า 25 g/dL ถูกแยกเป็น \"ค่านอกช่วงที่เป็นไปได้\" เพราะน่าจะเป็นการกรอกผิด และไม่นำไปรวมในช่วง Hb อื่น",
                    "ส่วน Hb นับเฉพาะคำขอ Patient ที่ product_code = PRC; คำขอ Patient ที่ไม่ระบุผลิตภัณฑ์ไม่ถูกนับเป็น PRC",
                    "นับเฉพาะคำขอที่สถานะไม่ใช่ Rejected หรือ Cancelled และกรองวันที่ด้วยวันสร้างคำขอ (bloodrequests.created_at)"
                }
            });
        }

        [HttpGet("issued-unused")]
        public async Task<IActionResult> GetIssuedUnusedReport(
            [FromQuery] DateTime? startDate,
            [FromQuery] DateTime? endDate,
            [FromQuery] int? hospitalId,
            [FromQuery] string? productCode,
            [FromQuery] string? bloodType,
            [FromQuery] int? limit,
            CancellationToken cancellationToken)
        {
            if (startDate.HasValue && endDate.HasValue && startDate.Value.Date > endDate.Value.Date)
                return BadRequest(new { success = false, message = "วันเริ่มต้นต้องไม่อยู่หลังวันสิ้นสุด" });

            var isHubAdmin = User.IsInRole("HUB_ADMIN");
            int? scopedHospitalId = hospitalId;
            if (!isHubAdmin)
            {
                var claimValue = User.FindFirst("hospital_id")?.Value;
                if (!int.TryParse(claimValue, out var currentHospitalId) || currentHospitalId <= 0)
                    return StatusCode(StatusCodes.Status403Forbidden, new { success = false, message = "ไม่พบโรงพยาบาลของผู้ใช้งาน" });
                scopedHospitalId = currentHospitalId;
            }
            else if (scopedHospitalId is <= 0)
            {
                scopedHospitalId = null;
            }

            var productFilter = string.IsNullOrWhiteSpace(productCode) ? null : productCode.Trim().ToUpperInvariant();
            var bloodTypeFilter = string.IsNullOrWhiteSpace(bloodType) ? null : bloodType.Trim().ToUpperInvariant();
            var safeLimit = Math.Clamp(limit ?? MaxRequestDetails, 1, MaxRequestDetails);
            var today = DateTime.Today;
            var start = startDate?.Date;
            var endExclusive = endDate?.Date.AddDays(1);
            var hubHospitalIds = await _context.Hospitals.AsNoTracking()
                .Where(hospital => hospital.type == "HUB")
                .Select(hospital => hospital.id)
                .ToListAsync(cancellationToken);

            // ตัวหาร: ถุงที่มีการอนุมัติจ่าย และมี Receive แรกที่ CreatedAt >= เวลาอนุมัติแรก ที่ รพ. ซึ่งไม่ใช่ HUB
            var histories = _context.BloodUnitHistories.AsNoTracking();
            var candidates =
                from unit in _context.BloodUnits.AsNoTracking()
                let firstApprovalAt = histories.Where(history => history.BloodUnitId == unit.Id
                        && (history.ActionType == "ApproveAllocation" || history.ActionType == "ApproveOutstandingAllocation"))
                    .Min(history => (DateTime?)history.CreatedAt)
                let receive = histories.Where(history => history.BloodUnitId == unit.Id && history.ActionType == "Receive"
                        && history.CreatedAt >= firstApprovalAt)
                    .OrderBy(history => history.CreatedAt).ThenBy(history => history.Id)
                    .Select(history => new { history.CreatedAt, history.LocationId }).FirstOrDefault()
                let latestAction = histories.Where(history => history.BloodUnitId == unit.Id)
                    .OrderByDescending(history => history.CreatedAt).ThenByDescending(history => history.Id)
                    .Select(history => history.ActionType).FirstOrDefault()
                let hasTransfuse = histories.Any(history => history.BloodUnitId == unit.Id && history.ActionType == "Transfuse")
                where firstApprovalAt != null && receive != null && latestAction != "CancelExpiredReturn"
                select new { Unit = unit, FirstApprovalAt = firstApprovalAt, Receive = receive, HasTransfuse = hasTransfuse };

            candidates = candidates.Where(candidate => !hubHospitalIds.Contains(candidate.Receive!.LocationId));
            if (scopedHospitalId.HasValue)
                candidates = candidates.Where(candidate => candidate.Receive!.LocationId == scopedHospitalId.Value);
            if (start.HasValue)
                candidates = candidates.Where(candidate => candidate.Receive!.CreatedAt >= start.Value);
            if (endExclusive.HasValue)
                candidates = candidates.Where(candidate => candidate.Receive!.CreatedAt < endExclusive.Value);
            if (productFilter != null)
                candidates = candidates.Where(candidate => candidate.Unit.ProductCode != null && candidate.Unit.ProductCode.Trim() == productFilter);
            if (bloodTypeFilter != null)
                candidates = candidates.Where(candidate => candidate.Unit.BloodType.Trim() == bloodTypeFilter);

            // จัดเข้าสถานะเดียวตามลำดับ: ให้ผู้ป่วยแล้ว > (สถานะ Available) เลยวันหมดอายุ / ยังอยู่ในอายุ > สถานะอื่น
            var reportQuery =
                from candidate in candidates
                join product in _context.BloodProducts.AsNoTracking()
                    on candidate.Unit.ProductCode equals product.ProductCode into productGroup
                from product in productGroup.DefaultIfEmpty()
                select new
                {
                    bloodUnitId = candidate.Unit.Id,
                    bagNumber = candidate.Unit.BagNumber,
                    productCode = candidate.Unit.ProductCode,
                    productName = product == null ? null : product.ProductName,
                    bloodType = candidate.Unit.BloodType,
                    status = candidate.Unit.Status,
                    expiryDate = candidate.Unit.ExpiryDate,
                    hospitalId = candidate.Receive!.LocationId,
                    receivedAt = candidate.Receive.CreatedAt,
                    category = candidate.HasTransfuse ? "transfused"
                        : candidate.Unit.Status != "Available" ? "other"
                        : candidate.Unit.ExpiryDate < today ? "expiredUnused"
                        : "inDateUnused",
                    isEstimatedExpiry = candidate.Unit.ExpiryDate.Date == candidate.FirstApprovalAt!.Value.Date.AddDays(35)
                };

            var categoryCounts = await reportQuery
                .GroupBy(row => row.category)
                .Select(group => new { category = group.Key, count = group.Count() })
                .ToListAsync(cancellationToken);
            var otherStatusCounts = await reportQuery
                .Where(row => row.category == "other")
                .GroupBy(row => row.status)
                .Select(group => new { status = group.Key, count = group.Count() })
                .OrderByDescending(row => row.count)
                .ToListAsync(cancellationToken);
            var hospitalCategoryRows = await reportQuery
                .GroupBy(row => new { row.hospitalId, row.category })
                .Select(group => new IssuedCategoryRow(group.Key.hospitalId, null, null, group.Key.category, group.Count()))
                .ToListAsync(cancellationToken);
            var productCategoryRows = await reportQuery
                .GroupBy(row => new { row.productCode, row.bloodType, row.category })
                .Select(group => new IssuedCategoryRow(0, group.Key.productCode, group.Key.bloodType, group.Key.category, group.Count()))
                .ToListAsync(cancellationToken);
            var estimatedExpiryCount = await reportQuery.CountAsync(row => row.isEstimatedExpiry, cancellationToken);
            var detailRows = await reportQuery
                .OrderByDescending(row => row.receivedAt).ThenBy(row => row.bloodUnitId)
                .Take(safeLimit)
                .ToListAsync(cancellationToken);

            var totalIssued = categoryCounts.Sum(row => row.count);
            var hospitalIds = hospitalCategoryRows.Select(row => row.HospitalId).Distinct().ToList();
            var hospitalNames = await _context.Hospitals.AsNoTracking()
                .Where(hospital => hospitalIds.Contains(hospital.id))
                .ToDictionaryAsync(hospital => hospital.id, hospital => hospital.name, cancellationToken);
            string HospitalName(int id) => hospitalNames.GetValueOrDefault(id, $"รพ. #{id}");

            var categoryKeys = new[] { "transfused", "expiredUnused", "inDateUnused", "other" };
            object CategoryBreakdown(IEnumerable<IssuedCategoryRow> source)
            {
                var rows = source.ToList();
                var total = rows.Sum(row => row.Count);
                int Count(string category) => rows.Where(row => row.Category == category).Sum(row => row.Count);
                return new
                {
                    issued = total,
                    transfused = Count("transfused"),
                    expiredUnused = Count("expiredUnused"),
                    inDateUnused = Count("inDateUnused"),
                    other = Count("other"),
                    transfusedPercent = Percent(Count("transfused"), total)
                };
            }

            return Ok(new
            {
                success = true,
                scope = new { isHub = isHubAdmin, filteredHospitalId = scopedHospitalId },
                filters = new { startDate = start, endDate = endDate?.Date, hospitalId = scopedHospitalId, productCode = productFilter, bloodType = bloodTypeFilter, dateField = "BloodUnitHistory.CreatedAt ของ Receive แรกหลังอนุมัติ", endDateInclusive = true },
                evaluatedAt = DateTime.Now,
                today,
                categories = new[]
                {
                    new { key = "transfused", label = "ให้ผู้ป่วยแล้ว" },
                    new { key = "expiredUnused", label = "เลยวันหมดอายุ ยังไม่มีบันทึกใช้" },
                    new { key = "inDateUnused", label = "ยังอยู่ในอายุ ยังไม่ใช้" },
                    new { key = "other", label = "สถานะอื่น" }
                },
                totals = new
                {
                    issued = totalIssued,
                    byCategory = categoryKeys.Select(key =>
                    {
                        var count = categoryCounts.FirstOrDefault(row => row.category == key)?.count ?? 0;
                        return new { category = key, count, percent = Percent(count, totalIssued) };
                    }).ToList(),
                    otherStatuses = otherStatusCounts,
                    estimatedExpiryCount
                },
                byHospital = hospitalCategoryRows
                    .GroupBy(row => row.HospitalId)
                    .Select(group => new { hospitalId = group.Key, hospitalName = HospitalName(group.Key), breakdown = CategoryBreakdown(group) })
                    .OrderBy(row => row.hospitalName)
                    .ToList(),
                byProductAndBloodType = productCategoryRows
                    .GroupBy(row => new { productCode = string.IsNullOrWhiteSpace(row.ProductCode) ? "ไม่ระบุ" : row.ProductCode!.Trim().ToUpperInvariant(), bloodType = string.IsNullOrWhiteSpace(row.BloodType) ? "ไม่ระบุ" : row.BloodType!.Trim().ToUpperInvariant() })
                    .Select(group => new { group.Key.productCode, group.Key.bloodType, breakdown = CategoryBreakdown(group) })
                    .OrderBy(row => row.productCode).ThenBy(row => row.bloodType)
                    .ToList(),
                items = detailRows.Select(row => new
                {
                    row.bloodUnitId,
                    row.bagNumber,
                    row.productCode,
                    row.productName,
                    row.bloodType,
                    hospitalId = row.hospitalId,
                    hospitalName = HospitalName(row.hospitalId),
                    row.receivedAt,
                    row.expiryDate,
                    daysSinceReceived = Math.Max(0, (today - row.receivedAt.Date).Days),
                    row.category,
                    row.status,
                    row.isEstimatedExpiry
                }).ToList(),
                totalMatched = totalIssued,
                isTruncated = totalIssued > safeLimit,
                limit = safeLimit,
                productOptions = await _context.BloodProducts.AsNoTracking()
                    .OrderBy(product => product.ProductCode)
                    .Select(product => new { productCode = product.ProductCode, productName = product.ProductName })
                    .ToListAsync(cancellationToken),
                limitations = new[]
                {
                    "รายงานนี้ไม่ใช่ร้อยละการทิ้งเลือด ห้ามนำไปเทียบเป้าทิ้งเลือดน้อยกว่า 5% เพราะระบบยังไม่มีบันทึกการทิ้งเลือด",
                    "\"ยังไม่มีบันทึกใช้\" อาจหมายถึงใช้แล้วแต่ไม่ได้สแกนในระบบ",
                    "ถุงที่จ่ายผ่าน Patient Refill อาจไม่มีประวัติ Transfuse ในตารางประวัติถุง",
                    "วันหมดอายุบางถุงเป็นค่าประมาณ (วันอนุมัติ + 35 วัน)",
                    "ตัวหาร = ถุงที่มี ApproveAllocation/ApproveOutstandingAllocation และมี Receive แรกที่เกิดตั้งแต่เวลาอนุมัติแรก ที่ รพ. ซึ่งไม่ใช่ HUB; รพ.ปลายทางใช้ LocationId ของ Receive นั้น ไม่ใช่ BloodUnit.HospitalId; ไม่นับถุงที่ประวัติล่าสุดเป็น CancelExpiredReturn",
                    "\"เลยวันหมดอายุ\" และ \"ยังอยู่ในอายุ\" นับเฉพาะถุงที่ยังไม่มี Transfuse และสถานะปัจจุบันเป็น Available; ถุงที่สถานะอื่น (เช่น ระหว่างสลับคลัง) แสดงใน \"สถานะอื่น\" พร้อมค่า Status จริง",
                    "ถุงที่ถูกสลับคลังไป รพ. อื่นหลังรับ ยังนับอยู่กับ รพ. ที่รับครั้งแรก"
                }
            });
        }

        [HttpGet("relative-donors")]
        public async Task<IActionResult> GetRelativeDonorReport(
            [FromQuery] DateTime? startDate,
            [FromQuery] DateTime? endDate,
            [FromQuery] int? hospitalId,
            CancellationToken cancellationToken)
        {
            if (startDate.HasValue && endDate.HasValue && startDate.Value.Date > endDate.Value.Date)
                return BadRequest(new { success = false, message = "วันเริ่มต้นต้องไม่อยู่หลังวันสิ้นสุด" });

            var isHubAdmin = User.IsInRole("HUB_ADMIN");
            int? scopedHospitalId = hospitalId;
            if (!isHubAdmin)
            {
                var claimValue = User.FindFirst("hospital_id")?.Value;
                if (!int.TryParse(claimValue, out var currentHospitalId) || currentHospitalId <= 0)
                    return StatusCode(StatusCodes.Status403Forbidden, new { success = false, message = "ไม่พบโรงพยาบาลของผู้ใช้งาน" });
                scopedHospitalId = currentHospitalId;
            }
            else if (scopedHospitalId is <= 0)
            {
                scopedHospitalId = null;
            }

            const int RelativeDonorCohortLimit = 50_000;
            // คำขอที่ปิดไปแล้ว (นับรวมใน cohort แต่แยกยอดในการ์ดสรุป)
            var closedStatuses = new[] { "Rejected", "Cancelled", "Expired" };

            // Cohort: คำขอ Patient ทุกสถานะ (รวม Rejected/Cancelled/Expired เพราะญาติอาจบริจาคไปแล้วก่อนคำขอถูกยกเลิก)
            // กรองวันที่สร้างคำขอและขอบเขต รพ. ใน SQL — นิยามเดียวกับ BuildCommunityDonorKpiAsync / BuildOwnHospitalDonorKpiAsync
            var cohort = _context.BloodRequests.AsNoTracking().Where(request => request.RequestType == "Patient");
            if (startDate.HasValue)
            {
                var start = startDate.Value.Date;
                cohort = cohort.Where(request => request.CreatedAt >= start);
            }
            if (endDate.HasValue)
            {
                var endExclusive = endDate.Value.Date.AddDays(1);
                cohort = cohort.Where(request => request.CreatedAt < endExclusive);
            }
            if (scopedHospitalId.HasValue)
                cohort = cohort.Where(request => request.RequestingHospitalId == scopedHospitalId.Value);

            // ขั้นที่ 1 (SQL): ข้อมูลแบน 1 แถวต่อคำขอ (ไม่ดึงชื่อผู้ป่วยหรือการวินิจฉัย)
            var requestRows = await cohort
                .Select(request => new
                {
                    requestId = request.Id,
                    hospitalId = request.RequestingHospitalId,
                    createdAt = request.CreatedAt,
                    closed = request.Status != null && closedStatuses.Contains(request.Status)
                })
                .Take(RelativeDonorCohortLimit + 1)
                .ToListAsync(cancellationToken);
            if (requestRows.Count > RelativeDonorCohortLimit)
                return BadRequest(new { success = false, message = "กรุณาจำกัดช่วงวันที่" });

            // ขั้นที่ 2 (SQL): ข้อมูลแบน 1 แถวต่อญาติ ใน cohort เดียวกัน
            // "บริจาคแล้ว" = มี donation_bag_number (ไม่ว่าง) หรือมี donation_date — คำนวณเป็น true/false ใน SQL
            // ไม่ดึงชื่อญาติ เบอร์โทร ความสัมพันธ์ หรือเลขถุงออกมา
            var donorRows = await (from donor in _context.BloodRequestDonors.AsNoTracking()
                                   join request in cohort on donor.BloodRequestId equals request.Id
                                   select new
                                   {
                                       requestId = donor.BloodRequestId,
                                       donated = (donor.DonationBagNumber != null && donor.DonationBagNumber.Trim() != "") || donor.DonationDate != null,
                                       donationDate = donor.DonationDate
                                   })
                .Take(RelativeDonorCohortLimit + 1)
                .ToListAsync(cancellationToken);
            if (donorRows.Count > RelativeDonorCohortLimit)
                return BadRequest(new { success = false, message = "กรุณาจำกัดช่วงวันที่" });

            // ขั้นที่ 3 (C#): รวมยอดในหน่วยความจำ
            var donorCountsByRequest = donorRows
                .GroupBy(row => row.requestId)
                .ToDictionary(group => group.Key, group => (donated: group.Count(row => row.donated), registeredOnly: group.Count(row => !row.donated)));
            var perRequest = requestRows
                .Select(row =>
                {
                    donorCountsByRequest.TryGetValue(row.requestId, out var counts);
                    return new { row.requestId, row.hospitalId, row.createdAt, row.closed, counts.donated, counts.registeredOnly };
                })
                .ToList();
            var hospitalRows = perRequest
                .GroupBy(row => row.hospitalId)
                .Select(group => new
                {
                    hospitalId = group.Key,
                    patientRequests = group.Count(),
                    requestsWithDonation = group.Count(row => row.donated > 0),
                    donatedRelatives = group.Sum(row => row.donated),
                    registeredOnlyRelatives = group.Sum(row => row.registeredOnly)
                })
                .ToList();

            // แนวโน้มรายเดือน: คำขอ Patient และกลุ่ม "ลงทะเบียน ยังไม่มีข้อมูลการบริจาค" ตามวันที่สร้างคำขอ;
            // ญาติที่บริจาคแล้วตาม donation_date ถ้ามี ถ้าไม่มีใช้วันที่สร้างคำขอ
            var createdAtByRequest = requestRows.ToDictionary(row => row.requestId, row => row.createdAt);
            var requestMonths = requestRows
                .Where(row => row.createdAt.HasValue)
                .GroupBy(row => (row.createdAt!.Value.Year, row.createdAt.Value.Month))
                .ToDictionary(group => group.Key, group => group.Count());
            var donatedMonths = donorRows
                .Where(row => row.donated)
                .Select(row => row.donationDate ?? createdAtByRequest.GetValueOrDefault(row.requestId))
                .Where(date => date.HasValue)
                .GroupBy(date => (date!.Value.Year, date.Value.Month))
                .ToDictionary(group => group.Key, group => group.Count());
            var registeredOnlyMonths = donorRows
                .Where(row => !row.donated)
                .Select(row => createdAtByRequest.GetValueOrDefault(row.requestId))
                .Where(date => date.HasValue)
                .GroupBy(date => (date!.Value.Year, date.Value.Month))
                .ToDictionary(group => group.Key, group => group.Count());
            var monthlyRows = requestMonths.Keys.Union(donatedMonths.Keys).Union(registeredOnlyMonths.Keys)
                .OrderBy(key => key.Year).ThenBy(key => key.Month)
                .Select(key => new
                {
                    year = key.Year,
                    month = key.Month,
                    patientRequests = requestMonths.GetValueOrDefault(key),
                    donatedRelatives = donatedMonths.GetValueOrDefault(key),
                    registeredOnlyRelatives = registeredOnlyMonths.GetValueOrDefault(key)
                })
                .ToList();

            // ค่า status ในระบบของญาติ (แสดงตามจริง ไม่ใช้ในการนับ "บริจาคแล้ว")
            var statusRows = await (from donor in _context.BloodRequestDonors.AsNoTracking()
                                    join request in cohort on donor.BloodRequestId equals request.Id
                                    group donor by donor.Status into statusGroup
                                    select new { status = statusGroup.Key, relatives = statusGroup.Count() })
                .OrderByDescending(row => row.relatives)
                .ToListAsync(cancellationToken);
            var legacyRelativeNameRequests = await cohort
                .CountAsync(request => request.DonorRelativeName != null && request.DonorRelativeName.Trim() != "", cancellationToken);

            var hospitalsQuery = _context.Hospitals.AsNoTracking().AsQueryable();
            if (scopedHospitalId.HasValue)
                hospitalsQuery = hospitalsQuery.Where(hospital => hospital.id == scopedHospitalId.Value);
            var hospitalsInScope = await hospitalsQuery
                .Select(hospital => new { hospital.id, hospital.name, hospital.type })
                .ToListAsync(cancellationToken);
            var rowsByHospital = hospitalRows.ToDictionary(row => row.hospitalId);
            var byHospital = hospitalsInScope
                .Select(hospital =>
                {
                    rowsByHospital.TryGetValue(hospital.id, out var row);
                    var patientRequests = row?.patientRequests ?? 0;
                    var requestsWithDonation = row?.requestsWithDonation ?? 0;
                    return new
                    {
                        hospitalId = hospital.id,
                        hospitalName = hospital.name,
                        hospitalType = hospital.type,
                        patientRequests,
                        requestsWithDonation,
                        donationPercent = Percent(requestsWithDonation, patientRequests),
                        donatedRelatives = row?.donatedRelatives ?? 0,
                        registeredOnlyRelatives = row?.registeredOnlyRelatives ?? 0
                    };
                })
                .OrderByDescending(row => row.donationPercent.HasValue)
                .ThenByDescending(row => row.donationPercent ?? 0)
                .ThenByDescending(row => row.patientRequests)
                .ThenBy(row => row.hospitalName)
                .ToList();

            var totalPatientRequests = perRequest.Count;
            var totalClosedRequests = perRequest.Count(row => row.closed);
            var totalWithDonation = perRequest.Count(row => row.donated > 0);
            var totalDonatedRelatives = perRequest.Sum(row => row.donated);
            var totalRegisteredOnlyRelatives = perRequest.Sum(row => row.registeredOnly);

            return Ok(new
            {
                success = true,
                scope = new { isHub = isHubAdmin, filteredHospitalId = scopedHospitalId },
                filters = new { startDate = startDate?.Date, endDate = endDate?.Date, hospitalId = scopedHospitalId, dateField = "bloodrequests.created_at", endDateInclusive = true, requestType = "Patient", includesAllStatuses = true, closedStatuses },
                evaluatedAt = DateTime.Now,
                summary = new
                {
                    patientRequests = totalPatientRequests,
                    activeOrCompletedRequests = totalPatientRequests - totalClosedRequests,
                    closedRequests = totalClosedRequests,
                    requestsWithDonation = totalWithDonation,
                    donationPercent = Percent(totalWithDonation, totalPatientRequests),
                    donatedRelatives = totalDonatedRelatives,
                    registeredOnlyRelatives = totalRegisteredOnlyRelatives,
                    averageDonatedRelativesPerRequest = totalWithDonation > 0 ? Math.Round(totalDonatedRelatives / (double)totalWithDonation, 2) : (double?)null
                },
                // HUB_ADMIN: ตัวชี้วัดระดับเครือข่าย (ไม่ใช้ตัวกรอง รพ.); ผู้ใช้อื่น: เฉพาะ รพ. ของตัวเอง
                kpi2569 = isHubAdmin
                    ? await BuildCommunityDonorKpiAsync(startDate, endDate, cancellationToken)
                    : await BuildOwnHospitalDonorKpiAsync(scopedHospitalId!.Value, startDate, endDate, cancellationToken),
                byHospital,
                monthlyTrend = monthlyRows,
                byRelativeStatus = statusRows,
                legacyRelativeNameRequests,
                limitations = new[]
                {
                    "นับญาติทุกคำขอ รวมคำขอที่ถูกยกเลิกภายหลัง เพราะญาติบริจาคไปแล้ว",
                    "บริจาคแล้ว อ้างอิงจากเลขถุงหรือวันที่บริจาคที่บันทึกในระบบ ระบบยังไม่ได้ตรวจสอบกับข้อมูลศูนย์รับบริจาค",
                    "ยังวัดผู้บริจาครายเดิม (เป้า 30%) ไม่ได้ เพราะไม่มีตัวระบุผู้บริจาค",
                    "กรองช่วงวันที่ด้วยวันที่สร้างคำขอ (bloodrequests.created_at); แนวโน้มรายเดือนของญาติที่บริจาคแล้วนับตามวันที่บริจาค ถ้าไม่มีใช้วันที่สร้างคำขอ ส่วนคำขอและกลุ่มที่ยังไม่มีข้อมูลการบริจาคนับตามวันที่สร้างคำขอ",
                    "คำขอ Patient นับทุกสถานะ; \"ยกเลิก/ปฏิเสธ/หมดเวลารับ\" = สถานะ Rejected, Cancelled หรือ Expired; 1 แถวใน blood_request_donors = ญาติ 1 คน",
                    "ค่า status ของญาติแสดงตามที่บันทึกในระบบ ไม่ได้ใช้ในการนับ \"บริจาคแล้ว\"",
                    "คอลัมน์ donor_relative_name เดิมใน bloodrequests ไม่ได้นับรวม",
                    "ตัวชี้วัดปี 2569 นับ รพ. ประเภท COMMUNITY และ NODE (ไม่รวม HUB) ที่มีญาติบริจาคแล้วอย่างน้อย 1 คน ตาม รพ. ที่ส่งคำขอ ทั้งเครือข่าย ตามช่วงวันที่ที่เลือก (ไม่ใช้ตัวกรองโรงพยาบาล)"
                }
            });
        }

        private const int RationalUseMinimumSample = 5;
        private const int CommunityDonorTarget = 2;

        // ตัวชี้วัดปี 2569 ระดับเครือข่าย: จำนวน รพ. ประเภท COMMUNITY และ NODE (ไม่รวม HUB) ที่มีญาติ "บริจาคแล้ว" อย่างน้อย 1 คน
        // cohort = คำขอ Patient ทุกสถานะ ตามวันที่สร้างคำขอ (นิยามเดียวกับ GetRelativeDonorReport) นับตาม รพ. ที่ส่งคำขอ
        private async Task<object> BuildCommunityDonorKpiAsync(DateTime? startDate, DateTime? endDate, CancellationToken cancellationToken)
        {
            var networkTypes = new[] { "COMMUNITY", "NODE" };
            var networkHospitals = _context.Hospitals.AsNoTracking().Where(hospital => hospital.type != null && networkTypes.Contains(hospital.type));

            var cohort = _context.BloodRequests.AsNoTracking().Where(request => request.RequestType == "Patient");
            if (startDate.HasValue)
            {
                var start = startDate.Value.Date;
                cohort = cohort.Where(request => request.CreatedAt >= start);
            }
            if (endDate.HasValue)
            {
                var endExclusive = endDate.Value.Date.AddDays(1);
                cohort = cohort.Where(request => request.CreatedAt < endExclusive);
            }

            var countedHospitals = (await (from donor in _context.BloodRequestDonors.AsNoTracking()
                                           join request in cohort on donor.BloodRequestId equals request.Id
                                           join hospital in networkHospitals on request.RequestingHospitalId equals hospital.id
                                           where (donor.DonationBagNumber != null && donor.DonationBagNumber.Trim() != "") || donor.DonationDate != null
                                           select new { hospital.id, hospital.name, hospital.type })
                    .Distinct()
                    .ToListAsync(cancellationToken))
                .OrderBy(hospital => hospital.name)
                .Select(hospital => new { hospitalId = hospital.id, hospitalName = hospital.name, hospitalType = hospital.type })
                .ToList();
            var total = await networkHospitals.CountAsync(cancellationToken);
            return new
            {
                scope = "network",
                networkHospitalsWithDonation = countedHospitals.Count,
                networkHospitalCount = total,
                countedHospitals,
                target = CommunityDonorTarget,
                targetText = "เป้าปี 2569: อย่างน้อย 2 ใน 5 รพ.",
                passed = countedHospitals.Count >= CommunityDonorTarget,
                definition = "นับ รพ. ประเภท COMMUNITY และ NODE (ไม่รวม HUB) ที่มีญาติบริจาคแล้ว (มีเลขถุงหรือวันที่บริจาค) อย่างน้อย 1 คน ในคำขอ Patient ทุกสถานะ ตามช่วงวันที่สร้างคำขอ นับตาม รพ. ที่ส่งคำขอ"
            };
        }

        // มุมมองของ รพ. เดียว (ผู้ใช้ที่ไม่ใช่ HUB_ADMIN): ไม่ส่งตัวเลขของ รพ. อื่น — นิยามเดียวกับ BuildCommunityDonorKpiAsync
        private async Task<object> BuildOwnHospitalDonorKpiAsync(int hospitalId, DateTime? startDate, DateTime? endDate, CancellationToken cancellationToken)
        {
            var hospitalType = await _context.Hospitals.AsNoTracking()
                .Where(hospital => hospital.id == hospitalId)
                .Select(hospital => hospital.type)
                .FirstOrDefaultAsync(cancellationToken);

            var cohort = _context.BloodRequests.AsNoTracking()
                .Where(request => request.RequestType == "Patient" && request.RequestingHospitalId == hospitalId);
            if (startDate.HasValue)
            {
                var start = startDate.Value.Date;
                cohort = cohort.Where(request => request.CreatedAt >= start);
            }
            if (endDate.HasValue)
            {
                var endExclusive = endDate.Value.Date.AddDays(1);
                cohort = cohort.Where(request => request.CreatedAt < endExclusive);
            }

            // 1 แถวต่อญาติที่บริจาคแล้ว (select เฉพาะ id คำขอ ไม่ดึงข้อมูลรายบุคคล)
            var donatedRequestIds = await (from donor in _context.BloodRequestDonors.AsNoTracking()
                                           join request in cohort on donor.BloodRequestId equals request.Id
                                           where (donor.DonationBagNumber != null && donor.DonationBagNumber.Trim() != "") || donor.DonationDate != null
                                           select donor.BloodRequestId)
                .ToListAsync(cancellationToken);
            var donatedRelatives = donatedRequestIds.Count;
            var requestsWithDonation = donatedRequestIds.Distinct().Count();
            var isNetworkHospital = string.Equals(hospitalType, "COMMUNITY", StringComparison.OrdinalIgnoreCase)
                || string.Equals(hospitalType, "NODE", StringComparison.OrdinalIgnoreCase);
            return new
            {
                scope = "hospital",
                hospitalId,
                hospitalType,
                isNetworkHospital,
                hasDonation = donatedRelatives > 0,
                donatedRelatives,
                requestsWithDonation
            };
        }

        private static double? Percent(int part, int total)
        {
            if (total <= 0)
                return null;
            return Math.Round(part * 100.0 / total, 1);
        }

        private async Task<List<StockSummaryRow>> ReadStockSummaryAsync(int? hospitalId, CancellationToken cancellationToken)
        {
            var connection = _context.Database.GetDbConnection();
            var wasClosed = connection.State == ConnectionState.Closed;
            if (wasClosed)
                await connection.OpenAsync(cancellationToken);

            try
            {
                await using var command = connection.CreateCommand();
                command.CommandText = @"
                    SELECT hospital_id,
                           UPPER(TRIM(COALESCE(product_type, ''))),
                           UPPER(TRIM(COALESCE(blood_group, ''))),
                           SUM(GREATEST(COALESCE(quantity, 0), 0))
                    FROM hospital_blood_stocks
                    WHERE (@hospitalId IS NULL OR hospital_id = @hospitalId)
                    GROUP BY hospital_id, UPPER(TRIM(COALESCE(product_type, ''))), UPPER(TRIM(COALESCE(blood_group, '')))";
                var hospitalParameter = command.CreateParameter();
                hospitalParameter.ParameterName = "@hospitalId";
                hospitalParameter.DbType = DbType.Int32;
                hospitalParameter.Value = hospitalId.HasValue ? hospitalId.Value : DBNull.Value;
                command.Parameters.Add(hospitalParameter);

                var rows = new List<StockSummaryRow>();
                await using var reader = await command.ExecuteReaderAsync(cancellationToken);
                while (await reader.ReadAsync(cancellationToken))
                {
                    rows.Add(new StockSummaryRow(
                        reader.GetInt32(0),
                        reader.IsDBNull(1) ? "" : reader.GetString(1),
                        reader.IsDBNull(2) ? "" : reader.GetString(2),
                        reader.IsDBNull(3) ? 0 : Convert.ToInt32(reader.GetValue(3))));
                }
                return rows;
            }
            finally
            {
                if (wasClosed)
                    await connection.CloseAsync();
            }
        }

        private static Dictionary<string, int> BuildQuantityMap(
            IEnumerable<StockSummaryRow> rows,
            Func<StockSummaryRow, string> keySelector,
            IEnumerable<string> defaultKeys)
        {
            var quantities = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            foreach (var row in rows)
            {
                var key = keySelector(row).Trim();
                if (key.Length == 0)
                    continue;
                quantities[key] = quantities.GetValueOrDefault(key) + row.Quantity;
            }

            foreach (var key in defaultKeys)
                quantities.TryAdd(key, 0);
            return quantities;
        }

        // ============================================================
        // รายงานแหล่งที่มาของโลหิตระดับจังหวัด (read-only)
        // - รับเข้ารายถุง: BloodUnitHistory "Receive" ที่มาจากการสแกนรับเข้าคลัง (ไม่รวมการรับถุงที่ HUB จ่ายผ่านใบเบิก)
        // - รับเข้าแบบนับจำนวน: hospital_stock_movements (QUICK_ADD) + การปรับยอด (ADJUST) แยกแสดง
        // - ยอดคงคลังปัจจุบัน: hospital_blood_stocks แยกตาม source
        // ============================================================
        private const string BagIntakeRemarkPrefix = "สแกนรับถุงโลหิตเข้าคลังเรียบร้อย";
        // ประวัติที่หมายเหตุมี HN / ชื่อผู้ป่วย (ห้ามแสดงในรายงาน)
        private static readonly string[] TransfuseRemarkActionTypes = { "Transfuse", "TransfuseCorrection", "TransfuseUndo", "TransfuseUndone" };

        private static readonly Dictionary<string, string> SourceTypeLabels = new(StringComparer.OrdinalIgnoreCase)
        {
            ["HUB"] = "โรงพยาบาลศูนย์ (Hub)",
            ["RED_CROSS"] = "สภากาชาดไทย",
            ["UNIVERSITY"] = "โรงพยาบาลมหาวิทยาลัย",
            ["PRIVATE"] = "โรงพยาบาลเอกชน",
            ["GOVERNMENT"] = "โรงพยาบาลรัฐอื่น",
            ["OTHER_PROVINCE"] = "แหล่งต่างจังหวัด",
            ["OTHER"] = "อื่นๆ"
        };

        private static bool IsMissingTableError(Exception ex)
        {
            for (var e = ex; e != null; e = e.InnerException)
            {
                if (e is MySqlConnector.MySqlException mysql &&
                    mysql.ErrorCode == MySqlConnector.MySqlErrorCode.NoSuchTable)
                    return true;
            }
            return false;
        }

        private static string NormalizeCode(string? value, string fallback = "ไม่ระบุ") =>
            string.IsNullOrWhiteSpace(value) ? fallback : value.Trim().ToUpperInvariant();

        [HttpGet("blood-sources")]
        public async Task<IActionResult> GetBloodSourcesReport(
            [FromQuery] DateTime? startDate,
            [FromQuery] DateTime? endDate,
            [FromQuery] int? hospitalId,
            [FromQuery] string? productCode,
            [FromQuery] string? bloodType,
            [FromQuery] int? limit,
            CancellationToken cancellationToken)
        {
            if (startDate.HasValue && endDate.HasValue && startDate.Value.Date > endDate.Value.Date)
                return BadRequest(new { success = false, message = "วันเริ่มต้นต้องไม่อยู่หลังวันสิ้นสุด" });

            var isHubAdmin = User.IsInRole("HUB_ADMIN");
            int? scopedHospitalId = hospitalId;
            if (!isHubAdmin)
            {
                var claimValue = User.FindFirst("hospital_id")?.Value;
                if (!int.TryParse(claimValue, out var currentHospitalId) || currentHospitalId <= 0)
                    return StatusCode(StatusCodes.Status403Forbidden, new { success = false, message = "ไม่พบโรงพยาบาลของผู้ใช้งาน" });
                scopedHospitalId = currentHospitalId;
            }
            else if (scopedHospitalId is <= 0)
            {
                scopedHospitalId = null;
            }

            var productFilter = string.IsNullOrWhiteSpace(productCode) ? null : productCode.Trim().ToUpperInvariant();
            var bloodTypeFilter = string.IsNullOrWhiteSpace(bloodType) ? null : bloodType.Trim().ToUpperInvariant();
            var safeLimit = Math.Clamp(limit ?? MaxRequestDetails, 1, MaxRequestDetails);
            var start = startDate?.Date;
            var endExclusive = endDate?.Date.AddDays(1);

            // ---------- 1) รับเข้ารายถุง (สแกนรับเข้าคลัง) ----------
            var bagIntake =
                from history in _context.BloodUnitHistories.AsNoTracking()
                join unit in _context.BloodUnits.AsNoTracking() on history.BloodUnitId equals unit.Id
                where history.ActionType == "Receive"
                      && history.Remarks != null
                      && history.Remarks.StartsWith(BagIntakeRemarkPrefix)
                      // ไม่นับถุงที่มาถึงจากการจ่ายของ รพ.ศูนย์ (มีประวัติ Shipping ก่อนรับ) ซึ่งบางครั้งถูกสแกนรับผ่านหน้า Inventory
                      && !_context.BloodUnitHistories.Any(shipping => shipping.BloodUnitId == history.BloodUnitId
                            && shipping.ActionType == "Shipping"
                            && shipping.CreatedAt <= history.CreatedAt)
                      // ไม่นับถุงที่รับจากการแลกเปลี่ยนระหว่างโรงพยาบาล (เป็นการโอน ไม่ใช่รับเข้าใหม่จากแหล่งที่มา)
                      && !_context.BloodUnitHistories.Any(exchange => exchange.BloodUnitId == history.BloodUnitId
                            && exchange.ActionType == "ExchangeMatched"
                            && exchange.Id < history.Id)
                select new
                {
                    history.Id,
                    history.CreatedAt,
                    HospitalId = history.LocationId,
                    unit.Source,
                    unit.ProductCode,
                    unit.BloodType,
                    unit.BagNumber
                };
            if (scopedHospitalId.HasValue)
                bagIntake = bagIntake.Where(row => row.HospitalId == scopedHospitalId.Value);
            if (start.HasValue)
                bagIntake = bagIntake.Where(row => row.CreatedAt >= start.Value);
            if (endExclusive.HasValue)
                bagIntake = bagIntake.Where(row => row.CreatedAt < endExclusive.Value);
            if (productFilter != null)
                bagIntake = bagIntake.Where(row => row.ProductCode != null && row.ProductCode.Trim() == productFilter);
            if (bloodTypeFilter != null)
                bagIntake = bagIntake.Where(row => row.BloodType.Trim() == bloodTypeFilter);

            var bagGroups = await bagIntake
                .GroupBy(row => new { row.HospitalId, row.Source, row.ProductCode, row.BloodType })
                .Select(group => new { group.Key.HospitalId, group.Key.Source, group.Key.ProductCode, group.Key.BloodType, Count = group.Count() })
                .ToListAsync(cancellationToken);
            var bagTotal = bagGroups.Sum(row => row.Count);
            var bagDetails = await bagIntake
                .OrderByDescending(row => row.CreatedAt).ThenByDescending(row => row.Id)
                .Take(safeLimit)
                .ToListAsync(cancellationToken);

            // ---------- 2) รับเข้า/ปรับยอดแบบนับจำนวน (ต้องติดตั้ง hospital_stock_movements) ----------
            var movementsAvailable = true;
            var movementGroups = new List<(int HospitalId, string Source, string ProductType, string BloodGroup, string Action, int Up, int Down)>();
            var movementDetails = new List<HospitalStockMovement>();
            var movementTotal = 0;
            try
            {
                var movements = _context.HospitalStockMovements.AsNoTracking().AsQueryable();
                if (scopedHospitalId.HasValue)
                    movements = movements.Where(row => row.HospitalId == scopedHospitalId.Value);
                if (start.HasValue)
                    movements = movements.Where(row => row.CreatedAt >= start.Value);
                if (endExclusive.HasValue)
                    movements = movements.Where(row => row.CreatedAt < endExclusive.Value);
                if (productFilter != null)
                    movements = movements.Where(row => row.ProductType == productFilter);
                if (bloodTypeFilter != null)
                    movements = movements.Where(row => row.BloodGroup == bloodTypeFilter);

                var grouped = await movements
                    .GroupBy(row => new { row.HospitalId, row.Source, row.ProductType, row.BloodGroup, row.Action })
                    .Select(group => new
                    {
                        group.Key.HospitalId,
                        group.Key.Source,
                        group.Key.ProductType,
                        group.Key.BloodGroup,
                        group.Key.Action,
                        Up = group.Sum(row => row.Delta > 0 ? row.Delta : 0),
                        Down = group.Sum(row => row.Delta < 0 ? -row.Delta : 0),
                        Count = group.Count()
                    })
                    .ToListAsync(cancellationToken);
                movementGroups = grouped
                    .Select(row => (row.HospitalId, row.Source, row.ProductType, row.BloodGroup, row.Action, row.Up, row.Down))
                    .ToList();
                movementTotal = grouped.Sum(row => row.Count);
                movementDetails = await movements
                    .OrderByDescending(row => row.CreatedAt).ThenByDescending(row => row.Id)
                    .Take(safeLimit)
                    .ToListAsync(cancellationToken);
            }
            catch (Exception ex) when (IsMissingTableError(ex))
            {
                movementsAvailable = false;
            }

            // ---------- 3) ยอดคงคลังปัจจุบันแยกตาม source ----------
            var stockRows = new List<(int HospitalId, string Source, string ProductType, string BloodGroup, int Quantity)>();
            var connection = _context.Database.GetDbConnection();
            var wasClosed = connection.State == ConnectionState.Closed;
            if (wasClosed)
                await connection.OpenAsync(cancellationToken);
            try
            {
                await using var command = connection.CreateCommand();
                command.CommandText = @"
                    SELECT hospital_id,
                           UPPER(TRIM(COALESCE(source, 'CENTER'))),
                           UPPER(TRIM(COALESCE(product_type, ''))),
                           UPPER(TRIM(COALESCE(blood_group, ''))),
                           SUM(GREATEST(COALESCE(quantity, 0), 0))
                    FROM hospital_blood_stocks
                    WHERE (@hospitalId IS NULL OR hospital_id = @hospitalId)
                      AND (@productCode IS NULL OR product_type = @productCode)
                      AND (@bloodType IS NULL OR blood_group = @bloodType)
                    GROUP BY hospital_id, UPPER(TRIM(COALESCE(source, 'CENTER'))),
                             UPPER(TRIM(COALESCE(product_type, ''))), UPPER(TRIM(COALESCE(blood_group, '')))";
                void AddParameter(string name, DbType type, object? value)
                {
                    var parameter = command.CreateParameter();
                    parameter.ParameterName = name;
                    parameter.DbType = type;
                    parameter.Value = value ?? DBNull.Value;
                    command.Parameters.Add(parameter);
                }
                AddParameter("@hospitalId", DbType.Int32, scopedHospitalId);
                AddParameter("@productCode", DbType.String, productFilter);
                AddParameter("@bloodType", DbType.String, bloodTypeFilter);

                await using var reader = await command.ExecuteReaderAsync(cancellationToken);
                while (await reader.ReadAsync(cancellationToken))
                {
                    stockRows.Add((
                        reader.GetInt32(0),
                        reader.IsDBNull(1) ? "CENTER" : reader.GetString(1),
                        reader.IsDBNull(2) ? "" : reader.GetString(2),
                        reader.IsDBNull(3) ? "" : reader.GetString(3),
                        reader.IsDBNull(4) ? 0 : Convert.ToInt32(reader.GetValue(4))));
                }
            }
            finally
            {
                if (wasClosed)
                    await connection.CloseAsync();
            }

            // ---------- 4) ทะเบียนแหล่งที่มา (ถ้าติดตั้งแล้ว) + ชื่อโรงพยาบาล ----------
            var catalogAvailable = true;
            var catalog = new Dictionary<string, BloodSource>(StringComparer.OrdinalIgnoreCase);
            try
            {
                var catalogRows = await _context.BloodSources.AsNoTracking().ToListAsync(cancellationToken);
                foreach (var row in catalogRows)
                    catalog[NormalizeCode(row.Code)] = row;
            }
            catch (Exception ex) when (IsMissingTableError(ex))
            {
                catalogAvailable = false;
            }

            var hospitals = await _context.Hospitals.AsNoTracking()
                .Select(hospital => new { hospital.id, hospital.name, hospital.type })
                .ToDictionaryAsync(hospital => hospital.id, cancellationToken);
            string HospitalName(int id) => hospitals.TryGetValue(id, out var h) ? h.name : $"รพ. #{id}";
            string HospitalType(int id) => hospitals.TryGetValue(id, out var h) ? h.type : "";

            string SourceName(string code) =>
                catalog.TryGetValue(code, out var s) && !string.IsNullOrWhiteSpace(s.NameTh) ? s.NameTh
                : code == "CENTER" ? "โรงพยาบาลศูนย์"
                : code == "RED_CROSS" ? "สภากาชาดไทย"
                : code;
            string SourceType(string code) =>
                catalog.TryGetValue(code, out var s) && !string.IsNullOrWhiteSpace(s.SourceType) ? s.SourceType.ToUpperInvariant()
                : code == "CENTER" ? "HUB"
                : code == "RED_CROSS" ? "RED_CROSS"
                : "OTHER";

            // ---------- 5) รวมผลในหน่วยความจำ (ข้อมูลถูกกรองและ group ใน SQL แล้ว) ----------
            var facts = new List<(int HospitalId, string Source, string Product, string BloodGroup, int Bag, int QuickAdd, int AdjustUp, int AdjustDown, int Stock)>();
            facts.AddRange(bagGroups.Select(row => (row.HospitalId, NormalizeCode(row.Source, "CENTER"), NormalizeCode(row.ProductCode), NormalizeCode(row.BloodType), row.Count, 0, 0, 0, 0)));
            facts.AddRange(movementGroups.Select(row =>
            {
                var isQuickAdd = string.Equals(row.Action, "QUICK_ADD", StringComparison.OrdinalIgnoreCase);
                return (row.HospitalId, NormalizeCode(row.Source, "CENTER"), NormalizeCode(row.ProductType), NormalizeCode(row.BloodGroup),
                    0, isQuickAdd ? row.Up : 0, isQuickAdd ? 0 : row.Up, row.Down, 0);
            }));
            facts.AddRange(stockRows.Select(row => (row.HospitalId, NormalizeCode(row.Source, "CENTER"), NormalizeCode(row.ProductType), NormalizeCode(row.BloodGroup), 0, 0, 0, 0, row.Quantity)));

            var totalIntake = facts.Sum(f => f.Bag + f.QuickAdd);

            object Measures(IEnumerable<(int HospitalId, string Source, string Product, string BloodGroup, int Bag, int QuickAdd, int AdjustUp, int AdjustDown, int Stock)> rows, int denominator)
            {
                var list = rows.ToList();
                var intake = list.Sum(f => f.Bag + f.QuickAdd);
                return new
                {
                    scannedBags = list.Sum(f => f.Bag),
                    quickAddUnits = list.Sum(f => f.QuickAdd),
                    adjustUp = list.Sum(f => f.AdjustUp),
                    adjustDown = list.Sum(f => f.AdjustDown),
                    totalIntake = intake,
                    intakePercent = Percent(intake, denominator),
                    currentStock = list.Sum(f => f.Stock)
                };
            }

            var bySource = facts
                .GroupBy(f => f.Source)
                .Select(group => new
                {
                    code = group.Key,
                    nameTh = SourceName(group.Key),
                    sourceType = SourceType(group.Key),
                    inCatalog = catalog.ContainsKey(group.Key),
                    hospitalsWithIntake = group.Where(f => f.Bag + f.QuickAdd > 0).Select(f => f.HospitalId).Distinct().Count(),
                    hospitalsWithStock = group.Where(f => f.Stock > 0).Select(f => f.HospitalId).Distinct().Count(),
                    intake = group.Sum(f => f.Bag + f.QuickAdd),
                    measures = Measures(group, totalIntake)
                })
                .OrderByDescending(row => row.intake).ThenBy(row => row.code)
                .ToList();

            var bySourceType = facts
                .GroupBy(f => SourceType(f.Source))
                .Select(group => new
                {
                    sourceType = group.Key,
                    label = SourceTypeLabels.GetValueOrDefault(group.Key, group.Key),
                    sourceCount = group.Select(f => f.Source).Distinct().Count(),
                    sources = group.Select(f => f.Source).Distinct().OrderBy(code => code).ToList(),
                    measures = Measures(group, totalIntake)
                })
                .OrderBy(row => row.sourceType == "HUB" ? 0 : row.sourceType == "RED_CROSS" ? 1 : 2).ThenBy(row => row.sourceType)
                .ToList();

            var byHospital = facts
                .GroupBy(f => f.HospitalId)
                .Select(group =>
                {
                    var hospitalIntake = group.Sum(f => f.Bag + f.QuickAdd);
                    return new
                    {
                        hospitalId = group.Key,
                        hospitalName = HospitalName(group.Key),
                        hospitalType = HospitalType(group.Key),
                        measures = Measures(group, totalIntake),
                        sources = group.GroupBy(f => f.Source)
                            .Select(sourceGroup => new
                            {
                                code = sourceGroup.Key,
                                nameTh = SourceName(sourceGroup.Key),
                                sourceType = SourceType(sourceGroup.Key),
                                measures = Measures(sourceGroup, hospitalIntake)
                            })
                            .OrderBy(row => row.code)
                            .ToList()
                    };
                })
                .OrderBy(row => row.hospitalType == "HUB" ? 0 : row.hospitalType == "NODE" ? 1 : 2).ThenBy(row => row.hospitalName)
                .ToList();

            var byProductAndBloodType = facts
                .GroupBy(f => new { f.Product, f.BloodGroup, f.Source })
                .Select(group => new
                {
                    productCode = group.Key.Product,
                    bloodType = group.Key.BloodGroup,
                    source = group.Key.Source,
                    sourceName = SourceName(group.Key.Source),
                    measures = Measures(group, totalIntake)
                })
                .OrderBy(row => row.productCode).ThenBy(row => row.bloodType).ThenBy(row => row.source)
                .ToList();

            var items = bagDetails
                .Select(row => new
                {
                    eventType = "BAG_SCAN",
                    eventLabel = "สแกนรับเข้ารายถุง",
                    occurredAt = row.CreatedAt,
                    hospitalId = row.HospitalId,
                    hospitalName = HospitalName(row.HospitalId),
                    source = NormalizeCode(row.Source, "CENTER"),
                    sourceName = SourceName(NormalizeCode(row.Source, "CENTER")),
                    productCode = NormalizeCode(row.ProductCode),
                    bloodType = NormalizeCode(row.BloodType),
                    bagNumber = (string?)row.BagNumber,
                    quantity = 1,
                    qtyBefore = (int?)null,
                    qtyAfter = (int?)null
                })
                .Concat(movementDetails.Select(row => new
                {
                    eventType = NormalizeCode(row.Action),
                    eventLabel = string.Equals(row.Action, "QUICK_ADD", StringComparison.OrdinalIgnoreCase)
                        ? "เพิ่มยอดด่วน (ไม่มีเลขถุง)"
                        : row.Delta >= 0 ? "ปรับยอดเพิ่ม" : "ปรับยอดลด",
                    occurredAt = row.CreatedAt,
                    hospitalId = row.HospitalId,
                    hospitalName = HospitalName(row.HospitalId),
                    source = NormalizeCode(row.Source, "CENTER"),
                    sourceName = SourceName(NormalizeCode(row.Source, "CENTER")),
                    productCode = NormalizeCode(row.ProductType),
                    bloodType = NormalizeCode(row.BloodGroup),
                    bagNumber = (string?)null,
                    quantity = row.Delta,
                    qtyBefore = (int?)row.QtyBefore,
                    qtyAfter = (int?)row.QtyAfter
                }))
                .OrderByDescending(row => row.occurredAt)
                .Take(safeLimit)
                .ToList();
            var totalMatched = bagTotal + movementTotal;

            var limitations = new List<string>
            {
                "\"รับเข้ารายถุง\" นับจากประวัติการสแกนรับถุงเข้าคลัง (Receive ที่บันทึกว่า \"สแกนรับถุงโลหิตเข้าคลังเรียบร้อย\") ไม่รวมการรับถุงที่ รพ.ศูนย์ จ่ายผ่านใบเบิก (ถุงที่มีประวัติ Shipping ก่อนรับ) เพื่อไม่ให้นับการกระจายภายในเครือข่ายซ้ำ",
                "แหล่งที่มาของถุงใช้ค่า source ปัจจุบันของถุง ถ้าถุงเดียวกันถูกสแกนรับเข้าซ้ำ ระบบเดิมจะเขียนทับ source ด้วยค่าล่าสุด",
                "\"เพิ่มยอดด่วน\" และ \"ปรับยอด\" มีประวัติเฉพาะตั้งแต่ติดตั้งตาราง hospital_stock_movements เป็นต้นไป ข้อมูลก่อนหน้านั้นไม่มีประวัติ",
                "\"ปรับยอดเพิ่ม/ลด\" จากหน้า Dashboard อาจเป็นการแก้ตัวเลขให้ตรงคลังจริง ไม่ใช่การรับเข้าเสมอ จึงแยกแสดงและไม่รวมใน \"รับเข้ารวม\"",
                "ยอดคงคลังปัจจุบันเป็นข้อมูล ณ เวลาที่เปิดรายงาน ไม่ขึ้นกับช่วงวันที่ที่เลือก",
                "การตัดจ่ายและการจ่ายผ่านใบเบิกไม่ได้แสดงในรายงานนี้ ให้ดูรายงานการขอเลือดและรายงานการเคลื่อนไหวเลือดประกอบ"
            };
            if (!movementsAvailable)
                limitations.Insert(0, "ยังไม่ได้ติดตั้งตาราง hospital_stock_movements รายงานนี้จึงยังไม่มีข้อมูลการรับเข้าแบบนับจำนวน (ไม่มีเลขถุง)");
            if (!catalogAvailable)
                limitations.Insert(0, "ยังไม่ได้ติดตั้งทะเบียนแหล่งที่มา (blood_sources) ชื่อแหล่งจะแสดงเป็นรหัส และจัดประเภทได้เฉพาะ CENTER / RED_CROSS");

            return Ok(new
            {
                success = true,
                scope = new { isHub = isHubAdmin, filteredHospitalId = scopedHospitalId },
                filters = new { startDate = start, endDate = endDate?.Date, hospitalId = scopedHospitalId, productCode = productFilter, bloodType = bloodTypeFilter, endDateInclusive = true },
                evaluatedAt = DateTime.Now,
                movementsAvailable,
                catalogAvailable,
                totals = new
                {
                    totalIntake,
                    scannedBags = facts.Sum(f => f.Bag),
                    quickAddUnits = facts.Sum(f => f.QuickAdd),
                    adjustUp = facts.Sum(f => f.AdjustUp),
                    adjustDown = facts.Sum(f => f.AdjustDown),
                    currentStock = facts.Sum(f => f.Stock),
                    sourcesWithIntake = bySource.Count(row => row.intake > 0),
                    sourcesWithStock = bySource.Count(row => row.hospitalsWithStock > 0),
                    hospitalsCount = byHospital.Count
                },
                bySourceType,
                bySource,
                byHospital,
                byProductAndBloodType,
                items,
                totalMatched,
                isTruncated = totalMatched > items.Count,
                limit = safeLimit,
                productOptions = await _context.BloodProducts.AsNoTracking()
                    .OrderBy(product => product.ProductCode)
                    .Select(product => new { productCode = product.ProductCode, productName = product.ProductName })
                    .ToListAsync(cancellationToken),
                limitations
            });
        }

        // ============================================================
        // รายงาน Re-order ต่อเวลารับเลือด (read-only)
        // แหล่งข้อมูล: blood_request_logs (action = "Reorder") ที่บันทึกจาก PUT api/BloodBank/requests/reorder/{id}
        // reason เป็น JSON (schemaVersion 1) — ดู BuildReorderLogReason ใน BloodBankController
        // ============================================================
        private const string ReorderAction = "Reorder";
        private const string ReorderDateFormat = "yyyy-MM-dd HH:mm:ss";
        private const int ReorderMaxPerRequest = 3;

        // ============================================================
        // รายงานประวัติการแก้ไข (อ่านอย่างเดียว)
        // รวมจาก 3 แหล่ง: blood_request_logs (ใบคำขอ), bloodunithistories (ถุง), hospital_stock_movements (ปรับยอด)
        // - กรองวันที่/โรงพยาบาล/ประเภทใน SQL, จำกัด 2000 แถว, ส่ง isTruncated
        // - ไม่แสดงค่าของชื่อผู้ป่วย / HN / การวินิจฉัย / ประวัติแพ้ / ข้อมูลญาติ (แสดงแค่ว่ามีการแก้ไข)
        // ============================================================
        private static readonly Dictionary<string, (string Category, string ActionLabel)> EditHistoryActions = new()
        {
            ["Edit"] = ("request", "แก้ไขใบคำขอ"),
            ["BagReplace"] = ("bag", "เปลี่ยนถุงในใบคำขอ"),
            ["BagRemove"] = ("bag", "เอาถุงออกจากใบคำขอ"),
            ["ShippingUndo"] = ("shipping", "ยกเลิกการส่งขนส่ง"),
            ["Reorder"] = ("reorder", "Re-order ต่อเวลารับเลือด"),
            ["IntakeCorrection"] = ("intake", "แก้ไขข้อมูลรับเข้าคลัง"),
            ["TransfuseCorrection"] = ("transfusion", "แก้ไขบันทึกการใช้เลือด"),
            ["TransfuseUndo"] = ("transfusion", "ยกเลิกการบันทึกใช้เลือด"),
            ["ExchangePostEdit"] = ("exchange", "แก้ไขประกาศแลกเปลี่ยน"),
            ["ExchangePostCancelled"] = ("exchange", "ยกเลิกประกาศแลกเปลี่ยน"),
            ["ADJUST"] = ("stock", "ปรับยอดคลัง"),
        };
        private static readonly (string Key, string Label)[] EditHistoryCategories =
        {
            ("request", "ใบคำขอ"), ("bag", "ถุงในใบคำขอ"), ("shipping", "การส่งขนส่ง"), ("reorder", "Re-order"),
            ("intake", "รับเข้าคลัง"), ("transfusion", "บันทึกการใช้เลือด"), ("exchange", "แลกเปลี่ยนเลือด"), ("stock", "ปรับยอดคลัง"),
        };
        private static readonly string[] EditHistoryRequestActions = { "Edit", "BagReplace", "BagRemove", "ShippingUndo", "Reorder" };
        private static readonly string[] EditHistoryUnitActions = { "IntakeCorrection", "TransfuseCorrection", "TransfuseUndo", "ExchangePostEdit", "ExchangePostCancelled" };
        private static readonly HashSet<string> EditHistoryMaskedFields = new(StringComparer.OrdinalIgnoreCase)
            { "patientName", "diagnosis", "patientId", "hn", "allergyHistory", "donors" };

        private sealed record EditHistoryChange(string Label, string? OldValue, string? NewValue, bool Masked);

        private static string? EditJsonText(System.Text.Json.JsonElement element) => element.ValueKind switch
        {
            System.Text.Json.JsonValueKind.String => element.GetString(),
            System.Text.Json.JsonValueKind.Number => element.GetRawText(),
            System.Text.Json.JsonValueKind.True => "ใช่",
            System.Text.Json.JsonValueKind.False => "ไม่ใช่",
            System.Text.Json.JsonValueKind.Null or System.Text.Json.JsonValueKind.Undefined => null,
            _ => element.GetRawText()
        };

        private static string? EditJsonProp(System.Text.Json.JsonElement root, string name) =>
            root.ValueKind == System.Text.Json.JsonValueKind.Object && root.TryGetProperty(name, out var value) ? EditJsonText(value) : null;

        // อ่านรายละเอียดจาก log (JSON) เป็นรายการช่องที่เปลี่ยน + เหตุผล + เลขอ้างอิง โดยปกปิดข้อมูลผู้ป่วย
        private static (List<EditHistoryChange> Changes, string? Reason, string? Reference) ParseEditHistoryDetail(string action, string? raw, string? bagNumber)
        {
            var changes = new List<EditHistoryChange>();
            string? reason = null;
            string? reference = string.IsNullOrWhiteSpace(bagNumber) ? null : $"ถุง {bagNumber}";
            if (action == "ExchangePostCancelled")
            {
                // หมายเหตุแบบข้อความ: "ยกเลิกประกาศ #id: เหตุผล"
                var m = System.Text.RegularExpressions.Regex.Match(raw ?? string.Empty, @"#(\d+)\s*:\s*(.*)$");
                if (m.Success) { reason = m.Groups[2].Value.Trim(); reference = $"ประกาศ #{m.Groups[1].Value} · {reference}"; }
                return (changes, reason, reference);
            }
            if (string.IsNullOrWhiteSpace(raw) || !raw.TrimStart().StartsWith("{"))
                return (changes, null, reference);
            try
            {
                using var doc = System.Text.Json.JsonDocument.Parse(raw);
                var root = doc.RootElement;
                reason = EditJsonProp(root, "reason");
                switch (action)
                {
                    case "BagReplace":
                        changes.Add(new EditHistoryChange("หมายเลขถุง", EditJsonProp(root, "oldBagNumber"), EditJsonProp(root, "newBagNumber"), false));
                        break;
                    case "BagRemove":
                        changes.Add(new EditHistoryChange("ถุงที่เอาออก", null, EditJsonProp(root, "bagNumber"), false));
                        changes.Add(new EditHistoryChange("จำนวนอนุมัติ", EditJsonProp(root, "approvedBefore"), EditJsonProp(root, "approvedAfter"), false));
                        break;
                    case "ShippingUndo":
                        if (root.TryGetProperty("bagNumbers", out var bags) && bags.ValueKind == System.Text.Json.JsonValueKind.Array)
                            changes.Add(new EditHistoryChange("ถุงที่ยกเลิกการส่ง", null,
                                string.Join(", ", bags.EnumerateArray().Select(EditJsonText).Where(x => !string.IsNullOrWhiteSpace(x))), false));
                        break;
                    case "Reorder":
                        changes.Add(new EditHistoryChange("กำหนดรับเลือด", EditJsonProp(root, "previousDeadline"), EditJsonProp(root, "newDeadline"), false));
                        var no = EditJsonProp(root, "reorderNo");
                        var hours = EditJsonProp(root, "extendHours");
                        reason = $"ครั้งที่ {no ?? "-"} ต่อเวลา {hours ?? "-"} ชม.";
                        break;
                    case "TransfuseUndo":
                        // ไม่อ่าน originalRemarks (มี HN / ชื่อผู้ป่วย)
                        changes.Add(new EditHistoryChange("สถานะถุง", "ใช้แล้ว", "กลับเข้าคลัง (คืนยอด 1 ถุง)", false));
                        break;
                    default:
                        if (action == "ExchangePostEdit")
                        {
                            var postId = EditJsonProp(root, "postId");
                            if (postId != null) reference = $"ประกาศ #{postId} · {reference}";
                        }
                        if (root.TryGetProperty("changes", out var list) && list.ValueKind == System.Text.Json.JsonValueKind.Array)
                        {
                            foreach (var item in list.EnumerateArray())
                            {
                                var field = EditJsonProp(item, "field") ?? string.Empty;
                                var label = EditJsonProp(item, "label") ?? field;
                                if (string.Equals(field, "donors", StringComparison.OrdinalIgnoreCase))
                                {
                                    int Count(string name) => item.TryGetProperty(name, out var arr) && arr.ValueKind == System.Text.Json.JsonValueKind.Array ? arr.GetArrayLength() : 0;
                                    changes.Add(new EditHistoryChange(label, null, $"เพิ่ม {Count("added")} / แก้ไข {Count("updated")} / ลบ {Count("removed")} รายการ", true));
                                }
                                else if (EditHistoryMaskedFields.Contains(field))
                                    changes.Add(new EditHistoryChange(label, null, null, true));
                                else
                                    changes.Add(new EditHistoryChange(label, EditJsonProp(item, "oldValue"), EditJsonProp(item, "newValue"), false));
                            }
                        }
                        break;
                }
            }
            catch (System.Text.Json.JsonException)
            {
                // log รูปแบบอื่น: ไม่แสดงรายละเอียด (กันข้อมูลผู้ป่วยหลุด)
            }
            return (changes, reason, reference);
        }

        [HttpGet("edit-history")]
        public async Task<IActionResult> GetEditHistoryReport(
            [FromQuery] DateTime? startDate,
            [FromQuery] DateTime? endDate,
            [FromQuery] int? hospitalId,
            [FromQuery] string? category,
            [FromQuery] int? limit,
            CancellationToken cancellationToken)
        {
            if (startDate.HasValue && endDate.HasValue && startDate.Value.Date > endDate.Value.Date)
                return BadRequest(new { success = false, message = "วันเริ่มต้นต้องไม่อยู่หลังวันสิ้นสุด" });

            var isHubAdmin = User.IsInRole("HUB_ADMIN");
            int? scopedHospitalId = hospitalId;
            if (!isHubAdmin)
            {
                var claimValue = User.FindFirst("hospital_id")?.Value;
                if (!int.TryParse(claimValue, out var currentHospitalId) || currentHospitalId <= 0)
                    return StatusCode(StatusCodes.Status403Forbidden, new { success = false, message = "ไม่พบโรงพยาบาลของผู้ใช้งาน" });
                scopedHospitalId = currentHospitalId;
            }
            else if (scopedHospitalId is <= 0)
            {
                scopedHospitalId = null;
            }

            var categoryFilter = string.IsNullOrWhiteSpace(category) ? null : category.Trim().ToLowerInvariant();
            if (categoryFilter != null && EditHistoryCategories.All(c => c.Key != categoryFilter))
                return BadRequest(new { success = false, message = "ประเภทการแก้ไขไม่ถูกต้อง" });
            bool InCategory(string action) => categoryFilter == null || EditHistoryActions[action].Category == categoryFilter;
            var requestActions = EditHistoryRequestActions.Where(InCategory).ToArray();
            var unitActions = EditHistoryUnitActions.Where(InCategory).ToArray();
            var includeStock = InCategory("ADJUST");

            var safeLimit = Math.Clamp(limit ?? MaxRequestDetails, 1, MaxRequestDetails);
            var start = startDate?.Date;
            var endExclusive = endDate?.Date.AddDays(1);

            // ---------- ใบคำขอ (blood_request_logs) — ขอบเขตตามโรงพยาบาลเจ้าของใบ ----------
            var requestQuery =
                from log in _context.BloodRequestLogs.AsNoTracking()
                join request in _context.BloodRequests.AsNoTracking() on log.RequestId equals request.Id
                where requestActions.Contains(log.Action)
                select new { log.Id, log.Action, log.UserId, log.Reason, log.CreatedAt, log.RequestId, HospitalId = request.RequestingHospitalId };
            if (scopedHospitalId.HasValue) requestQuery = requestQuery.Where(row => row.HospitalId == scopedHospitalId.Value);
            if (start.HasValue) requestQuery = requestQuery.Where(row => row.CreatedAt >= start.Value);
            if (endExclusive.HasValue) requestQuery = requestQuery.Where(row => row.CreatedAt < endExclusive.Value);

            // ---------- ถุง (bloodunithistories) — ขอบเขตตามคลังที่เกิดเหตุการณ์ ----------
            var unitQuery = _context.BloodUnitHistories.AsNoTracking()
                .Where(history => unitActions.Contains(history.ActionType))
                .Select(history => new { history.Id, Action = history.ActionType, history.UserId, history.Remarks, history.CreatedAt, history.BagNumber, HospitalId = history.LocationId });
            if (scopedHospitalId.HasValue) unitQuery = unitQuery.Where(row => row.HospitalId == scopedHospitalId.Value);
            if (start.HasValue) unitQuery = unitQuery.Where(row => row.CreatedAt >= start.Value);
            if (endExclusive.HasValue) unitQuery = unitQuery.Where(row => row.CreatedAt < endExclusive.Value);

            // สรุปจำนวน (นับใน SQL) ราย action + โรงพยาบาล
            var countRows = new List<(string Action, int HospitalId, int Count)>();
            if (requestActions.Length > 0)
                countRows.AddRange((await requestQuery.GroupBy(row => new { row.Action, row.HospitalId })
                    .Select(g => new { g.Key.Action, g.Key.HospitalId, Count = g.Count() }).ToListAsync(cancellationToken))
                    .Select(r => (r.Action, r.HospitalId, r.Count)));
            if (unitActions.Length > 0)
                countRows.AddRange((await unitQuery.GroupBy(row => new { row.Action, row.HospitalId })
                    .Select(g => new { g.Key.Action, g.Key.HospitalId, Count = g.Count() }).ToListAsync(cancellationToken))
                    .Select(r => (r.Action, r.HospitalId, r.Count)));

            var requestRows = requestActions.Length == 0 ? new() : await requestQuery
                .OrderByDescending(row => row.CreatedAt).ThenByDescending(row => row.Id)
                .Take(safeLimit).ToListAsync(cancellationToken);
            var unitRows = unitActions.Length == 0 ? new() : await unitQuery
                .OrderByDescending(row => row.CreatedAt).ThenByDescending(row => row.Id)
                .Take(safeLimit).ToListAsync(cancellationToken);

            // ---------- ปรับยอดคลัง (hospital_stock_movements) — ตารางนี้อาจยังไม่ได้ติดตั้ง ----------
            var stockAvailable = true;
            var stockRows = new List<(long Id, int HospitalId, string ProductType, string BloodGroup, string Source, int QtyBefore, int QtyAfter, int? UserId, DateTime CreatedAt)>();
            if (includeStock)
            {
                try
                {
                    var stockQuery = _context.HospitalStockMovements.AsNoTracking().Where(m => m.Action == "ADJUST");
                    if (scopedHospitalId.HasValue) stockQuery = stockQuery.Where(m => m.HospitalId == scopedHospitalId.Value);
                    if (start.HasValue) stockQuery = stockQuery.Where(m => m.CreatedAt >= start.Value);
                    if (endExclusive.HasValue) stockQuery = stockQuery.Where(m => m.CreatedAt < endExclusive.Value);
                    countRows.AddRange((await stockQuery.GroupBy(m => m.HospitalId)
                        .Select(g => new { HospitalId = g.Key, Count = g.Count() }).ToListAsync(cancellationToken))
                        .Select(r => ("ADJUST", r.HospitalId, r.Count)));
                    stockRows = (await stockQuery.OrderByDescending(m => m.CreatedAt).ThenByDescending(m => m.Id).Take(safeLimit)
                        .Select(m => new { m.Id, m.HospitalId, m.ProductType, m.BloodGroup, m.Source, m.QtyBefore, m.QtyAfter, m.UserId, m.CreatedAt })
                        .ToListAsync(cancellationToken))
                        .Select(m => ((long)m.Id, m.HospitalId, m.ProductType, m.BloodGroup, m.Source, m.QtyBefore, m.QtyAfter, m.UserId, m.CreatedAt))
                        .ToList();
                }
                catch (Exception)
                {
                    stockAvailable = false;
                }
            }

            // รวม 3 แหล่ง เรียงเวลาล่าสุดก่อน แล้วตัดที่ limit
            var merged = requestRows.Select(r => new { Key = $"R{r.Id}", r.Action, UserId = (int?)r.UserId, Raw = r.Reason, r.CreatedAt, RequestId = (int?)r.RequestId, BagNumber = (string?)null, r.HospitalId, Stock = (string?)null, StockBefore = (int?)null, StockAfter = (int?)null })
                .Concat(unitRows.Select(u => new { Key = $"U{u.Id}", u.Action, u.UserId, Raw = u.Remarks, u.CreatedAt, RequestId = (int?)null, BagNumber = (string?)u.BagNumber, u.HospitalId, Stock = (string?)null, StockBefore = (int?)null, StockAfter = (int?)null }))
                .Concat(stockRows.Select(m => new { Key = $"S{m.Id}", Action = "ADJUST", m.UserId, Raw = (string?)null, m.CreatedAt, RequestId = (int?)null, BagNumber = (string?)null, m.HospitalId, Stock = (string?)$"{m.ProductType} หมู่ {m.BloodGroup} ({m.Source})", StockBefore = (int?)m.QtyBefore, StockAfter = (int?)m.QtyAfter }))
                .OrderByDescending(row => row.CreatedAt).ThenByDescending(row => row.Key)
                .Take(safeLimit)
                .ToList();

            var totalMatched = countRows.Sum(r => r.Count);
            var userIds = merged.Where(r => r.UserId is > 0).Select(r => r.UserId!.Value).Distinct().ToList();
            var users = await _context.Users.AsNoTracking()
                .Where(u => userIds.Contains(u.Id))
                .Select(u => new { u.Id, u.FirstName, u.LastName, u.Username, u.HospitalId })
                .ToDictionaryAsync(u => u.Id, cancellationToken);
            var hospitalIds = countRows.Select(r => r.HospitalId)
                .Concat(merged.Select(r => r.HospitalId))
                .Concat(users.Values.Where(u => u.HospitalId.HasValue).Select(u => u.HospitalId!.Value))
                .Distinct().ToList();
            var hospitalNames = await _context.Hospitals.AsNoTracking()
                .Where(h => hospitalIds.Contains(h.id))
                .ToDictionaryAsync(h => h.id, h => h.name, cancellationToken);
            string HospitalName(int id) => hospitalNames.GetValueOrDefault(id, $"รพ. #{id}");

            var items = merged.Select(row =>
            {
                var meta = EditHistoryActions[row.Action];
                var (changes, reason, reference) = row.Action == "ADJUST"
                    ? (new List<EditHistoryChange> { new(row.Stock ?? "ยอดคลัง", row.StockBefore?.ToString(), row.StockAfter?.ToString(), false) }, (string?)null, (string?)null)
                    : ParseEditHistoryDetail(row.Action, row.Raw, row.BagNumber);
                if (row.RequestId.HasValue) reference = $"ใบคำขอ #{row.RequestId}";
                users.TryGetValue(row.UserId ?? 0, out var user);
                var actorName = user == null ? null : $"{user.FirstName} {user.LastName}".Trim();
                return new
                {
                    id = row.Key,
                    occurredAt = row.CreatedAt,
                    category = meta.Category,
                    categoryLabel = EditHistoryCategories.First(c => c.Key == meta.Category).Label,
                    action = row.Action,
                    actionLabel = meta.ActionLabel,
                    reference,
                    hospitalId = row.HospitalId,
                    hospitalName = HospitalName(row.HospitalId),
                    actorName = string.IsNullOrWhiteSpace(actorName) ? (user?.Username ?? "ไม่ทราบผู้ทำรายการ") : actorName,
                    actorHospitalName = user?.HospitalId is int actorHospital ? HospitalName(actorHospital) : null,
                    reason,
                    changes = changes.Select(c => new { label = c.Label, oldValue = c.OldValue, newValue = c.NewValue, masked = c.Masked }).ToList()
                };
            }).ToList();

            var byCategory = EditHistoryCategories.Select(c => new
            {
                category = c.Key,
                label = c.Label,
                count = countRows.Where(r => EditHistoryActions[r.Action].Category == c.Key).Sum(r => r.Count)
            }).ToList();
            var byHospital = countRows.GroupBy(r => r.HospitalId)
                .Select(g => new
                {
                    hospitalId = g.Key,
                    hospitalName = HospitalName(g.Key),
                    total = g.Sum(r => r.Count),
                    byCategory = EditHistoryCategories.ToDictionary(c => c.Key, c => g.Where(r => EditHistoryActions[r.Action].Category == c.Key).Sum(r => r.Count))
                })
                .OrderByDescending(r => r.total)
                .ToList();

            var limitations = new List<string>
            {
                "รวมเฉพาะการแก้ไขที่ระบบบันทึกประวัติไว้: แก้ไขใบคำขอ, เปลี่ยน/เอาถุงออก, ยกเลิกการส่งขนส่ง, Re-order, แก้ไขข้อมูลรับเข้า, แก้ไข/ยกเลิกบันทึกการใช้เลือด, แก้ไข/ยกเลิกประกาศแลกเปลี่ยน และปรับยอดคลัง",
                "การแก้ไขก่อนเปิดใช้ระบบบันทึกประวัติ (เวอร์ชัน 1.3.4) ไม่มีข้อมูลให้แสดง",
                "ไม่แสดงค่าของชื่อผู้ป่วย HN การวินิจฉัย ประวัติแพ้ และข้อมูลญาติบริจาค แสดงเพียงว่ามีการแก้ไข",
                "ใบคำขอนับตามโรงพยาบาลเจ้าของใบ ส่วนถุงและยอดคลังนับตามโรงพยาบาลที่เป็นเจ้าของคลังขณะเกิดเหตุการณ์",
                "ประกาศแลกเปลี่ยนของถุงที่ไม่ได้อยู่ในระบบ ไม่มีประวัติการแก้ไขให้แสดง",
                "การปรับยอดคลังไม่มีช่องเหตุผลในระบบ จึงแสดงเฉพาะยอดก่อนและหลัง"
            };
            if (!stockAvailable)
                limitations.Add("ยังไม่ได้ติดตั้งตารางประวัติยอดคลัง (hospital_stock_movements) จึงไม่มีข้อมูลการปรับยอดคลัง");

            return Ok(new
            {
                success = true,
                scope = new { isHub = isHubAdmin, filteredHospitalId = scopedHospitalId },
                filters = new { startDate, endDate, hospitalId = scopedHospitalId, category = categoryFilter },
                totals = new
                {
                    edits = totalMatched,
                    hospitals = byHospital.Count,
                    actors = merged.Where(r => r.UserId is > 0).Select(r => r.UserId).Distinct().Count()
                },
                categories = EditHistoryCategories.Select(c => new { key = c.Key, label = c.Label }),
                byCategory,
                byHospital,
                items,
                limit = safeLimit,
                totalMatched,
                isTruncated = totalMatched > items.Count,
                limitations
            });
        }

        [HttpGet("reorders")]
        public async Task<IActionResult> GetReorderReport(
            [FromQuery] DateTime? startDate,
            [FromQuery] DateTime? endDate,
            [FromQuery] int? hospitalId,
            [FromQuery] int? limit,
            CancellationToken cancellationToken)
        {
            if (startDate.HasValue && endDate.HasValue && startDate.Value.Date > endDate.Value.Date)
                return BadRequest(new { success = false, message = "วันเริ่มต้นต้องไม่อยู่หลังวันสิ้นสุด" });

            var isHubAdmin = User.IsInRole("HUB_ADMIN");
            int? scopedHospitalId = hospitalId;
            if (!isHubAdmin)
            {
                var claimValue = User.FindFirst("hospital_id")?.Value;
                if (!int.TryParse(claimValue, out var currentHospitalId) || currentHospitalId <= 0)
                    return StatusCode(StatusCodes.Status403Forbidden, new { success = false, message = "ไม่พบโรงพยาบาลของผู้ใช้งาน" });
                scopedHospitalId = currentHospitalId;
            }
            else if (scopedHospitalId is <= 0)
            {
                scopedHospitalId = null;
            }

            var safeLimit = Math.Clamp(limit ?? MaxRequestDetails, 1, MaxRequestDetails);
            var now = DateTime.Now;

            // query เดียว: log Re-order + ข้อมูลใบคำขอ (ไม่ดึงชื่อผู้ป่วย / HN / การวินิจฉัย)
            var query =
                from log in _context.BloodRequestLogs.AsNoTracking()
                join request in _context.BloodRequests.AsNoTracking() on log.RequestId equals request.Id
                where log.Action == ReorderAction
                select new
                {
                    log.Id,
                    log.RequestId,
                    log.HospitalId,
                    log.Reason,
                    log.CreatedAt,
                    request.RequestingHospitalId,
                    request.productCode,
                    request.BloodType,
                    request.Amount,
                    request.ApprovedQuantity,
                    request.Status,
                    request.PickupDeadline
                };
            if (scopedHospitalId.HasValue)
                query = query.Where(row => row.RequestingHospitalId == scopedHospitalId.Value);
            if (startDate.HasValue)
            {
                var start = startDate.Value.Date;
                query = query.Where(row => row.CreatedAt >= start);
            }
            if (endDate.HasValue)
            {
                var endExclusive = endDate.Value.Date.AddDays(1);
                query = query.Where(row => row.CreatedAt < endExclusive);
            }

            var rawRows = await query
                .OrderByDescending(row => row.CreatedAt)
                .ThenByDescending(row => row.Id)
                .ToListAsync(cancellationToken);

            var hospitalIds = rawRows.Select(row => row.RequestingHospitalId)
                .Concat(rawRows.Select(row => row.HospitalId))
                .Distinct()
                .ToList();
            var hospitalNames = await _context.Hospitals.AsNoTracking()
                .Where(hospital => hospitalIds.Contains(hospital.id))
                .Select(hospital => new { hospital.id, hospital.name, hospital.type })
                .ToDictionaryAsync(hospital => hospital.id, cancellationToken);
            string HospitalName(int id) => hospitalNames.TryGetValue(id, out var h) ? h.name : $"รพ. #{id}";
            bool IsHubHospital(int id) => hospitalNames.TryGetValue(id, out var h)
                && string.Equals(h.type, "HUB", StringComparison.OrdinalIgnoreCase);

            static string ClassifyOutcome(string? status, DateTime? pickupDeadline, DateTime now)
            {
                var value = (status ?? string.Empty).Trim().ToUpperInvariant();
                if (value is "SHIPPING" or "RECEIVED" or "COMPLETED") return "pickedUp";
                if (value is "CANCELLED") return "cancelled";
                if (value is "APPROVED")
                    return pickupDeadline.HasValue && pickupDeadline.Value <= now ? "expiredAgain" : "waiting";
                return "other";
            }

            var rows = rawRows.Select(row =>
            {
                var parsed = ParseReorderReason(row.Reason);
                return new
                {
                    logId = row.Id,
                    requestId = row.RequestId,
                    requestingHospitalId = row.RequestingHospitalId,
                    requestingHospitalName = HospitalName(row.RequestingHospitalId),
                    actorHospitalId = row.HospitalId,
                    actorHospitalName = HospitalName(row.HospitalId),
                    actorIsHub = IsHubHospital(row.HospitalId),
                    actorRole = parsed?.ActorRole,
                    reorderedAt = row.CreatedAt,
                    reorderNo = parsed?.ReorderNo,
                    extendHours = parsed?.ExtendHours,
                    originalDeadline = parsed?.OriginalDeadline,
                    previousDeadline = parsed?.PreviousDeadline,
                    newDeadline = parsed?.NewDeadline,
                    gapFromOriginalMinutes = parsed?.GapFromOriginalMinutes,
                    gapFromPreviousMinutes = parsed?.GapFromPreviousMinutes,
                    isParsed = parsed != null,
                    productCode = row.productCode,
                    bloodType = row.BloodType,
                    amount = row.Amount,
                    approvedQuantity = row.ApprovedQuantity,
                    currentStatus = row.Status,
                    outcome = ClassifyOutcome(row.Status, row.PickupDeadline, now)
                };
            }).ToList();

            static double? AverageOrNull(IEnumerable<int> values)
            {
                var list = values.ToList();
                return list.Count == 0 ? null : Math.Round(list.Average(), 1);
            }

            var gaps = rows.Where(row => row.gapFromOriginalMinutes.HasValue)
                .Select(row => row.gapFromOriginalMinutes!.Value)
                .ToList();

            // ผลลัพธ์นับต่อใบคำขอ (ใบเดียวอาจ Re-order หลายครั้ง)
            var requestRows = rows
                .GroupBy(row => row.requestId)
                .Select(group => new
                {
                    requestId = group.Key,
                    requestingHospitalId = group.First().requestingHospitalId,
                    reorderCount = group.Count(),
                    outcome = group.First().outcome
                })
                .ToList();
            var outcomeKeys = new[] { "pickedUp", "waiting", "expiredAgain", "cancelled", "other" };
            var byOutcome = outcomeKeys
                .Select(key => new { outcome = key, requests = requestRows.Count(row => row.outcome == key) })
                .ToList();

            var gapBuckets = new[]
            {
                new { key = "le6", label = "ไม่เกิน 6 ชม.", min = int.MinValue, max = 6 * 60 },
                new { key = "6to24", label = "มากกว่า 6–24 ชม.", min = 6 * 60, max = 24 * 60 },
                new { key = "24to48", label = "มากกว่า 24–48 ชม.", min = 24 * 60, max = 48 * 60 },
                new { key = "gt48", label = "มากกว่า 48 ชม.", min = 48 * 60, max = int.MaxValue }
            };
            var byGapBucket = gapBuckets
                .Select(bucket => new
                {
                    bucket.key,
                    bucket.label,
                    count = gaps.Count(gap => gap > bucket.min && gap <= bucket.max)
                })
                .ToList();

            var byReorderNo = Enumerable.Range(1, ReorderMaxPerRequest)
                .Select(no => new { reorderNo = no, count = rows.Count(row => row.reorderNo == no) })
                .ToList();

            var byHospital = rows
                .GroupBy(row => row.requestingHospitalId)
                .Select(group =>
                {
                    var hospitalGaps = group.Where(row => row.gapFromOriginalMinutes.HasValue)
                        .Select(row => row.gapFromOriginalMinutes!.Value).ToList();
                    var hospitalRequests = requestRows.Where(row => row.requestingHospitalId == group.Key).ToList();
                    return new
                    {
                        hospitalId = group.Key,
                        hospitalName = HospitalName(group.Key),
                        reorders = group.Count(),
                        requests = hospitalRequests.Count,
                        byOwnHospital = group.Count(row => !row.actorIsHub),
                        byHub = group.Count(row => row.actorIsHub),
                        requestsAtMax = hospitalRequests.Count(row => row.reorderCount >= ReorderMaxPerRequest),
                        pickedUpRequests = hospitalRequests.Count(row => row.outcome == "pickedUp"),
                        avgGapFromOriginalMinutes = AverageOrNull(hospitalGaps),
                        maxGapFromOriginalMinutes = hospitalGaps.Count == 0 ? (int?)null : hospitalGaps.Max(),
                        totalExtendHours = group.Sum(row => row.extendHours ?? 0)
                    };
                })
                .OrderByDescending(row => row.reorders)
                .ThenBy(row => row.hospitalName)
                .ToList();

            var items = rows.Take(safeLimit).ToList();

            return Ok(new
            {
                success = true,
                generatedAt = now,
                filters = new
                {
                    startDate = startDate?.Date,
                    endDate = endDate?.Date,
                    hospitalId = scopedHospitalId
                },
                maxReorderPerRequest = ReorderMaxPerRequest,
                totals = new
                {
                    reorders = rows.Count,
                    requests = requestRows.Count,
                    hospitals = byHospital.Count,
                    byOwnHospital = rows.Count(row => !row.actorIsHub),
                    byHub = rows.Count(row => row.actorIsHub),
                    requestsAtMax = requestRows.Count(row => row.reorderCount >= ReorderMaxPerRequest),
                    pickedUpRequests = requestRows.Count(row => row.outcome == "pickedUp"),
                    avgGapFromOriginalMinutes = AverageOrNull(gaps),
                    maxGapFromOriginalMinutes = gaps.Count == 0 ? (int?)null : gaps.Max(),
                    totalExtendHours = rows.Sum(row => row.extendHours ?? 0),
                    unparsedLogs = rows.Count(row => !row.isParsed)
                },
                byOutcome,
                byGapBucket,
                byReorderNo,
                byHospital,
                items,
                totalMatched = rows.Count,
                isTruncated = rows.Count > items.Count,
                limit = safeLimit,
                limitations = new[]
                {
                    "นับเฉพาะการกด Re-order ที่บันทึกตั้งแต่ติดตั้งระบบ Re-order (เวอร์ชัน 1.3.4) ใบที่เลยกำหนดรับก่อนหน้านั้นและถูกคืนสต๊อกไปแล้วไม่อยู่ในรายงานนี้",
                    "ช่วงวันที่กรองตามวันที่กด Re-order ไม่ใช่วันที่ส่งใบคำขอหรือวันที่อนุมัติ",
                    "ระยะห่างจากกำหนดรับครั้งแรก = เวลาที่กด Re-order ลบกำหนดรับก่อน Re-order ครั้งที่ 1 (ไม่ใช่เวลาอนุมัติ) คำนวณ ณ เวลาที่กดและบันทึกไว้ใน log",
                    "\"โรงพยาบาล\" ในตารางสรุปคือโรงพยาบาลเจ้าของใบคำขอ ส่วน \"ผู้กด\" แยกว่ากดโดยโรงพยาบาลเจ้าของใบเองหรือโดยโรงพยาบาลศูนย์ (HUB)",
                    "ผลลัพธ์หลัง Re-order ใช้สถานะปัจจุบันของใบคำขอ ณ เวลาที่ดูรายงาน: มารับแล้ว = Shipping/Received/Completed; รอรับ = Approved ที่ยังไม่เลยกำหนดรับ; เลยกำหนดอีกครั้ง = Approved ที่เลยกำหนดรับใหม่; ถูกยกเลิก = Cancelled",
                    "log ที่อ่านข้อมูลรายละเอียด (JSON) ไม่ได้จะยังถูกนับจำนวนครั้ง แต่ไม่นำไปคำนวณระยะห่างและจำนวนชั่วโมงที่ต่อ",
                    "เวลาทั้งหมดเป็นเวลาเครื่องเซิร์ฟเวอร์ และรายงานไม่แสดงชื่อผู้ป่วย / HN / การวินิจฉัย"
                }
            });
        }

        private sealed record ReorderReasonData(
            int? ReorderNo,
            int? ExtendHours,
            DateTime? OriginalDeadline,
            DateTime? PreviousDeadline,
            DateTime? NewDeadline,
            int? GapFromOriginalMinutes,
            int? GapFromPreviousMinutes,
            string? ActorRole);

        private static ReorderReasonData? ParseReorderReason(string? reason)
        {
            if (string.IsNullOrWhiteSpace(reason)) return null;
            try
            {
                using var doc = System.Text.Json.JsonDocument.Parse(reason);
                var root = doc.RootElement;
                if (root.ValueKind != System.Text.Json.JsonValueKind.Object) return null;

                int? ReadInt(string name) =>
                    root.TryGetProperty(name, out var p) && p.ValueKind == System.Text.Json.JsonValueKind.Number && p.TryGetInt32(out var v)
                        ? v : null;
                string? ReadString(string name) =>
                    root.TryGetProperty(name, out var p) && p.ValueKind == System.Text.Json.JsonValueKind.String ? p.GetString() : null;
                DateTime? ReadDate(string name) =>
                    DateTime.TryParseExact(ReadString(name), ReorderDateFormat,
                        System.Globalization.CultureInfo.InvariantCulture,
                        System.Globalization.DateTimeStyles.None, out var d) ? d : null;

                return new ReorderReasonData(
                    ReadInt("reorderNo"),
                    ReadInt("extendHours"),
                    ReadDate("originalDeadline"),
                    ReadDate("previousDeadline"),
                    ReadDate("newDeadline"),
                    ReadInt("gapFromOriginalMinutes"),
                    ReadInt("gapFromPreviousMinutes"),
                    ReadString("actorRole"));
            }
            catch (System.Text.Json.JsonException)
            {
                return null;
            }
        }

        private sealed record StockSummaryRow(int HospitalId, string ProductCode, string BloodGroup, int Quantity);
        private sealed record TransitSummaryRow(int HospitalId, string? BloodGroup, int Quantity);
        private sealed record BagHistorySummary(int BloodUnitId, int Count, DateTime? LastHistoryAt);
        private sealed record IssueEventSummary(int BloodUnitId, DateTime? ShippingAt, DateTime? ReceivedAt);
        private sealed record RequestTypeMixRow(int HospitalId, string RequestType, int Requests, int Bags);
        private sealed record HbBucketRow(int HospitalId, string? Urgency, string Bucket, int Count);
        private sealed record IssuedCategoryRow(int HospitalId, string? ProductCode, string? BloodType, string Category, int Count);
    }
}
