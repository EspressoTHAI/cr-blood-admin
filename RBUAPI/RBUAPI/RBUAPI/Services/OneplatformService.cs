using System;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using Microsoft.Extensions.Logging;

namespace CrBloodBank.Api
{
    public interface IOneplatformService
    {
        Task SendToUserAsync(string notUsedToken, string message, string targetOneId);
    }

    public class OneplatformService : IOneplatformService
    {
        private readonly HttpClient _httpClient;
        private readonly ILogger<OneplatformService> _logger;

        // 🌟 1. Bot ID ของคลังเลือด (ที่คุณมีอยู่แล้ว)
        private const string TargetBotId = "Bd5fa084057105a6687eaf7ba7276c791";

        // 🌟 2. นำ Bot Access Token ที่ได้จากหน้าเว็บมาใส่ตรงนี้!
        //private const string BotAccessToken = "A8bce5ca0c5165c17950a0526a01667c977b6c138e13341a68251ad7c5cdb71a3d7cdc13562eb49a0847d7b910b4c6d76";
        private const string BotAccessToken = "";
        public OneplatformService(HttpClient httpClient, ILogger<OneplatformService> logger)
        {
            _httpClient = httpClient;
            _logger = logger;
        }

        public async Task SendToUserAsync(string notUsedToken, string message, string targetOneId)
        {
            if (string.IsNullOrWhiteSpace(message) || string.IsNullOrWhiteSpace(targetOneId)) return;

            try
            {
                var payload = new
                {
                    to = targetOneId.Trim(), // 🎯 หยอดเลข ONE ID (1367621138415400) เป็นเป้าหมาย
                    bot_id = TargetBotId,
                    type = "text",
                    message = message
                };

                var json = JsonSerializer.Serialize(payload);
                using var content = new StringContent(json, Encoding.UTF8, "application/json");

                _httpClient.DefaultRequestHeaders.Clear();

                // 🔑 หัวใจสำคัญที่ทำให้ 401 หายไป: ใช้ Token ของ "บอท" เป็นกุญแจเปิดสิทธิ์
                _httpClient.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", BotAccessToken);

                _logger.LogInformation($"📡 [Oneplatform] กำลังยิงแจ้งเตือนคลังเลือดไปที่ ONE ID: {targetOneId}");

                var response = await _httpClient.PostAsync("https://chat-api.one.th/message/api/v1/push_message", content);
                var responseContent = await response.Content.ReadAsStringAsync();

                if (response.IsSuccessStatusCode)
                {
                    _logger.LogInformation($"✅ ส่งสำเร็จ! ผลตอบกลับ: {responseContent}");
                }
                else
                {
                    _logger.LogWarning($"❌ ส่งไม่สำเร็จ! Status: {response.StatusCode} - ตอบกลับ: {responseContent}");
                }
            }
            catch (Exception ex)
            {
                _logger.LogError($"💥 เกิดข้อผิดพลาด: {ex.Message}");
            }
        }
    }
}