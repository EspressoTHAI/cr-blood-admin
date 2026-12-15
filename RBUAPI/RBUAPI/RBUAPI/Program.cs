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

var app = builder.Build();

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

app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();

app.Run();
