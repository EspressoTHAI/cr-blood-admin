using System;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

[Table("bloodunits")]
public class BloodUnit
{
    [Key]
    [Column("id")]
    public int Id { get; set; }

    [Column("bag_number")] // ปรับจาก b_id หรือ bag_id เป็น bag_number
    public string BagNumber { get; set; } = string.Empty;

    [Column("blood_type")]
    public string BloodType { get; set; } = string.Empty;

    [Column("expiry_date")]
    public DateTime ExpiryDate { get; set; }

    [Column("status")]
    public string Status { get; set; } = "Available";

    [Column("hospital_id")] // ปรับให้ใช้ชื่อเดียวกันทั้งหมด
    public int HospitalId { get; set; }

    [Column("blood_request_id")] // ฟิลด์ใหม่สำหรับ Tracking การตัดสต็อก
    public int? BloodRequestId { get; set; }

    [Column("product_code")]
    public string? ProductCode { get; set; } // หรือตั้งตามแพทเทิร์นพิมพ์เล็กพิมพ์ใหญ่ในคลาสของพี่

    // 🎯 เพิ่ม Property นี้เพื่อให้บันทึกและอ่านค่า Source(CENTER / RED_CROSS) ได้
        [Column("source")]
        public string Source { get; set; } = "CENTER";
}