using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace RBUAPI.Models
{
    [Table("patientrefills")]
    public class PatientRefill
    {
        [Key]
        [Column("id")]
        public int Id { get; set; }

        [Column("refill_number")]
        public string RefillNumber { get; set; } = string.Empty;

        [Column("patient_id_card")]
        public string PatientIdCard { get; set; } = string.Empty;

        [Column("patient_name")]
        public string PatientName { get; set; } = string.Empty;

        [Column("hn")]
        public string? Hn { get; set; }

        [Column("blood_type")]
        public string? BloodType { get; set; }

        [Column("product_code")]
        public string? ProductCode { get; set; }

        [Column("amount")]
        public int Amount { get; set; } = 1;

        [Column("bag_numbers")]
        public string? BagNumbers { get; set; }

        [Column("destination_hospital_id")]
        public int DestinationHospitalId { get; set; }

        [Column("appointment_date")]
        public DateTime AppointmentDate { get; set; }

        [Column("pickup_start_date")]
        public DateTime PickupStartDate { get; set; }

        [Column("pickup_end_date")]
        public DateTime PickupEndDate { get; set; }

        // Status: "Pending" -> "Acknowledged" -> "Dispensed" -> "Transfused"
        [Column("status")]
        public string Status { get; set; } = "Pending";

        [Column("DispensedDate")]
        public DateTime? DispensedDate { get; set; }

        [Column("DispensedBy")]
        public string? DispensedBy { get; set; }

        [Column("TransfusedDate")]
        public DateTime? TransfusedDate { get; set; }

        [Column("TransfusedBy")]
        public string? TransfusedBy { get; set; }

        [Column("created_by")]
        public string? CreatedBy { get; set; }

        [Column("created_at")]
        public DateTime CreatedAt { get; set; } = DateTime.Now;
    }
}