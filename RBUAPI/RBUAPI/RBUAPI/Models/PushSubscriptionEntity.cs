using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace CrBloodBank.Api.Models
{
    [Table("push_subscriptions")]
    public class PushSubscriptionEntity
    {
        [Key]
        [Column("id")]
        public int Id { get; set; }

        [Column("user_id")]
        public int UserId { get; set; }

        [Required]
        [Column("endpoint")]
        public string Endpoint { get; set; } = string.Empty;

        [Required]
        [StringLength(255)]
        [Column("p256dh")]
        public string P256dh { get; set; } = string.Empty;

        [Required]
        [StringLength(255)]
        [Column("auth")]
        public string Auth { get; set; } = string.Empty;

        [StringLength(255)]
        [Column("device_info")]
        public string? DeviceInfo { get; set; }

        [Column("created_at")]
        public DateTime CreatedAt { get; set; } = DateTime.Now;
    }
}
