using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace CrBloodBank.Api.Models
{
    [Table("hospitals")]
    // 📄 ปรับแก้ในไฟล์ Hospital.cs ให้เป็นแบบนี้ครับ
    public class Hospital
    {
        public int id { get; set; }
        public string name { get; set; }
        public string type { get; set; }

        //// ฟิลด์ดั้งเดิมในฐานข้อมูล (รับค่าเป็น int ตรงตาม MySQL)
        //public int min_stock_o { get; set; }
        //public int min_stock_a { get; set; }
        //public int min_stock_b { get; set; }
        //public int min_stock_ab { get; set; }

        //// 🎯 สร้าง Property หลอก (PascalCase) เพื่อให้ตัวแปลหลังบ้านทำงานได้ไม่ระเบิด
        //public int MinStockO => min_stock_o;
        //public int MinStockA => min_stock_a;
        //public int MinStockB => min_stock_b;
        //public int MinStockAb => min_stock_ab;
    }
}