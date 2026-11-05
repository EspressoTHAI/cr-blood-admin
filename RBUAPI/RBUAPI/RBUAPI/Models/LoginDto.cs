public class LoginDto
{
    public string Username { get; set; } = string.Empty;
    public string Password { get; set; } = string.Empty;

    // Token ชั่วคราวที่ได้หลัง Provider Authentication สำเร็จ
    // ใช้เป็นหลักฐานว่าผ่านการยืนยันตัวตนชั้นที่ 1 แล้ว
    public string VerificationId { get; set; } = string.Empty;
}
