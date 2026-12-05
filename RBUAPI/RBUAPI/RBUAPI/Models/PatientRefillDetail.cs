using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace RBUAPI.Models
{
    // ข้อมูลเพิ่มเติมของรายการส่งต่อผู้ป่วยเติมเลือด (1:1 กับ patientrefills)
    // สร้างจาก Scripts/003_create_patient_refill_details.sql — ถ้ายังไม่ได้รัน ระบบทำงานแบบเดิม
    [Table("patient_refill_details")]
    public class PatientRefillDetail
    {
        [Key]
        [DatabaseGenerated(DatabaseGeneratedOption.None)]
        [Column("refill_id")]
        public int RefillId { get; set; }

        [Column("patient_phone")]
        public string? PatientPhone { get; set; }

        [Column("planned_pickup_date")]
        public DateTime? PlannedPickupDate { get; set; }

        [Column("pickup_out_of_range")]
        public bool PickupOutOfRange { get; set; }

        [Column("acknowledged_by_user_id")]
        public int? AcknowledgedByUserId { get; set; }

        [Column("acknowledged_by_name")]
        public string? AcknowledgedByName { get; set; }

        [Column("acknowledged_at")]
        public DateTime? AcknowledgedAt { get; set; }

        [Column("created_at")]
        public DateTime CreatedAt { get; set; } = DateTime.Now;
    }
}
