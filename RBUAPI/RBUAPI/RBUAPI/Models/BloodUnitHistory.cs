using System;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace CrBloodBank.Api.Models
{
    public class BloodUnitHistory
    {
        [Key]
        public int Id { get; set; }

        public int BloodUnitId { get; set; }
        public string BagNumber { get; set; }

        public int LocationId { get; set; } // เปลี่ยนเป็น int ตาม SQL (อ้างอิง HospitalId)
        public int? UserId { get; set; }     // คนที่ทำรายการ (อนุญาตให้เป็น null ได้)

        public string ActionType { get; set; } // เช่น "Import", "Approve", "Receive", "Transfuse"
        public string? OldStatus { get; set; }
        public string? NewStatus { get; set; }

        public string? PatientId { get; set; }
        public string? Remarks { get; set; }

        public DateTime CreatedAt { get; set; } = DateTime.Now;
    }
}
