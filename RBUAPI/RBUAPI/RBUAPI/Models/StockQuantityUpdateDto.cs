namespace RBUAPI.Models
{
    public class StockQuantityUpdateDto
    {
        public int HospitalId { get; set; }
        public string ProductType { get; set; } = string.Empty;
        public string BloodGroup { get; set; } = string.Empty;
        // เพิ่ม Property Source เพื่อรับค่า 'CENTER' หรือ 'RED_CROSS'
        public string Source { get; set; } = "CENTER";
        public int Quantity { get; set; }
    }
}
