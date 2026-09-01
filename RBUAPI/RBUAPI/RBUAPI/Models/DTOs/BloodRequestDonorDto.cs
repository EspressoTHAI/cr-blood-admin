using System;

namespace CrBloodBank.Api.Models.DTOs
{
    public class BloodRequestDonorDto
    {
        public string RelativeName { get; set; } = string.Empty;

        public string? Relationship { get; set; }

        public string? Telephone { get; set; }

        public DateTime? DonationDate { get; set; }

        public string? DonationBagNumber { get; set; }

        public int? DonationHospitalId { get; set; }

        public string? Remark { get; set; }
    }
}