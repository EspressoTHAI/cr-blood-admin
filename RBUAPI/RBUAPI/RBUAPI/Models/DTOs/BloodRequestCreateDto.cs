using System.Collections.Generic;

namespace CrBloodBank.Api.Models.DTOs
{
    public class BloodRequestCreateDto
    {
        public int RequestingHospitalId { get; set; }

        public string PatientName { get; set; } = string.Empty;

        public string Diagnosis { get; set; } = string.Empty;

        public decimal HbLevel { get; set; }

        public decimal HctLevel { get; set; }

        public string Urgency { get; set; } = "Normal";

        public string BloodType { get; set; } = "O";

        public string? ProductCode { get; set; }

        public int Amount { get; set; }

        public List<BloodRequestDonorDto> Donors { get; set; } = new();
    }
}