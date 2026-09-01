using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace CrBloodBank.Api.Models
{
    [Table("bloodproducts")] // 🛠️ บังคับให้ EF Core วิ่งไปหาตารางชื่อพิมพ์เล็กใน MySQL ตามที่คุณสร้างไว้
    public class BloodProduct
    {
        [Key]
        [Column("product_id")] // แมปเข้ากับฟิลด์ในฐานข้อมูลจริง
        public int Id { get; set; }

        [Required]
        [Column("product_code")]
        public string ProductCode { get; set; }

        [Required]
        [Column("product_name")]
        public string ProductName { get; set; }
    }
}