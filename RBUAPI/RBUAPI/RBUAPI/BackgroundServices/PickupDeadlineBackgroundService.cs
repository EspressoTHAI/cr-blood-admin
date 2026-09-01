using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.EntityFrameworkCore;
using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using CrBloodBank.Api.Data; // ปรับเป็น Namespace DbContext ของพี่

namespace CrBloodBank.Api.Services
{
    public class PickupDeadlineBackgroundService : BackgroundService
    {
        private readonly IServiceProvider _serviceProvider;
        private readonly ILogger<PickupDeadlineBackgroundService> _logger;

        public PickupDeadlineBackgroundService(IServiceProvider serviceProvider, ILogger<PickupDeadlineBackgroundService> logger)
        {
            _serviceProvider = serviceProvider;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            _logger.LogInformation("⏰ ระบบตรวจสอบ Pickup Deadline ทำงานเบื้องหลังแล้ว...");

            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    using (var scope = _serviceProvider.CreateScope())
                    {
                        var context = scope.ServiceProvider.GetRequiredService<AppDbContext>();

                        // ค้นหาใบเบิกที่มีถุงเลือดถูกจัดสรรแล้ว แต่เลยเวลา Deadline
                        // Outstanding ต้องรวมด้วย เพราะคำขอที่จัดสรรได้บางส่วนก็ถูกตั้ง PickupDeadline เช่นกัน
                        var expiredRequests = await context.BloodRequests
                            .Where(r => (r.Status == "Approved" || r.Status == "Outstanding")
                                     && r.PickupDeadline.HasValue
                                     && r.PickupDeadline.Value <= DateTime.Now)
                            .ToListAsync(stoppingToken);

                        if (expiredRequests.Any())
                        {
                            foreach (var req in expiredRequests)
                            {
                                req.Status = "Expired"; // ปรับเป็นสถานะหมดอายุ
                                _logger.LogWarning($"⚠️ ใบคำขอ #{req.Id} (ผู้ป่วย: {req.PatientName}) เลยเวลารับโลหิต ระบบทำการคืนสต็อกเข้าคลังกลางเรียบร้อยแล้ว");

                                // ปลดล็อกถุงเลือดที่เคยผูกไว้ให้กลับเป็น 'Available'
                                var boundUnits = await context.BloodUnits
                                    .Where(u => u.BloodRequestId == req.Id)
                                    .ToListAsync(stoppingToken);

                                foreach (var unit in boundUnits)
                                {
                                    unit.Status = "Available";
                                    unit.BloodRequestId = null;
                                }
                            }

                            await context.SaveChangesAsync(stoppingToken);
                        }
                    }
                }
                catch (Exception ex)
                {
                    _logger.LogError(ex, "❌ เกิดข้อผิดพลาดใน PickupDeadlineBackgroundService");
                }

                // หน่วงเวลารันเช็คทุกๆ 1 นาที
                await Task.Delay(TimeSpan.FromMinutes(1), stoppingToken);
            }
        }
    }
}
