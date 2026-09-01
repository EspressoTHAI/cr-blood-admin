using System;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace CrBloodBank.Api.Models
{
    [Table("notifications")]
    public class Notification
    {
        [Key]
        [Column("id")]
        public int Id { get; set; }

        [Column("user_id")]
        public int? UserId { get; set; }

        [Required]
        [StringLength(150)]
        [Column("title")]
        public string Title { get; set; } = string.Empty;

        [Required]
        [Column("message")]
        public string Message { get; set; } = string.Empty;

        [Required]
        [StringLength(50)]
        [Column("type")]
        public string Type { get; set; } = string.Empty;

        [StringLength(50)]
        [Column("reference_type")]
        public string? ReferenceType { get; set; }

        [Column("reference_id")]
        public int? ReferenceId { get; set; }

        [Required]
        [Column("is_read")]
        public bool IsRead { get; set; } = false;

        [Column("created_at")]
        public DateTime? CreatedAt { get; set; } = DateTime.Now;

        [Column("read_at")]
        public DateTime? ReadAt { get; set; }

        // [NotMapped] เพื่อให้ยังเรียกใช้ BloodRequestId ผ่านโค้ดเดิมได้ โดย Map ไปเก็บที่ reference_id แทนอัตโนมัติ
        [NotMapped]
        public int? BloodRequestId
        {
            get => ReferenceId;
            set => ReferenceId = value;
        }

        [ForeignKey(nameof(ReferenceId))]
        public virtual BloodRequest? BloodRequest { get; set; }
    }
}