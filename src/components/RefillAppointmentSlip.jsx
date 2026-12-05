import { formatPhone, formatThaiDate } from "./refillStage";

// ใบนัดผู้ป่วย (HUB พิมพ์ให้ผู้ป่วยนำไปยื่นที่ รพ.ปลายทางตามวันนัด)
// แสดงเฉพาะข้อมูลทั่วไป + เบอร์โทร ไม่มีหมายเลขถุงเลือด / ช่วงวันที่รับเลือดของ รพ.
// แสดงผลภายใน #printable-refill-doc (ใช้กติกา @media print เดิมของหน้า)

const FULL_DATE = { weekday: "long", day: "numeric", month: "long", year: "numeric" };

export default function RefillAppointmentSlip({ item, issuedBy, compact = false }) {
  if (!item) return null;
  return (
    <div className={`prf-slip${compact ? " prf-slip-compact" : ""}`}>
      <div className="prf-slip-head">
        <div className="prf-slip-title">ใบนัดผู้ป่วยรับบริการเติมเลือด</div>
        <div className="prf-slip-sub">ระบบสารสนเทศเครือข่ายคลังโลหิต จังหวัดเชียงราย (CRHRBU)</div>
        {item.refillNumber && <div className="prf-slip-no">เลขที่รายการ {item.refillNumber}</div>}
      </div>

      <table className="prf-slip-table">
        <tbody>
          <tr><th>ชื่อ-นามสกุล</th><td><b>{item.patientName}</b></td></tr>
          <tr><th>HN</th><td>{item.hn || "-"}</td></tr>
          <tr><th>เบอร์โทรศัพท์</th><td>{item.patientPhone ? formatPhone(item.patientPhone) : "-"}</td></tr>
          <tr><th>ส่วนประกอบเลือด</th><td>{item.productCode} หมู่ {item.bloodType} จำนวน {item.amount} ถุง</td></tr>
        </tbody>
      </table>

      <div className="prf-slip-appointment">
        <div>
          <span>โรงพยาบาลที่นัดรับบริการ</span>
          <strong>{item.destinationHospitalName}</strong>
        </div>
        <div>
          <span>วันนัด</span>
          <strong>{formatThaiDate(item.appointmentDate, FULL_DATE)}</strong>
        </div>
      </div>

      <ul className="prf-slip-notes">
        <li>กรุณานำใบนัดนี้ไปยื่นที่ <b>{item.destinationHospitalName}</b> ตามวันนัด</li>
        <li>หากไม่สามารถไปตามวันนัดได้ กรุณาติดต่อโรงพยาบาลที่นัดล่วงหน้า</li>
        <li>เจ้าหน้าที่อาจโทรติดต่อเพื่อเลื่อนนัดตามเบอร์โทรศัพท์ข้างต้น</li>
      </ul>

      <div className="prf-slip-foot">
        <div>ออกใบนัดโดย {issuedBy || "เจ้าหน้าที่โรงพยาบาลศูนย์"}</div>
        <div>วันที่ออกใบนัด {new Date().toLocaleDateString("th-TH", { day: "numeric", month: "long", year: "numeric" })}</div>
      </div>
    </div>
  );
}
