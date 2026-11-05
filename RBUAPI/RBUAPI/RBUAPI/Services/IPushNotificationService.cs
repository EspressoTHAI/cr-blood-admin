using CrBloodBank.Api.Models.DTOs;

namespace CrBloodBank.Api.Services
{
    public interface IPushNotificationService
    {
        string GetPublicKey();

        Task SubscribeAsync(
            int userId,
            PushSubscribeRequest request,
            CancellationToken cancellationToken = default);

        Task UnsubscribeAsync(
            int userId,
            string endpoint,
            CancellationToken cancellationToken = default);

        Task<int> SendToUserAsync(
            int userId,
            string title,
            string body,
            string? url = null,
            CancellationToken cancellationToken = default);
    }
}
