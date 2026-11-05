using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace CrBloodBank.Api.Models
{
    [Table("users")]
    public class User
    {
        [Key] [Column("id")] public int Id { get; set; }
        [Column("username")] public string Username { get; set; } = string.Empty;
        [Column("password_hash")] public string PasswordHash { get; set; } = string.Empty;
        [Column("first_name")] public string FirstName { get; set; } = string.Empty;
        [Column("last_name")] public string LastName { get; set; } = string.Empty;
        [Column("role")] public string Role { get; set; } = string.Empty;
        [Column("hospital_id")] public int? HospitalId { get; set; }
        [Column("hidden_hospital_ids")] public string HiddenHospitalIds { get; set; } = string.Empty;
        [Column("HiddenProductNames")] public string? HiddenProductNames { get; set; } = string.Empty;
        [Column("one_id")] public string? OneplatformToken { get; set; }
        [Column("is_receive_alert")] public bool IsReceiveAlert { get; set; } = true;
        [Column("national_id")] public string? NationId { get; set; }

        // Provider Authentication identity
        [Column("provider_id")] public string? ProviderId { get; set; }
        [Column("provider_account_id")] public string? ProviderAccountId { get; set; }
        [Column("provider_hash_cid")] public string? ProviderHashCid { get; set; }
        [Column("auth_provider")] public string? AuthProvider { get; set; }
        [Column("approval_status")] public string ApprovalStatus { get; set; } = "Approved";
        [Column("provider_position")] public string? ProviderPosition { get; set; }
        [Column("provider_email")] public string? ProviderEmail { get; set; }
        [Column("provider_hcode")] public string? ProviderHcode { get; set; }
    }
}
