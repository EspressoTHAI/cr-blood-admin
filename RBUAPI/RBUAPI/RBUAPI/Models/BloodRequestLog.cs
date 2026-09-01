using System;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace CrBloodBank.Api.Models
{
    [Table("blood_request_logs")]
    public class BloodRequestLog
    {
        [Key]
        [Column("id")]
        public int Id { get; set; }

        [Column("request_id")]
        public int RequestId { get; set; }

        [Column("user_id")]
        public int UserId { get; set; }

        [Column("hospital_id")]
        public int HospitalId { get; set; }

        [Column("action")]
        public string Action { get; set; } = string.Empty;

        [Column("old_status")]
        public string? OldStatus { get; set; }

        [Column("new_status")]
        public string? NewStatus { get; set; }

        [Column("reason")]
        public string? Reason { get; set; }

        [Column("ip_address")]
        public string? IpAddress { get; set; }

        [Column("created_at")]
        public DateTime CreatedAt { get; set; } = DateTime.Now;
    }
}