using System;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace BloodBankSystem.Models
{
    public class BloodExchangePost
    {
        [Key]
        public int Id { get; set; }

        [Required]
        [MaxLength(20)]
        public string PostType { get; set; } // "OFFER" (เสนอให้), "REQUEST" (ขอรับด่วน)

        [Required]
        [MaxLength(5)]
        public string BloodGroup { get; set; } // A, B, O, AB

        //[Required]
        //[MaxLength(5)]
        //public string Rh { get; set; } // Positive, Negative

        [MaxLength(50)]
        public string? BagNumber { get; set; } // สำหรับ "OFFER" ต้องระบุหมายเลขถุง

        //public DateTime? ExpiryDate { get; set; } // วันหมดอายุ (ถ้ามี)

        [Required]
        public int SourceHospitalId { get; set; } // รพ. ที่สร้างโพสต์

        public int? TargetHospitalId { get; set; } // รพ. ที่กดรับสิทธิ์ (Matched)

        [Required]
        [MaxLength(20)]
        public string Status { get; set; } = "OPEN"; // "OPEN", "MATCHED", "COMPLETED", "CANCELLED"

        [Required]
        [MaxLength(20)]
        public string UrgencyLevel { get; set; } = "NORMAL"; // "NORMAL", "URGENT", "CRITICAL"

        public string? Note { get; set; } // หมายเหตุเพิ่มเติม

        public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
        public DateTime? MatchedAt { get; set; }
    }
}