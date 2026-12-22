using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace CrBloodBank.Api.Models
{
    // ตารางจาก Scripts/004_create_auth_pins.sql
    [Table("auth_user_pins")]
    public class AuthUserPin
    {
        [Key]
        [DatabaseGenerated(DatabaseGeneratedOption.None)]
        [Column("user_id")] public int UserId { get; set; }
        [Column("pin_hash")] public string? PinHash { get; set; }
        [Column("failed_count")] public int FailedCount { get; set; }
        [Column("locked_until")] public DateTime? LockedUntil { get; set; }
        [Column("updated_at")] public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
    }

    [Table("auth_login_audit")]
    public class AuthLoginAudit
    {
        [Key] [Column("id")] public long Id { get; set; }
        [Column("user_id")] public int? UserId { get; set; }
        [Column("step1_method")] public string? Step1Method { get; set; }
        [Column("step2_method")] public string? Step2Method { get; set; }
        [Column("success")] public bool Success { get; set; }
        [Column("reason")] public string? Reason { get; set; }
        [Column("ip")] public string? Ip { get; set; }
        [Column("user_agent")] public string? UserAgent { get; set; }
        [Column("created_at")] public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    }
}
