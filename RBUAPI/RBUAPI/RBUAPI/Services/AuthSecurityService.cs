using System.Security.Cryptography;
using CrBloodBank.Api.Data;
using CrBloodBank.Api.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace CrBloodBank.Api.Services
{
    /// <summary>
    /// ความปลอดภัยของการเข้าสู่ระบบขั้นที่ 2 (Password / PIN)
    /// - ตัวนับรหัสผิดใช้ร่วมกันระหว่าง Password และ PIN: ผิด 5 ครั้ง → ล็อก 15 นาที
    /// - PIN เก็บเป็น PBKDF2-SHA256
    /// - ตาราง auth_user_pins / auth_login_audit มาจาก Scripts/004_create_auth_pins.sql
    ///   ถ้ายังไม่ได้รันสคริปต์ ตัวนับรหัสผิดจะเก็บในหน่วยความจำแทน และ PIN ใช้ไม่ได้
    /// ทุกการเข้าถึงฐานข้อมูลใช้ DbContext ของ scope แยก เพื่อไม่ให้ error ของตารางใหม่
    /// ไปกระทบ DbContext หลักของ request
    /// </summary>
    public sealed class AuthSecurityService
    {
        public const int MaxFailedAttempts = 5;
        public static readonly TimeSpan LockDuration = TimeSpan.FromMinutes(15);

        private const int PinIterations = 210_000;
        private const int SaltSize = 16;
        private const int HashSize = 32;

        private readonly IServiceScopeFactory _scopeFactory;
        private readonly IMemoryCache _cache;
        private readonly ILogger<AuthSecurityService> _logger;

        public AuthSecurityService(
            IServiceScopeFactory scopeFactory,
            IMemoryCache cache,
            ILogger<AuthSecurityService> logger)
        {
            _scopeFactory = scopeFactory;
            _cache = cache;
            _logger = logger;
        }

        private sealed class MemoryFailureState
        {
            public int Count { get; set; }
            public DateTime? LockedUntil { get; set; }
        }

        public sealed record FailureResult(bool Locked, int RemainingAttempts, DateTime? LockedUntil);

        private static string MemoryKey(int userId) => $"auth_step2_failures_{userId}";

        // ============================================================
        // ตัวนับรหัสผิด / ล็อก
        // ============================================================
        public async Task<DateTime?> GetLockedUntilAsync(int userId)
        {
            var now = DateTime.UtcNow;
            DateTime? lockedUntil = null;

            try
            {
                using var scope = _scopeFactory.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                lockedUntil = await db.AuthUserPins.AsNoTracking()
                    .Where(x => x.UserId == userId)
                    .Select(x => x.LockedUntil)
                    .FirstOrDefaultAsync();
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "อ่าน auth_user_pins ไม่ได้ (ยังไม่ได้รัน 004_create_auth_pins.sql?) ใช้ตัวนับในหน่วยความจำ");
            }

            if (_cache.TryGetValue<MemoryFailureState>(MemoryKey(userId), out var mem) &&
                mem?.LockedUntil != null &&
                (lockedUntil == null || mem.LockedUntil > lockedUntil))
            {
                lockedUntil = mem.LockedUntil;
            }

            return lockedUntil.HasValue && lockedUntil.Value > now ? lockedUntil : null;
        }

        public async Task<FailureResult> RegisterFailureAsync(int userId)
        {
            var now = DateTime.UtcNow;

            try
            {
                using var scope = _scopeFactory.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var row = await db.AuthUserPins.FirstOrDefaultAsync(x => x.UserId == userId);

                if (row == null)
                {
                    row = new AuthUserPin { UserId = userId, PinHash = null, FailedCount = 0 };
                    db.AuthUserPins.Add(row);
                }

                // ล็อกเดิมหมดอายุแล้ว → เริ่มนับใหม่
                if (row.LockedUntil.HasValue && row.LockedUntil.Value <= now)
                {
                    row.LockedUntil = null;
                    row.FailedCount = 0;
                }

                row.FailedCount += 1;
                if (row.FailedCount >= MaxFailedAttempts)
                {
                    row.LockedUntil = now.Add(LockDuration);
                    row.FailedCount = 0;
                }

                row.UpdatedAt = now;
                await db.SaveChangesAsync();

                return row.LockedUntil.HasValue
                    ? new FailureResult(true, 0, row.LockedUntil)
                    : new FailureResult(false, MaxFailedAttempts - row.FailedCount, null);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "บันทึกตัวนับรหัสผิดลง auth_user_pins ไม่ได้ ใช้ตัวนับในหน่วยความจำ | UserId: {UserId}", userId);
            }

            var state = _cache.GetOrCreate(MemoryKey(userId), entry =>
            {
                entry.SlidingExpiration = TimeSpan.FromHours(1);
                return new MemoryFailureState();
            })!;

            lock (state)
            {
                if (state.LockedUntil.HasValue && state.LockedUntil.Value <= now)
                {
                    state.LockedUntil = null;
                    state.Count = 0;
                }

                state.Count += 1;
                if (state.Count >= MaxFailedAttempts)
                {
                    state.LockedUntil = now.Add(LockDuration);
                    state.Count = 0;
                    return new FailureResult(true, 0, state.LockedUntil);
                }

                return new FailureResult(false, MaxFailedAttempts - state.Count, null);
            }
        }

        public async Task ResetFailuresAsync(int userId)
        {
            _cache.Remove(MemoryKey(userId));

            try
            {
                using var scope = _scopeFactory.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var row = await db.AuthUserPins.FirstOrDefaultAsync(x => x.UserId == userId);
                if (row != null && (row.FailedCount != 0 || row.LockedUntil != null))
                {
                    row.FailedCount = 0;
                    row.LockedUntil = null;
                    row.UpdatedAt = DateTime.UtcNow;
                    await db.SaveChangesAsync();
                }
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "ล้างตัวนับรหัสผิดใน auth_user_pins ไม่ได้ | UserId: {UserId}", userId);
            }
        }

        // ============================================================
        // PIN
        // ============================================================
        /// <summary>null = ตารางยังไม่พร้อม</summary>
        public async Task<bool?> HasPinAsync(int userId)
        {
            try
            {
                using var scope = _scopeFactory.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                return await db.AuthUserPins.AsNoTracking()
                    .AnyAsync(x => x.UserId == userId && x.PinHash != null && x.PinHash != "");
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "อ่าน auth_user_pins ไม่ได้ (ยังไม่ได้รัน 004_create_auth_pins.sql?)");
                return null;
            }
        }

        public async Task<bool> VerifyPinAsync(int userId, string pin)
        {
            string? storedHash;
            try
            {
                using var scope = _scopeFactory.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                storedHash = await db.AuthUserPins.AsNoTracking()
                    .Where(x => x.UserId == userId)
                    .Select(x => x.PinHash)
                    .FirstOrDefaultAsync();
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "อ่าน PIN ไม่ได้ | UserId: {UserId}", userId);
                return false;
            }

            return !string.IsNullOrEmpty(storedHash) && VerifyPinHash(pin, storedHash);
        }

        /// <summary>คืน null เมื่อสำเร็จ หรือข้อความ error</summary>
        public async Task<string?> SetPinAsync(int userId, string pin)
        {
            var validation = ValidatePin(pin);
            if (validation != null) return validation;

            try
            {
                using var scope = _scopeFactory.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var row = await db.AuthUserPins.FirstOrDefaultAsync(x => x.UserId == userId);
                if (row == null)
                {
                    row = new AuthUserPin { UserId = userId };
                    db.AuthUserPins.Add(row);
                }

                row.PinHash = HashPin(pin);
                row.UpdatedAt = DateTime.UtcNow;
                await db.SaveChangesAsync();
                return null;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "บันทึก PIN ไม่สำเร็จ | UserId: {UserId}", userId);
                return "ระบบยังไม่พร้อมใช้งาน PIN กรุณาติดต่อผู้ดูแลระบบ";
            }
        }

        /// <summary>ลบ PIN (คงแถวไว้เพื่อเก็บตัวนับรหัสผิด) — resetLock = ปลดล็อกด้วย (ใช้โดย Admin)</summary>
        public async Task<bool> RemovePinAsync(int userId, bool resetLock)
        {
            if (resetLock) _cache.Remove(MemoryKey(userId));

            try
            {
                using var scope = _scopeFactory.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var row = await db.AuthUserPins.FirstOrDefaultAsync(x => x.UserId == userId);
                if (row == null) return true;

                row.PinHash = null;
                if (resetLock)
                {
                    row.FailedCount = 0;
                    row.LockedUntil = null;
                }
                row.UpdatedAt = DateTime.UtcNow;
                await db.SaveChangesAsync();
                return true;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "ลบ PIN ไม่สำเร็จ | UserId: {UserId}", userId);
                return false;
            }
        }

        public static string? ValidatePin(string? pin)
        {
            if (string.IsNullOrEmpty(pin) || pin.Length != 6 || !pin.All(c => c >= '0' && c <= '9'))
            {
                return "PIN ต้องเป็นตัวเลข 6 หลัก";
            }

            if (IsWeakPin(pin))
            {
                return "PIN นี้เดาง่ายเกินไป (เช่น 123456, 000000, เลขเรียงหรือเลขซ้ำ) กรุณาตั้งใหม่";
            }

            return null;
        }

        private static bool IsWeakPin(string pin)
        {
            // เลขเดียวกันทั้งหมด เช่น 000000, 111111
            if (pin.All(c => c == pin[0])) return true;

            // เลขเรียงขึ้น/ลง เช่น 123456, 234567, 987654, 012345 (รวมวน 890123)
            bool ascending = true, descending = true;
            for (var i = 1; i < pin.Length; i++)
            {
                var diff = (pin[i] - pin[i - 1] + 10) % 10;
                if (diff != 1) ascending = false;
                if (diff != 9) descending = false;
            }
            if (ascending || descending) return true;

            // รูปแบบซ้ำ เช่น 121212, 123123, 112233
            if (pin[..2] == pin[2..4] && pin[2..4] == pin[4..]) return true;
            if (pin[..3] == pin[3..]) return true;
            if (pin[0] == pin[1] && pin[2] == pin[3] && pin[4] == pin[5]) return true;

            return false;
        }

        private static string HashPin(string pin)
        {
            var salt = RandomNumberGenerator.GetBytes(SaltSize);
            var hash = Rfc2898DeriveBytes.Pbkdf2(pin, salt, PinIterations, HashAlgorithmName.SHA256, HashSize);
            return $"pbkdf2-sha256${PinIterations}${Convert.ToBase64String(salt)}${Convert.ToBase64String(hash)}";
        }

        private static bool VerifyPinHash(string pin, string stored)
        {
            try
            {
                var parts = stored.Split('$');
                if (parts.Length != 4 || parts[0] != "pbkdf2-sha256") return false;
                var iterations = int.Parse(parts[1]);
                var salt = Convert.FromBase64String(parts[2]);
                var expected = Convert.FromBase64String(parts[3]);
                var actual = Rfc2898DeriveBytes.Pbkdf2(pin, salt, iterations, HashAlgorithmName.SHA256, expected.Length);
                return CryptographicOperations.FixedTimeEquals(actual, expected);
            }
            catch
            {
                return false;
            }
        }

        // ============================================================
        // ประวัติการเข้าสู่ระบบ
        // ============================================================
        public async Task AuditAsync(
            HttpContext http,
            int? userId,
            string? step1Method,
            string? step2Method,
            bool success,
            string? reason)
        {
            try
            {
                using var scope = _scopeFactory.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var userAgent = http.Request.Headers.UserAgent.ToString();
                db.AuthLoginAudits.Add(new AuthLoginAudit
                {
                    UserId = userId,
                    Step1Method = Truncate(step1Method, 20),
                    Step2Method = Truncate(step2Method, 20),
                    Success = success,
                    Reason = Truncate(reason, 100),
                    Ip = Truncate(http.Connection.RemoteIpAddress?.ToString(), 64),
                    UserAgent = Truncate(userAgent, 255),
                    CreatedAt = DateTime.UtcNow
                });
                await db.SaveChangesAsync();
            }
            catch (Exception ex)
            {
                // ไม่ให้การบันทึกประวัติที่ล้มเหลวทำให้ล็อกอินพัง
                _logger.LogWarning(ex, "บันทึก auth_login_audit ไม่สำเร็จ | UserId: {UserId} | Reason: {Reason}", userId, reason);
            }
        }

        private static string? Truncate(string? value, int max) =>
            string.IsNullOrEmpty(value) ? value : (value.Length <= max ? value : value[..max]);
    }
}
