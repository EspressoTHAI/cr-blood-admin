import { useCallback, useEffect, useState } from "react";
import * as XLSX from "xlsx";
import { apiFetch } from "../api/apiClient";

const fmt = (value) => Number(value || 0).toLocaleString("th-TH");
// API ส่งวันที่เป็น yyyy-MM-dd ตาม culture ของ Server ซึ่งอาจเป็น พ.ศ. อยู่แล้ว (เช่น 2569)
// ถ้าปีมากกว่า 2400 ให้ถือว่าเป็น พ.ศ. แปลงกลับเป็น ค.ศ. ก่อน format ด้วย th-TH เพื่อไม่ให้บวก 543 ซ้ำ (3112)
const parseApiDate = (value) => {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const rawYear = Number(match[1]);
  const year = rawYear > 2400 ? rawYear - 543 : rawYear;
  const date = new Date(year, Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
};
const dateFmt = (value) => {
  const date = parseApiDate(value);
  return date ? date.toLocaleDateString("th-TH") : "-";
};
// ถุงที่ใช้ไปแล้วถือว่าปกติ ไม่ต้องตรวจสอบเรื่องวันหมดอายุ
const USED_STATUSES = ["TRANSFUSED", "USED"];
const isUsedUnit = (item) => USED_STATUSES.includes(String(item?.status || "").trim().toUpperCase());

const categoryLabels = {
  NearExpiry: "ใกล้หมดอายุ · พร้อมใช้",
  Expired: "หมดอายุแล้ว · ยังอยู่ในสถานะพร้อมใช้",
  DestroyedConfirmed: "มีหลักฐานบันทึกว่าทำลายแล้ว",
  RequiresVerification: "เลยวันหมดอายุ · ต้องตรวจสอบ",
  Unavailable: "ไม่พร้อมใช้ · สถานะอื่น",
};

export default function ExpiryMonitoringReport({ apiBaseUrl, currentUser, hospitals = [] }) {
  const role = String(currentUser?.role || currentUser?.Role || "").toUpperCase();
  const isHubAdmin = role === "HUB_ADMIN";
  const ownHospitalId = currentUser?.hospitalId || currentUser?.hospital_id || currentUser?.HospitalId;
  const [hospitalId, setHospitalId] = useState(isHubAdmin ? "" : String(ownHospitalId || ""));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (hospitalId) params.set("hospitalId", hospitalId);
      const response = await apiFetch(`${apiBaseUrl}/api/BloodBank/reports/expiry-monitoring?${params}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.success) throw new Error(body.message || body.error || `HTTP ${response.status}`);
      setData(body);
    } catch (e) {
      setError(e.message || "โหลดรายงานไม่สำเร็จ");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [apiBaseUrl, hospitalId]);

  useEffect(() => {
    async function refresh() {
      await load();
    }
    void refresh();
  }, [load]);

  const allItems = data?.items || [];
  const items = allItems.filter((item) => !isUsedUnit(item));
  const excludedUsedCount = allItems.length - items.length;
  // นับการ์ดสรุปใหม่จากรายการหลังตัดถุงที่ใช้แล้ว (kpi เดิมของ API นับจาก items ชุดเดียวกัน)
  const countCategory = (category) => items.filter((item) => item.category === category).length;
  const counts = {
    nearExpiryCount: countCategory("NearExpiry"),
    expiredCount: countCategory("Expired"),
    destroyedConfirmedCount: countCategory("DestroyedConfirmed"),
    requiresVerificationCount: countCategory("RequiresVerification"),
    unavailableCount: countCategory("Unavailable"),
  };

  const exportExcel = () => {
    if (!data) return;
    const rows = items.map((item) => ({
      "โรงพยาบาล": item.hospitalName,
      "หมายเลขถุง": item.bagNumber,
      "ผลิตภัณฑ์": item.productCode || "-",
      "หมู่เลือด": item.bloodType,
      "วันหมดอายุ": dateFmt(item.expiryDate),
      "เหลือ (วัน)": item.daysUntilExpiry,
      "สถานะปัจจุบัน": item.status,
      "กลุ่มรายงาน": categoryLabels[item.category] || item.category,
    }));
    const workbook = XLSX.utils.book_new();
    if (excludedUsedCount > 0) rows.push({ "โรงพยาบาล": `หมายเหตุ: ตัดถุงที่สถานะ Transfused/Used ออก ${excludedUsedCount} ถุง (ใช้ไปแล้ว ถือว่าปกติ)` });
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), "ติดตามวันหมดอายุ");
    XLSX.writeFile(workbook, `รายงานติดตามวันหมดอายุเลือด_${data.asOfDate}.xlsx`);
  };

  return (
    <div style={{ display: "grid", gap: 14, minWidth: 0 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "end", gap: 10 }}>
        {isHubAdmin && (
          <label style={{ display: "grid", gap: 5, fontSize: 12, color: "#475569", fontWeight: 600 }}>
            โรงพยาบาล
            <select value={hospitalId} onChange={(event) => setHospitalId(event.target.value)} style={{ minWidth: 200, padding: 9, border: "1px solid #cbd5e1", borderRadius: 7 }}>
              <option value="">ทุกโรงพยาบาล</option>
              {hospitals.map((hospital) => {
                const id = hospital.id ?? hospital.HospitalId;
                return <option key={id} value={id}>{hospital.name ?? hospital.HospitalName}</option>;
              })}
            </select>
          </label>
        )}
        <button type="button" onClick={load} disabled={loading} style={{ padding: "9px 14px", border: 0, borderRadius: 7, background: "#1d4ed8", color: "white", cursor: loading ? "wait" : "pointer" }}>
          {loading ? "กำลังโหลด…" : "รีเฟรชรายงาน"}
        </button>
        <button type="button" onClick={exportExcel} disabled={!data || items.length === 0} style={{ padding: "9px 14px", border: "1px solid #16a34a", borderRadius: 7, background: "#dcfce7", color: "#166534", cursor: data && items.length ? "pointer" : "not-allowed" }}>
          ส่งออก Excel
        </button>
        <span style={{ color: "#64748b", fontSize: 12 }}>ข้อมูล ณ {dateFmt(data?.asOfDate)} · เตือนล่วงหน้า {data?.warningDays ?? 7} วัน</span>
      </div>

      {error && <div role="alert" style={{ padding: 12, borderRadius: 8, background: "#fef2f2", color: "#991b1b" }}>{error}</div>}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))", gap: 10 }}>
        {[
          ["ใกล้หมดอายุ · พร้อมใช้", counts.nearExpiryCount, "#fff7ed", "#9a3412"],
          ["หมดอายุแล้ว · ยังพร้อมใช้", counts.expiredCount, "#fef2f2", "#991b1b"],
          ["มีหลักฐานว่าทำลายแล้ว", counts.destroyedConfirmedCount, "#fce7f3", "#9d174d"],
          ["เลยวันหมดอายุ · ต้องตรวจสอบ", counts.requiresVerificationCount, "#fef3c7", "#92400e"],
          ["ไม่พร้อมใช้ · สถานะอื่น", counts.unavailableCount, "#f1f5f9", "#334155"],
        ].map(([label, value, background, color]) => (
          <div key={label} style={{ padding: 14, borderRadius: 9, background, color }}>
            <div style={{ fontSize: 12 }}>{label}</div>
            <strong style={{ display: "block", fontSize: 24, marginTop: 4 }}>{fmt(value)}</strong>
          </div>
        ))}
      </div>

      <div style={{ overflowX: "auto", border: "1px solid #e2e8f0", borderRadius: 8 }}>
        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 780, fontSize: 13 }}>
          <thead><tr style={{ textAlign: "left", background: "#f1f5f9" }}>
            {["โรงพยาบาล", "หมายเลขถุง", "ผลิตภัณฑ์", "หมู่เลือด", "วันหมดอายุ", "เหลือ (วัน)", "สถานะ", "กลุ่ม"].map((label) => <th key={label} style={{ padding: 10, whiteSpace: "nowrap" }}>{label}</th>)}
          </tr></thead>
          <tbody>
            {!loading && items.length === 0 && <tr><td colSpan={8} style={{ padding: 24, textAlign: "center", color: "#64748b" }}>{error ? "ไม่สามารถโหลดข้อมูลได้" : "ไม่พบรายการเลือดที่เข้าเงื่อนไข"}</td></tr>}
            {items.map((item) => <tr key={item.id} style={{ borderTop: "1px solid #e2e8f0" }}>
              <td style={{ padding: 10 }}>{item.hospitalName}</td>
              <td style={{ padding: 10, fontWeight: 600 }}>{item.bagNumber}</td>
              <td style={{ padding: 10 }}>{item.productCode || "-"}</td>
              <td style={{ padding: 10 }}>{item.bloodType}</td>
              <td style={{ padding: 10, whiteSpace: "nowrap" }}>{dateFmt(item.expiryDate)}</td>
              <td style={{ padding: 10 }}>{fmt(item.daysUntilExpiry)}</td>
              <td style={{ padding: 10 }}>{item.status}</td>
              <td style={{ padding: 10 }}>{categoryLabels[item.category] || item.category}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
      <div role="note" style={{ padding: 12, borderRadius: 8, background: "#fffbeb", color: "#92400e", fontSize: 12, lineHeight: 1.7 }}>
        รายงานนี้แยกข้อมูลตามหลักฐานที่มีในระบบ: “หมดอายุแล้ว” หมายถึงวันหมดอายุผ่านไปแต่สถานะยังเป็น Available; “ทำลายแล้ว” นับเฉพาะถุงที่ประวัติระบุการทำลาย/กำจัดอย่างชัดเจน; ส่วนถุงที่เลยวันหมดอายุแต่มีสถานะอื่นจะแสดงเป็น “ต้องตรวจสอบ” ไม่ถือว่าเป็นการสูญเสียโดยอัตโนมัติ ทั้งนี้ข้อมูลที่ไม่มีบันทึกการทำลายไม่สามารถยืนยันได้ว่ามีการทำลายจริงหรือไม่
        <br />วันหมดอายุของถุงบางส่วนเป็นค่าประมาณ (วันอนุมัติจ่าย + 35 วัน) ไม่ใช่วันหมดอายุจริงบนถุง
        {excludedUsedCount > 0 && <><br />หมายเหตุ: ตัดถุงที่สถานะ Transfused หรือ Used ออกจากตารางและการ์ดสรุป {fmt(excludedUsedCount)} ถุง เพราะใช้ไปแล้วถือว่าปกติ</>}
      </div>
    </div>
  );
}
