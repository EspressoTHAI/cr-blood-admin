using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.EntityFrameworkCore;
using System;
using System.Collections.Generic;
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

        // บันทึก log ครั้งเดียวต่อใบคำขอ (ไม่ให้ log ซ้ำทุกนาที)
        private readonly HashSet<int> _loggedRequestIds = new HashSet<int>();

        public PickupDeadlineBackgroundService(IServiceProvider serviceProvider, ILogger<PickupDeadlineBackgroundService> logger)
        {
            _serviceProvider = serviceProvider;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            _logger.LogInformation("⏰ ระบบตรวจสอบ Pickup Deadline ทำงานเบื้องหลังแล้ว (โหมดแจ้งเตือนเท่านั้น)...");

            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    using (var scope = _serviceProvider.CreateScope())
                    {
                        var context = scope.ServiceProvider.GetRequiredService<AppDbContext>();

                        // อ่านอย่างเดียว: ห้ามเปลี่ยนสถานะใบคำขอหรือปลดถุงเลือดอัตโนมัติ
                        // เดิมระบบตั้งใบเป็น Expired และปลดทุกถุงเป็น Available โดยไม่คืนยอดคลัง HUB,
                        // ไม่ย้าย hospital_id กลับ HUB, ไม่บันทึกประวัติ และปลดถุงที่กำลังขนส่งไปด้วย
                        // ทำให้ปุ่ม "คืนสต๊อก" หาถุงไม่เจอ — การคืนสต๊อกให้ HUB_ADMIN กดผ่าน
                        // PUT api/BloodBank/requests/cancel-expired/{id} ซึ่งทำครบทุกขั้นตอน
                        var overdueRequestIds = await context.BloodRequests
                            .AsNoTracking()
                            .Where(r => (r.Status == "Approved" || r.Status == "Outstanding")
                                     && r.PickupDeadline.HasValue
                                     && r.PickupDeadline.Value <= DateTime.Now)
                            .Select(r => r.Id)
                            .ToListAsync(stoppingToken);

                        foreach (var requestId in overdueRequestIds)
                        {
                            if (_loggedRequestIds.Add(requestId))
                            {
                                _logger.LogWarning("⚠️ ใบคำขอ #{RequestId} เลยเวลารับโลหิต รอ HUB_ADMIN กดคืนสต๊อก", requestId);
                            }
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
