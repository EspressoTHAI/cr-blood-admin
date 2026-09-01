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

        public BloodAlertBackgroundService(IServiceScopeFactory scopeFactory, ILogger<BloodAlertBackgroundService> logger)
        {
            _scopeFactory = scopeFactory;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            _logger.LogInformation("🚀 ระบบตรวจสอบคลังและสัญญานเตือนภัย Oneplatform เบื้องหลังเริ่มรันแล้ว...");

            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    using (var scope = _scopeFactory.CreateScope())
                    {
                        var context = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                        var oneplatform = scope.ServiceProvider.GetRequiredService<IOneplatformService>();

                        var activeUsers = await context.Users
                            .Where(u => u.IsReceiveAlert && !string.IsNullOrEmpty(u.OneplatformToken))
                            .ToListAsync();

                        if (activeUsers.Any())
                        {
                            await CheckMinStockAlertAsync(context, oneplatform, activeUsers);
                            await CheckExpiredBloodAsync(context, oneplatform, activeUsers);
                        }
                        else
                        {
                            _logger.LogInformation("ℹ️ ไม่พบรายชื่อเจ้าหน้าที่ที่ผูก Token หรือเปิดสัญญานแจ้งเตือนทิ้งไว้ในรอบนี้");
                        }
                    }
                }
                catch (Exception ex)
                {
                    _logger.LogError($"❌ เกิดข้อผิดพลาดในรอบการประมวลผลสต็อกเลือด: {ex.Message}");
                    _logger.LogWarning("💡 คำแนะนำ: โปรดตรวจสอบว่าได้รันคำสั่งเพิ่มคอลัมน์ oneplatform_token และ is_receive_alert ลงในตาราง users บน MySQL เรียบร้อยแล้วหรือยัง");
                }

                // หน่วงเวลารอการตรวจสอบรอบถัดไปทุก 12 ชั่วโมง
                await Task.Delay(TimeSpan.FromHours(12), stoppingToken);
            }
        }

        private async Task CheckMinStockAlertAsync(AppDbContext context, IOneplatformService oneplatform, List<User> activeUsers)
        {
            var hospitals = await context.Hospitals.ToListAsync();
            var bloodUnits = await context.BloodUnits.Where(b => b.Status == "Available").ToListAsync();
            var minStocks = await context.HospitalMinStocks.ToListAsync();

            foreach (var h in hospitals)
            {
                var currentStock = bloodUnits.Where(u => u.HospitalId == h.id)
                    .GroupBy(u => u.BloodType.ToUpper())
                    .ToDictionary(g => g.Key, g => g.Count());

                var hospitalMins = minStocks.Where(m => m.HospitalId == h.id).ToList();

                foreach (var min in hospitalMins)
                {
                    int cO = currentStock.ContainsKey("O") ? currentStock["O"] : 0;
                    int cA = currentStock.ContainsKey("A") ? currentStock["A"] : 0;
                    int cB = currentStock.ContainsKey("B") ? currentStock["B"] : 0;
                    int cAB = currentStock.ContainsKey("AB") ? currentStock["AB"] : 0;

                    string alert = "";
                    if (cO <= min.MinO) alert += $" หมู่ O ({cO}/{min.MinO})";
                    if (cA <= min.MinA) alert += $" หมู่ A ({cA}/{min.MinA})";
                    if (cB <= min.MinB) alert += $" หมู่ B ({cB}/{min.MinB})";
                    if (cAB <= min.MinAb) alert += $" หมู่ AB ({cAB}/{min.MinAb})";

                    if (!string.IsNullOrEmpty(alert))
                    {
                        var targetUsers = activeUsers.Where(u => u.HospitalId == h.id).ToList();
                        string msg = $"⚠️ [แจ้งเตือนคลังเลือดต่ำ] รพ.{h.name}\nผลิตภัณฑ์ {min.ProductCode} ต่ำกว่าเกณฑ์:{alert}";

                        foreach (var user in targetUsers)
                        {
                            // 🎯 จุดแก้ไขที่ 1: ส่ง user.OneplatformToken (ซึ่งเก็บค่า ONE ID) ไปเป็นคีย์ค้นหา
                            await oneplatform.SendToUserAsync(user.OneplatformToken, msg, user.OneplatformToken);
                        }
                    }
                }
            }
        }

        private async Task CheckExpiredBloodAsync(AppDbContext context, IOneplatformService oneplatform, List<User> activeUsers)
        {
            var targetDate = DateTime.Today.AddDays(7);
            var expiringUnits = await context.BloodUnits
                .Where(b => b.Status == "Available" && b.ExpiryDate.Date <= targetDate && b.ExpiryDate.Date >= DateTime.Today)
                .ToListAsync();

            var groupedByHospital = expiringUnits.GroupBy(b => b.HospitalId);
            foreach (var group in groupedByHospital)
            {
                var targetUsers = activeUsers.Where(u => u.HospitalId == group.Key).ToList();
                if (targetUsers.Any())
                {
                    string msg = $"⏳ [เลือดใกล้หมดอายุ]\nโรงพยาบาลของคุณมีเลือดใกล้หมดอายุภายใน 7 วัน จำนวน {group.Count()} ยูนิต โปรดตรวจสอบคลังหรือนำขึ้นกระดานแลกเปลี่ยน";
                    foreach (var user in targetUsers)
                    {
                        // 🎯 จุดแก้ไขที่ 2: เปลี่ยนจาก user.Username มาส่ง user.OneplatformToken (ONE ID) ให้เป็นแบบเดียวกัน
                        await oneplatform.SendToUserAsync(user.OneplatformToken, msg, user.OneplatformToken);
                    }
                }
            }
        }
    }
}