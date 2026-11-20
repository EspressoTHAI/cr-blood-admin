using System;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace CrBloodBank.Api.Services
{
    // ตรวจกำหนดรับเลือดของรายการส่งต่อผู้ป่วยเติมเลือดทุก 30 นาที
    // ทำงานแม้ไม่มีผู้ใช้เปิดระบบ — แจ้งเตือนอย่างเดียว ไม่เปลี่ยนสถานะรายการ
    public class PatientRefillAlertBackgroundService : BackgroundService
    {
        private static readonly TimeSpan Interval = TimeSpan.FromMinutes(30);
        private readonly IServiceScopeFactory _scopeFactory;
        private readonly ILogger<PatientRefillAlertBackgroundService> _logger;

        public PatientRefillAlertBackgroundService(
            IServiceScopeFactory scopeFactory,
            ILogger<PatientRefillAlertBackgroundService> logger)
        {
            _scopeFactory = scopeFactory;
            _logger = logger;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            _logger.LogInformation("🚀 ระบบตรวจกำหนดรับเลือดของรายการส่งต่อผู้ป่วยเติมเลือดเริ่มทำงานแล้ว");

            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    using var scope = _scopeFactory.CreateScope();
                    var alertService = scope.ServiceProvider.GetRequiredService<PatientRefillAlertService>();
                    var created = await alertService.CheckPickupDeadlinesAsync(null, stoppingToken);
                    if (created > 0)
                        _logger.LogInformation("Patient refill alert: สร้างการแจ้งเตือน {Count} รายการ", created);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception ex)
                {
                    _logger.LogError(ex, "❌ เกิดข้อผิดพลาดใน PatientRefillAlertBackgroundService");
                }

                try
                {
                    await Task.Delay(Interval, stoppingToken);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
            }
        }
    }
}
