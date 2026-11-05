using System.Text.Json.Serialization;

namespace CrBloodBank.Api.Models.DTOs
{
    public class PushSubscribeRequest
    {
        public int? UserId { get; set; }

        [JsonPropertyName("endpoint")]
        public string Endpoint { get; set; } = string.Empty;

        [JsonPropertyName("p256dh")]
        public string? P256dh { get; set; }

        [JsonPropertyName("auth")]
        public string? Auth { get; set; }

        [JsonPropertyName("keys")]
        public PushSubscriptionKeys? Keys { get; set; }

        [JsonPropertyName("deviceInfo")]
        public string? DeviceInfo { get; set; }

        [JsonPropertyName("device_info")]
        public string? DeviceInfoSnake { get; set; }

        public string ResolveP256dh() =>
            FirstNonEmpty(P256dh, Keys?.P256dh);

        public string ResolveAuth() =>
            FirstNonEmpty(Auth, Keys?.Auth);

        public string? ResolveDeviceInfo() =>
            FirstNonEmptyOrNull(DeviceInfo, DeviceInfoSnake);

        private static string FirstNonEmpty(params string?[] values)
        {
            foreach (var value in values)
            {
                if (!string.IsNullOrWhiteSpace(value))
                {
                    return value.Trim();
                }
            }

            return string.Empty;
        }

        private static string? FirstNonEmptyOrNull(params string?[] values)
        {
            var result = FirstNonEmpty(values);
            return string.IsNullOrEmpty(result) ? null : result;
        }
    }

    public class PushSubscriptionKeys
    {
        [JsonPropertyName("p256dh")]
        public string? P256dh { get; set; }

        [JsonPropertyName("auth")]
        public string? Auth { get; set; }
    }

    public class PushUnsubscribeRequest
    {
        public int? UserId { get; set; }

        [JsonPropertyName("endpoint")]
        public string Endpoint { get; set; } = string.Empty;
    }

    public class PushSendTestRequest
    {
        public int? UserId { get; set; }

        public string Title { get; set; } = "CRHRBU";

        public string Body { get; set; } = "ทดสอบ Web Push Notification";

        public string? Url { get; set; }
    }
}
