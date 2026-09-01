using System;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace CrBloodBank.Api.Models
{
    [Table("blood_request_read_logs")]
    public class BloodRequestReadLog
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

        [Column("read_at")]
        public DateTime ReadAt { get; set; } = DateTime.Now;
    }
}