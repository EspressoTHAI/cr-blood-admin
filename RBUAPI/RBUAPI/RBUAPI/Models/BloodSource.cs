using System;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace CrBloodBank.Api.Models
{
    // ทะเบียนแหล่งที่มาของโลหิต (Scripts/002_create_blood_sources.sql)
    [Table("blood_sources")]
    public class BloodSource
    {
        [Key]
        [Column("id")]
        public int Id { get; set; }

        [Required]
        [Column("code")]
        [StringLength(20)]
        public string Code { get; set; } = string.Empty;

        [Required]
        [Column("name_th")]
        [StringLength(150)]
        public string NameTh { get; set; } = string.Empty;

        [Required]
        [Column("source_type")]
        [StringLength(30)]
        public string SourceType { get; set; } = "OTHER";

        [Column("is_active")]
        public bool IsActive { get; set; } = true;

        [Column("created_by")]
        public int? CreatedBy { get; set; }

        [Column("created_at")]
        public DateTime CreatedAt { get; set; } = DateTime.Now;

        [Column("updated_at")]
        public DateTime? UpdatedAt { get; set; }
    }

    // แหล่งที่แต่ละโรงพยาบาลเลือกให้แสดง
    [Table("hospital_blood_sources")]
    public class HospitalBloodSource
    {
        [Key]
        [Column("id")]
        public int Id { get; set; }

        [Column("hospital_id")]
        public int HospitalId { get; set; }

        [Required]
        [Column("source_code")]
        [StringLength(20)]
        public string SourceCode { get; set; } = string.Empty;

        [Column("created_by")]
        public int? CreatedBy { get; set; }

        [Column("created_at")]
        public DateTime CreatedAt { get; set; } = DateTime.Now;
    }

    // ประวัติการเปลี่ยนยอดคลังแบบนับจำนวน
    [Table("hospital_stock_movements")]
    public class HospitalStockMovement
    {
        [Key]
        [Column("id")]
        public long Id { get; set; }

        [Column("hospital_id")]
        public int HospitalId { get; set; }

        [Column("product_type")]
        [StringLength(50)]
        public string ProductType { get; set; } = string.Empty;

        [Column("blood_group")]
        [StringLength(10)]
        public string BloodGroup { get; set; } = string.Empty;

        [Column("source")]
        [StringLength(20)]
        public string Source { get; set; } = string.Empty;

        [Column("qty_before")]
        public int QtyBefore { get; set; }

        [Column("qty_after")]
        public int QtyAfter { get; set; }

        [Column("delta")]
        public int Delta { get; set; }

        [Column("action")]
        [StringLength(30)]
        public string Action { get; set; } = string.Empty;

        [Column("user_id")]
        public int? UserId { get; set; }

        [Column("created_at")]
        public DateTime CreatedAt { get; set; } = DateTime.Now;
    }
}
