using CrBloodBank.Api;
using CrBloodBank.Api.Data;
using CrBloodBank.Api.Services;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi.Models;
using System.Text;

var builder = WebApplication.CreateBuilder(args);

// ============================================================
// Database
// ============================================================
var connectionString = builder.Configuration.GetConnectionString("DefaultConnection");

if (string.IsNullOrWhiteSpace(connectionString))
{
    throw new InvalidOperationException(
        "ไม่พบ ConnectionStrings:DefaultConnection ใน Configuration");
}

builder.Services.AddDbContext<AppDbContext>(options =>
    options.UseMySql(
        connectionString,
        ServerVersion.AutoDetect(connectionString)));

builder.Services.AddControllers();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(options =>
{
    options.AddSecurityDefinition("Bearer", new OpenApiSecurityScheme
    {
        Name = "Authorization",
        Type = SecuritySchemeType.Http,
        Scheme = "bearer",
        BearerFormat = "JWT",
        In = ParameterLocation.Header,
        Description = "Enter: Bearer {your JWT token}"
    });

    options.AddSecurityRequirement(new OpenApiSecurityRequirement
    {
        {
            new OpenApiSecurityScheme
            {
                Reference = new OpenApiReference
                {
                    Type = ReferenceType.SecurityScheme,
                    Id = "Bearer"
                }
            },
            Array.Empty<string>()
        }
    });
});

// ============================================================
// CORS
// ============================================================
var allowedOrigins = builder.Configuration
    .GetSection("Cors:AllowedOrigins")
    .Get<string[]>();

if (allowedOrigins == null || allowedOrigins.Length == 0)
{
    throw new InvalidOperationException(
        "ไม่พบการกำหนดค่า Cors:AllowedOrigins ใน Configuration");
}

builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowReactApp", policy =>
    {
        policy
            .WithOrigins(allowedOrigins)
            .AllowAnyMethod()
            .AllowAnyHeader();
    });
});

// ============================================================
// JWT Authentication
// ============================================================
var jwtKey = builder.Configuration["Jwt:Key"];
var jwtIssuer = builder.Configuration["Jwt:Issuer"];
var jwtAudience = builder.Configuration["Jwt:Audience"];

if (string.IsNullOrWhiteSpace(jwtKey) ||
    string.IsNullOrWhiteSpace(jwtIssuer) ||
    string.IsNullOrWhiteSpace(jwtAudience))
{
    throw new InvalidOperationException(
        "JWT configuration ไม่ครบ กรุณาตรวจสอบ Jwt:Key, Jwt:Issuer และ Jwt:Audience");
}

if (Encoding.UTF8.GetByteCount(jwtKey) < 32)
{
    throw new InvalidOperationException(
        "Jwt:Key ต้องมีความยาวอย่างน้อย 32 bytes");
}

var jwtSigningKey = new SymmetricSecurityKey(
    Encoding.UTF8.GetBytes(jwtKey));

builder.Services
    .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.RequireHttpsMetadata = !builder.Environment.IsDevelopment();
        options.SaveToken = false;

        options.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuerSigningKey = true,
            IssuerSigningKey = jwtSigningKey,

            ValidateIssuer = true,
            ValidIssuer = jwtIssuer,

            ValidateAudience = true,
            ValidAudience = jwtAudience,

            ValidateLifetime = true,
            ClockSkew = TimeSpan.FromMinutes(1),

            RequireExpirationTime = true,
            RequireSignedTokens = true
        };
    })
    // ใช้เฉพาะ AgentController (HosXP agent) — ไม่เปลี่ยน scheme เริ่มต้นของระบบ
    .AddScheme<Microsoft.AspNetCore.Authentication.AuthenticationSchemeOptions, CrBloodBank.Api.Services.AgentKeyAuthHandler>(
        CrBloodBank.Api.Services.AgentKeyAuthHandler.SchemeName, null);

builder.Services.AddAuthorization();

// ============================================================
// Services
// ============================================================
//builder.Services.AddHttpClient<IOneplatformService, OneplatformService>();
builder.Services.Configure<VapidOptions>(
    builder.Configuration.GetSection(VapidOptions.SectionName));
builder.Services.AddScoped<IPushNotificationService, PushNotificationService>();
builder.Services.AddHostedService<BloodAlertBackgroundService>();
builder.Services.AddHostedService<PickupDeadlineBackgroundService>();
builder.Services.AddScoped<PatientRefillAlertService>();
builder.Services.AddHostedService<PatientRefillAlertBackgroundService>();
builder.Services.AddHttpClient();
builder.Services.AddMemoryCache();

// ============================================================
// Login 2 ขั้น: ตัวนับรหัสผิด / PIN / ประวัติการเข้าสู่ระบบ
// ============================================================
builder.Services.AddSingleton<AuthSecurityService>();

// ============================================================
// ขั้นที่ 1 ด้วย QR ThaiD (OpenID Connect) — ปิดจนกว่าจะตั้ง ThaiD:Enabled=true และใส่ ClientId/ClientSecret/RedirectUri
// ============================================================
builder.Services.AddHttpClient(ThaiDOidcService.HttpClientName, client =>
{
    client.Timeout = TimeSpan.FromSeconds(15);
});
builder.Services.AddSingleton<ThaiDOidcService>();

// ============================================================
// Forwarded Headers: ให้ RemoteIpAddress เป็น IP จริงของผู้ใช้เมื่อ API อยู่หลัง reverse proxy
// (ใช้กับ rate limit และ auth_login_audit)
// - เชื่อ X-Forwarded-For เฉพาะจาก proxy ที่ระบุใน ForwardedHeaders:KnownProxies (IP)
//   หรือ ForwardedHeaders:KnownNetworks (CIDR เช่น 10.0.0.0/8) + loopback (ค่าเริ่มต้นของ .NET)
// - ไม่ได้ตั้งค่า = ไม่เชื่อ header จากเครื่องอื่น (กันการปลอม IP เพื่อหลบ rate limit)
// - IIS (ASP.NET Core Module) ส่ง IP ผู้ใช้ให้อยู่แล้ว ต้องตั้งเฉพาะกรณีมี proxy อื่นอยู่หน้า IIS/Kestrel
// ============================================================
var forwardedProxies = builder.Configuration
    .GetSection("ForwardedHeaders:KnownProxies")
    .Get<string[]>() ?? Array.Empty<string>();
var forwardedNetworks = builder.Configuration
    .GetSection("ForwardedHeaders:KnownNetworks")
    .Get<string[]>() ?? Array.Empty<string>();

builder.Services.Configure<Microsoft.AspNetCore.Builder.ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedFor;
    options.ForwardLimit = 1;

    foreach (var proxy in forwardedProxies.Where(x => !string.IsNullOrWhiteSpace(x)))
    {
        if (!System.Net.IPAddress.TryParse(proxy.Trim(), out var proxyIp))
        {
            throw new InvalidOperationException(
                $"ForwardedHeaders:KnownProxies มีค่า IP ไม่ถูกต้อง: {proxy}");
        }
        options.KnownProxies.Add(proxyIp);
    }

    foreach (var network in forwardedNetworks.Where(x => !string.IsNullOrWhiteSpace(x)))
    {
        var parts = network.Trim().Split('/');
        if (parts.Length != 2 ||
            !System.Net.IPAddress.TryParse(parts[0], out var prefix) ||
            !int.TryParse(parts[1], out var prefixLength) ||
            prefixLength < 0 ||
            prefixLength > (prefix.AddressFamily == System.Net.Sockets.AddressFamily.InterNetworkV6 ? 128 : 32))
        {
            throw new InvalidOperationException(
                $"ForwardedHeaders:KnownNetworks มีค่า CIDR ไม่ถูกต้อง: {network}");
        }
        options.KnownNetworks.Add(
            new Microsoft.AspNetCore.HttpOverrides.IPNetwork(prefix, prefixLength));
    }
});

// ============================================================
// Rate limit เฉพาะ endpoint เข้าสู่ระบบ (แยกตาม IP)
// ค่าเผื่อไว้สำหรับหลายเครื่องใน รพ. เดียวกันที่ออกเน็ตผ่าน IP เดียว
// การกันเดารหัสรายบุคคลใช้ตัวนับรหัสผิด 5 ครั้งใน AuthSecurityService
// ============================================================
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.OnRejected = async (context, cancellationToken) =>
    {
        context.HttpContext.Response.ContentType = "application/json; charset=utf-8";
        await context.HttpContext.Response.WriteAsJsonAsync(new
        {
            code = "rate_limited",
            message = "มีการเข้าสู่ระบบจากเครือข่ายนี้ถี่เกินไป กรุณารอ 1 นาทีแล้วลองใหม่"
        }, cancellationToken);
    };

    options.AddPolicy("auth", httpContext =>
        System.Threading.RateLimiting.RateLimitPartition.GetFixedWindowLimiter(
            httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new System.Threading.RateLimiting.FixedWindowRateLimiterOptions
            {
                PermitLimit = 30,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            }));

    options.AddPolicy("provider-auth", httpContext =>
        System.Threading.RateLimiting.RateLimitPartition.GetFixedWindowLimiter(
            httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new System.Threading.RateLimiting.FixedWindowRateLimiterOptions
            {
                PermitLimit = 60,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            }));
});

var app = builder.Build();

// ต้องอยู่ก่อน middleware อื่นทั้งหมด เพื่อให้ทุกส่วนเห็น IP จริงของผู้ใช้
app.UseForwardedHeaders();

if (forwardedProxies.Length == 0 && forwardedNetworks.Length == 0)
{
    app.Logger.LogInformation(
        "ForwardedHeaders: ไม่ได้ระบุ KnownProxies/KnownNetworks — เชื่อ X-Forwarded-For จาก loopback เท่านั้น");
}
else
{
    app.Logger.LogInformation(
        "ForwardedHeaders: KnownProxies={Proxies} | KnownNetworks={Networks}",
        string.Join(",", forwardedProxies),
        string.Join(",", forwardedNetworks));
}

// ============================================================
// CORS ต้องมาก่อน LOCAL-DEV Middleware
// ============================================================
app.UseCors("AllowReactApp");

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();

    // ============================================================
    // LOCAL DEVELOPMENT ONLY
    // GET /api/provider-auth/status/LOCAL-DEV
    // ============================================================
    app.Use(async (context, next) =>
    {
        if (HttpMethods.IsGet(context.Request.Method) &&
            context.Request.Path.Equals(
                "/api/provider-auth/status/LOCAL-DEV",
                StringComparison.OrdinalIgnoreCase))
        {
            context.Response.StatusCode = StatusCodes.Status200OK;
            context.Response.ContentType = "application/json; charset=utf-8";

            await context.Response.WriteAsJsonAsync(new
            {
                verified = true,
                isNewUser = false,
                profile = new
                {
                    name_th = "Local Development User",
                    firstname_th = "Local",
                    lastname_th = "Developer"
                }
            });

            return;
        }

        await next();
    });
}

app.UseRateLimiter();

app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();

app.Run();
