using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace CrBloodBank.Api.Models
{
    [Table("bloodrequests")]
    public class BloodRequest
    {
        [Key]
        [Column("id")]
        public int Id { get; set; }

        [Required]
        [Column("requesting_hospital_id")]
        public int RequestingHospitalId { get; set; }

        // ============================================
        // Sprint 1: Request Type & Patient/Stock Info
        // ============================================

        [Required]
        [StringLength(20)]
        [Column("request_type")]
        public string RequestType { get; set; } = "Patient"; // "Patient" หรือ "Stock"

        [StringLength(200)]
        [Column("patient_name")]
        public string? PatientName { get; set; }

        [StringLength(255)]
        [Column("diagnosis")]
        public string? Diagnosis { get; set; }

        [Column("hb_level")]
        public decimal? HbLevel { get; set; }

        [Column("hct_level")]
        public decimal? HctLevel { get; set; }

        [Column("request_reason")]
        public string? RequestReason { get; set; }

        [Column("allergy_history")]
        public string? AllergyHistory { get; set; }

        // ============================================
        // Existing Base Fields
        // ============================================

        [StringLength(20)]
        [Column("urgency")]
        public string Urgency { get; set; } = "Normal";

        [StringLength(255)]
        [Column("donor_relative_name")]
        public string? DonorRelativeName { get; set; }

        [Column("donation_date")]
        public DateTime? DonationDate { get; set; }

        [StringLength(100)]
        [Column("donation_bag_number")]
        public string? DonationBagNumber { get; set; }

        [Required]
        [StringLength(5)]
        [Column("blood_type")]
        public string BloodType { get; set; } = "O";

        [StringLength(50)]
        [Column("product_code")]
        public string? productCode { get; set; }

        [Required]
        [Column("amount")]
        public int Amount { get; set; }

        // Status strictly locked to Blueprint (ข้อ 6)
        [StringLength(50)]
        [Column("Status")]
        public string? Status { get; set; } = "Submitted";

        [Column("pickup_deadline")]
        public DateTime? PickupDeadline { get; set; }

        [Column("rejection_reason")]
        public string? RejectionReason { get; set; }

        [Column("created_at")]
        public DateTime? CreatedAt { get; set; } = DateTime.Now;

        // ============================================
        // Sprint 1: Workflow & Outstanding Fields
        // ============================================

        [Column("acknowledged_date")]
        public DateTime? AcknowledgedDate { get; set; }

        [Column("acknowledged_by")]
        public int? AcknowledgedBy { get; set; }

        [Column("cancel_reason")]
        public string? CancelReason { get; set; }

        [Column("cancelled_date")]
        public DateTime? CancelledDate { get; set; }

        [Column("approved_quantity")]
        public int? ApprovedQuantity { get; set; }

        [Column("outstanding_quantity")]
        public int? OutstandingQuantity { get; set; }

        [Column("outstanding_remark")]
        public string? OutstandingRemark { get; set; }

        [Column("pickup_date")]
        public DateTime? PickupDate { get; set; }

        // ============================================
        // Navigation Properties
        // ============================================

        [ForeignKey(nameof(RequestingHospitalId))]
        public virtual Hospital? RequestingHospital { get; set; }

        [InverseProperty(nameof(BloodRequestDonor.BloodRequest))]
        public virtual ICollection<BloodRequestDonor> Donors { get; set; }
            = new List<BloodRequestDonor>();
    }
}