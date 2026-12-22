using BloodBankSystem.Models;
using CrBloodBank.Api.Models;
using Microsoft.EntityFrameworkCore;
using RBUAPI.Models;

namespace CrBloodBank.Api.Data
{
    public class AppDbContext : DbContext
    {
        public AppDbContext(DbContextOptions<AppDbContext> options)
            : base(options)
        {
        }

        // ============================
        // User & Hospital
        // ============================
        public DbSet<User> Users { get; set; }
        public DbSet<Hospital> Hospitals { get; set; }

        // ============================
        // Blood Request
        // ============================
        public DbSet<BloodRequest> BloodRequests { get; set; }
        public DbSet<BloodRequestDonor> BloodRequestDonors { get; set; }

        // ============================
        // Notification (Sprint 1 Add)
        // ============================
        public DbSet<Notification> Notifications { get; set; }
        public DbSet<PushSubscriptionEntity> PushSubscriptions { get; set; }

        // ============================
        // Blood Inventory
        // ============================
        public DbSet<BloodUnit> BloodUnits { get; set; }
        public DbSet<BloodUnitHistory> BloodUnitHistories { get; set; }
        public DbSet<BloodProduct> BloodProducts { get; set; }
        public DbSet<BloodExchangePost> BloodExchangePosts { get; set; }
        public DbSet<HospitalMinStock> HospitalMinStocks { get; set; }
        // 🎯 2. เพิ่มบรรทัดนี้ลงไปเพื่อลงทะเบียน DbSet สำหรับ Timeline Logs
        public DbSet<RequestStatusLog> RequestStatusLogs { get; set; }

        // แหล่งที่มาของโลหิต + ประวัติยอดคลังแบบนับจำนวน (Scripts/002_create_blood_sources.sql)
        public DbSet<BloodSource> BloodSources { get; set; }
        public DbSet<HospitalBloodSource> HospitalBloodSources { get; set; }
        public DbSet<HospitalStockMovement> HospitalStockMovements { get; set; }

        // ============================
        // Patient Refill
        // ============================
        public DbSet<RBUAPI.Models.PatientRefill> PatientRefills { get; set; }
        // ข้อมูลเพิ่มเติมของรายการเติมเลือด (Scripts/003_create_patient_refill_details.sql)
        public DbSet<RBUAPI.Models.PatientRefillDetail> PatientRefillDetails { get; set; }

        // ============================
        // Login 2 ขั้น: PIN + ตัวนับรหัสผิด + ประวัติ (Scripts/004_create_auth_pins.sql)
        // ============================
        public DbSet<AuthUserPin> AuthUserPins { get; set; }
        public DbSet<AuthLoginAudit> AuthLoginAudits { get; set; }

        protected override void OnModelCreating(ModelBuilder modelBuilder)
        {
            base.OnModelCreating(modelBuilder);

            // -----------------------------
            // Table Mapping
            // -----------------------------
            modelBuilder.Entity<RBUAPI.Models.PatientRefill>()
                .ToTable("patientrefills");

            modelBuilder.Entity<BloodRequest>()
                .ToTable("bloodrequests");

            modelBuilder.Entity<BloodRequestDonor>()
                .ToTable("blood_request_donors");

            modelBuilder.Entity<Notification>()
                .ToTable("notifications");

            modelBuilder.Entity<PushSubscriptionEntity>()
                .ToTable("push_subscriptions");

            modelBuilder.Entity<PushSubscriptionEntity>()
                .HasIndex(x => new { x.UserId, x.Endpoint })
                .IsUnique();

            // -----------------------------
            // Relationships
            // -----------------------------
            modelBuilder.Entity<BloodRequest>()
                .HasMany(r => r.Donors)
                .WithOne(d => d.BloodRequest)
                .HasForeignKey(d => d.BloodRequestId)
                .OnDelete(DeleteBehavior.Cascade);
        }
        // 🌟 เพิ่ม 2 บรรทัดนี้เข้าไปครับ
        public DbSet<BloodRequestReadLog> BloodRequestReadLogs { get; set; }
        public DbSet<BloodRequestLog> BloodRequestLogs { get; set; }
    }
}