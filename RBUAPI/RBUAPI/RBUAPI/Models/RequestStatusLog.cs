using System;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace RBUAPI.Models
{
    [Table("request_status_logs")]
    public class RequestStatusLog
    {
        [Key]
        [Column("id")]
        public int Id { get; set; }

        [Required]
        [Column("request_id")]
        public int RequestId { get; set; }

        [Required]
        [Column("status")]
        [StringLength(50)]
        public string Status { get; set; } = string.Empty;

        [Column("description")]
        [StringLength(500)]
        public string? Description { get; set; }

        [Column("action_by_user_id")]
        [StringLength(100)]
        public string? ActionByUserId { get; set; }

        [Column("action_by_name")]
        [StringLength(200)]
        public string? ActionByName { get; set; }

        [Column("created_at")]
        public DateTime CreatedAt { get; set; } = DateTime.Now;
    }
}