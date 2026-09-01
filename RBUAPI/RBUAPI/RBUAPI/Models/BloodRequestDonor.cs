using System;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace CrBloodBank.Api.Models
{
    [Table("blood_request_donors")]
    public class BloodRequestDonor
    {
        [Key]
        [Column("id")]
        public int Id { get; set; }

        // =====================================================
        // Foreign Key
        // =====================================================

        [Required]
        [Column("blood_request_id")]
        public int BloodRequestId { get; set; }

        // =====================================================
        // Donor Information
        // =====================================================

        [Required]
        [StringLength(255)]
        [Column("relative_name")]
        public string RelativeName { get; set; } = string.Empty;

        [StringLength(100)]
        [Column("relationship")]
        public string? Relationship { get; set; }

        [StringLength(50)]
        [Column("telephone")]
        public string? Telephone { get; set; }

        // =====================================================
        // Donation Information
        // =====================================================

        [Column("donation_date")]
        public DateTime? DonationDate { get; set; }

        [StringLength(100)]
        [Column("donation_bag_number")]
        public string? DonationBagNumber { get; set; }

        [Column("donation_hospital_id")]
        public int? DonationHospitalId { get; set; }

        // =====================================================
        // Workflow
        // =====================================================

        [Required]
        [StringLength(50)]
        [Column("status")]
        public string Status { get; set; } = "Waiting";

        [Column("remark")]
        public string? Remark { get; set; }

        [Required]
        [Column("created_at")]
        public DateTime CreatedAt { get; set; } = DateTime.Now;

        // =====================================================
        // Navigation Property
        // =====================================================

        [ForeignKey(nameof(BloodRequestId))]
        public virtual BloodRequest BloodRequest { get; set; } = null!;
    }
}