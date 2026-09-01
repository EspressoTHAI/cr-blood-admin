using CrBloodBank.Api;
using CrBloodBank.Api.Data;
using CrBloodBank.Api.Services;
using Microsoft.EntityFrameworkCore;


var builder = WebApplication.CreateBuilder(args);

// 1. ดึง Connection String และกำหนดเวอร์ชัน MySQL ตัวประมวลผล
var connectionString = builder.Configuration.GetConnectionString("DefaultConnection");
builder.Services.AddDbContext<AppDbContext>(options =>
    options.UseMySql(connectionString, ServerVersion.AutoDetect(connectionString)));

builder.Services.AddControllers();
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen();

// ตั้งค่าเปิดรับสัญญาน CORS ให้โปรเจกต์ React ฝั่งหน้าบ้านติดต่อได้
builder.Services.AddCors(options => {
    options.AddPolicy("AllowReactApp",
        policy => policy.AllowAnyOrigin().AllowAnyMethod().AllowAnyHeader());
});
// เพิ่มการลงทะเบียนสองตัวนี้ลงไป (โดยไม่ต้องห่วงเรื่อง missing namespace ซ้อนโฟลเดอร์)
builder.Services.AddHttpClient<IOneplatformService, OneplatformService>();
builder.Services.AddHostedService<BloodAlertBackgroundService>();
builder.Services.AddHostedService<PickupDeadlineBackgroundService>();
var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseCors("AllowReactApp");
app.UseAuthorization();
app.MapControllers();

app.Run();