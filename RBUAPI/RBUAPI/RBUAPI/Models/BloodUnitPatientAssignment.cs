using System;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace CrBloodBank.Api.Models
{
    [Table("blood_unit_patient_assignments")]
    public class BloodUnitPatientAssignment
    {
        [Key]
        [Column("id")]
        public int Id { get; set; }

        [Required]
        [Column("blood_unit_id")]
        public int BloodUnitId { get; set; }

        [Column("blood_request_id")]
        public int? BloodRequestId { get; set; }

        [Required]
        [StringLength(50)]
        [Column("hn")]
        public string HN { get; set; } = string.Empty;

        [Required]
        [StringLength(255)]
        [Column("patient_name")]
        public string PatientName { get; set; } = string.Empty;

        [Column("diagnosis")]
        public string? Diagnosis { get; set; }

        [Required]
        [Column("assigned_by")]
        public int AssignedBy { get; set; }

        [Column("assigned_at")]
        public DateTime AssignedAt { get; set; } = DateTime.Now;

        // Navigation Properties
        [ForeignKey(nameof(BloodUnitId))]
        public virtual BloodUnit? BloodUnit { get; set; }

        [ForeignKey(nameof(BloodRequestId))]
        public virtual BloodRequest? BloodRequest { get; set; }
    }
}