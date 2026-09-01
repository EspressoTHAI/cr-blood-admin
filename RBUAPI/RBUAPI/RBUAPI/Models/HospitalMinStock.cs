using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace CrBloodBank.Api.Models
{
    [Table("hospital_min_stocks")]
    public class HospitalMinStock
    {
        [Key]
        [Column("id")]
        public int Id { get; set; }

        [Column("hospital_id")] // 🔥 ล็อกคอลัมน์ฐานข้อมูลตรงตัว
        public int HospitalId { get; set; }

        [Column("product_code")] // 🔥 ล็อกคอลัมน์ฐานข้อมูลตรงตัว
        public string ProductCode { get; set; }

        [Column("min_o")]
        public int MinO { get; set; }

        [Column("min_a")]
        public int MinA { get; set; }

        [Column("min_b")]
        public int MinB { get; set; }

        [Column("min_ab")]
        public int MinAb { get; set; }

        [Column("limit_o")]
        public int LimitO { get; set; }


        [Column("limit_a")]
        public int LimitA { get; set; }


        [Column("limit_b")]
        public int LimitB { get; set; }

        [Column("limit_ab")]
        public int LimitAb { get; set; }
    }
}