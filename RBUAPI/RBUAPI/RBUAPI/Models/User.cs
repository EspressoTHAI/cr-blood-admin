using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace CrBloodBank.Api.Models // 👈 ปรับ Namespace ให้ตรงกับ Project ของคุณตามปกติครับ
{
    [Table("users")]
    public class User
    {
        [Key]
        [Column("id")]
        public int Id { get; set; }

        [Column("username")]
        public string Username { get; set; } = string.Empty;

        [Column("password_hash")]
        public string PasswordHash { get; set; } = string.Empty;

        [Column("first_name")]
        public string FirstName { get; set; } = string.Empty;

        [Column("last_name")]
        public string LastName { get; set; } = string.Empty;

        [Column("role")]
        public string Role { get; set; } = string.Empty;

        [Column("hospital_id")]
        public int? HospitalId { get; set; }

        [Column("hidden_hospital_ids")]
        public string HiddenHospitalIds { get; set; } = string.Empty;

        // 🌟 [แก้ไข] เติมชื่อคอลัมน์ให้ตรงกับตาราง MySQL จริง เพื่อป้องกัน EF แมปคอลัมน์หลงตำแหน่ง
        [Column("HiddenProductNames")]
        public string? HiddenProductNames { get; set; } = string.Empty;

        // 🌟 ช่องเก็บ Token ของ Oneplatform ประจำตัวเจ้าหน้าที่
        [Column("one_id")]
        public string? OneplatformToken { get; set; }

        // 🌟 สวิตช์ให้เจ้าหน้าที่เปิด-ปิดรับแจ้งเตือน (Default = true)
        [Column("is_receive_alert")]
        public bool IsReceiveAlert { get; set; } = true;

        [Column("national_id")]
        public string? NationId { get; set; }
    }
}