using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using CrBloodBank.Api.Data;
using CrBloodBank.Api.Models;

namespace CrBloodBank.Api
{
    public class BloodAlertBackgroundService : BackgroundService
    {
        private readonly IServiceScopeFactory _scopeFactory;
        private readonly ILogger<BloodAlertBackgroundService> _logger;

        public BloodAlertBackgroundService(
            IServiceScopeFactory scopeFactory,
            ILogger<BloodAlertBackgroundService> logger)
        {
            _scopeFactory = scopeFactory;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            _logger.LogInformation(
                "🚀 ระบบตรวจสอบคลังเลือดและเลือดใกล้หมดอายุเบื้องหลังเริ่มทำงานแล้ว...");

            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    using var scope = _scopeFactory.CreateScope();

                    var context = scope.ServiceProvider
                        .GetRequiredService<AppDbContext>();

                    await CheckMinStockAlertAsync(context);
                    await CheckExpiredBloodAsync(context);
                }
                catch (Exception ex)
                {
                    _logger.LogError(
                        ex,
                        "❌ เกิดข้อผิดพลาดในรอบการประมวลผลสต็อกเลือด");
                }

                // ตรวจสอบทุก 12 ชั่วโมง
                await Task.Delay(
                    TimeSpan.FromHours(12),
                    stoppingToken);
            }
        }

        private async Task CheckMinStockAlertAsync(AppDbContext context)
        {
            var hospitals = await context.Hospitals.ToListAsync();

            var bloodUnits = await context.BloodUnits
                .Where(b => b.Status == "Available")
                .ToListAsync();

            var minStocks = await context.HospitalMinStocks
                .ToListAsync();

            foreach (var hospital in hospitals)
            {
                var currentStock = bloodUnits
                    .Where(u => u.HospitalId == hospital.id)
                    .GroupBy(u => u.BloodType.ToUpper())
                    .ToDictionary(g => g.Key, g => g.Count());

                var hospitalMins = minStocks
                    .Where(m => m.HospitalId == hospital.id)
                    .ToList();

                foreach (var min in hospitalMins)
                {
                    int cO = currentStock.ContainsKey("O")
                        ? currentStock["O"]
                        : 0;

                    int cA = currentStock.ContainsKey("A")
                        ? currentStock["A"]
                        : 0;

                    int cB = currentStock.ContainsKey("B")
                        ? currentStock["B"]
                        : 0;

                    int cAB = currentStock.ContainsKey("AB")
                        ? currentStock["AB"]
                        : 0;

                    string alert = "";

                    if (cO <= min.MinO)
                        alert += $" หมู่ O ({cO}/{min.MinO})";

                    if (cA <= min.MinA)
                        alert += $" หมู่ A ({cA}/{min.MinA})";

                    if (cB <= min.MinB)
                        alert += $" หมู่ B ({cB}/{min.MinB})";

                    if (cAB <= min.MinAb)
                        alert += $" หมู่ AB ({cAB}/{min.MinAb})";

                    if (!string.IsNullOrEmpty(alert))
                    {
                        _logger.LogWarning(
                            "⚠️ [คลังเลือดต่ำ] รพ.{HospitalName} | ผลิตภัณฑ์ {ProductCode} ต่ำกว่าเกณฑ์:{Alert}",
                            hospital.name,
                            min.ProductCode,
                            alert);
                    }
                }
            }
        }

        private async Task CheckExpiredBloodAsync(AppDbContext context)
        {
            var targetDate = DateTime.Today.AddDays(7);

            var expiringUnits = await context.BloodUnits
                .Where(b =>
                    b.Status == "Available" &&
                    b.ExpiryDate.Date <= targetDate &&
                    b.ExpiryDate.Date >= DateTime.Today)
                .ToListAsync();

            var groupedByHospital = expiringUnits
                .GroupBy(b => b.HospitalId);

            foreach (var group in groupedByHospital)
            {
                var hospital = await context.Hospitals
                    .FirstOrDefaultAsync(h => h.id == group.Key);

                var hospitalName = hospital?.name ?? $"Hospital ID {group.Key}";

                _logger.LogWarning(
                    "⏳ [เลือดใกล้หมดอายุ] รพ.{HospitalName} มีเลือดใกล้หมดอายุภายใน 7 วัน จำนวน {Count} ยูนิต",
                    hospitalName,
                    group.Count());
            }
        }
    }
}