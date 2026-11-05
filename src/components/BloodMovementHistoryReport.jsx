import { useCallback, useEffect, useState } from "react";
import * as XLSX from "xlsx";
import { apiFetch } from "../api/apiClient";

const dateInput = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const dateTime = (value) => value ? new Date(value).toLocaleString("th-TH") : "-";

export default function BloodMovementHistoryReport({ apiBaseUrl, currentUser }) {
  const role = String(currentUser?.role || currentUser?.Role || "").toUpperCase();
  const isHubAdmin = role === "HUB_ADMIN";
  const ownHospitalId = currentUser?.hospitalId || currentUser?.hospital_id || currentUser?.HospitalId;
  const [filters, setFilters] = useState(() => {
    const today = new Date();
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    return { startDate: dateInput(monthStart), endDate: dateInput(today), bloodGroup: "", productCode: "", hospitalId: isHubAdmin ? "" : String(ownHospitalId || "") };
  });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      Object.entries(filters).forEach(([key, value]) => { if (value) params.set(key, value); });
      const response = await apiFetch(`${apiBaseUrl}/api/BloodBank/reports/blood-movement-history?${params}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body.success) throw new Error(body.message || body.error || `HTTP ${response.status}`);
      setData(body);
    } catch (e) {
      setError(e.message || "โหลดรายงานไม่สำเร็จ");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [apiBaseUrl, filters]);

  useEffect(() => {
    async function refresh() { await load(); }
    void refresh();
  }, [load]);

  const exportExcel = () => {
    if (!data) return;
    const rows = data.items.map((item) => ({
      "วันเวลา": dateTime(item.createdAt),
      "ประเภทเหตุการณ์": item.actionType,
      "เลขประวัติ": item.historyId,
      "หมายเลขถุง": item.bagNumber,
      "หมู่เลือด": item.bloodGroup,
      "ผลิตภัณฑ์": item.productCode || "-",
      "โรงพยาบาลที่บันทึกเหตุการณ์": item.locationHospitalName,
      "โรงพยาบาลต้นทาง": item.sourceHospitalName || "ไม่ระบุในประวัติ",
      "โรงพยาบาลปลายทาง": item.destinationHospitalName || "ไม่ระบุในประวัติ",
      "ผู้ดำเนินการ": item.operatorName || "ไม่ระบุในประวัติ",
      "สถานะเดิม": item.oldStatus || "-",
      "สถานะใหม่": item.newStatus || "-",
      "หมายเหตุ": item.remarks || "",
    }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(rows), "ประวัติการเคลื่อนไหว");
    XLSX.writeFile(workbook, `รายงานประวัติการเคลื่อนไหวเลือด_${filters.startDate}_${filters.endDate}.xlsx`);
  };

  const updateFilter = (key, value) => setFilters((current) => ({ ...current, [key]: value }));
  const items = data?.items || [];

  return (
    <div style={{ display: "grid", gap: 14, minWidth: 0 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "end", gap: 10 }}>
        <label style={{ display: "grid", gap: 5, fontSize: 12, color: "#475569", fontWeight: 600 }}>ตั้งแต่
          <input type="date" value={filters.startDate} onChange={(event) => updateFilter("startDate", event.target.value)} style={{ padding: 9, border: "1px solid #cbd5e1", borderRadius: 7 }} />
        </label>
        <label style={{ display: "grid", gap: 5, fontSize: 12, color: "#475569", fontWeight: 600 }}>ถึง
          <input type="date" value={filters.endDate} onChange={(event) => updateFilter("endDate", event.target.value)} style={{ padding: 9, border: "1px solid #cbd5e1", borderRadius: 7 }} />
        </label>
        <label style={{ display: "grid", gap: 5, fontSize: 12, color: "#475569", fontWeight: 600 }}>หมู่เลือด
          <select value={filters.bloodGroup} onChange={(event) => updateFilter("bloodGroup", event.target.value)} style={{ padding: 9, border: "1px solid #cbd5e1", borderRadius: 7 }}>
            <option value="">ทั้งหมด</option><option value="O">O</option><option value="A">A</option><option value="B">B</option><option value="AB">AB</option>
          </select>
        </label>
        <label style={{ display: "grid", gap: 5, fontSize: 12, color: "#475569", fontWeight: 600 }}>รหัสผลิตภัณฑ์
          <input value={filters.productCode} onChange={(event) => updateFilter("productCode", event.target.value)} placeholder="ค้นหาตาม product_code" style={{ width: 170, padding: 9, border: "1px solid #cbd5e1", borderRadius: 7 }} />
        </label>
        {isHubAdmin && <label style={{ display: "grid", gap: 5, fontSize: 12, color: "#475569", fontWeight: 600 }}>โรงพยาบาลที่บันทึกเหตุการณ์
          <select value={filters.hospitalId} onChange={(event) => updateFilter("hospitalId", event.target.value)} style={{ minWidth: 190, padding: 9, border: "1px solid #cbd5e1", borderRadius: 7 }}>
            <option value="">ทุกโรงพยาบาล</option>
            {(data?.hospitals || []).map((hospital) => <option key={hospital.id} value={hospital.id}>{hospital.name}</option>)}
          </select>
        </label>}
        <button type="button" onClick={load} disabled={loading} style={{ padding: "9px 14px", border: 0, borderRadius: 7, background: "#1d4ed8", color: "white", cursor: loading ? "wait" : "pointer" }}>{loading ? "กำลังโหลด…" : "ค้นหารายงาน"}</button>
        <button type="button" onClick={exportExcel} disabled={!data || items.length === 0} style={{ padding: "9px 14px", border: "1px solid #16a34a", borderRadius: 7, background: "#dcfce7", color: "#166534", cursor: data && items.length ? "pointer" : "not-allowed" }}>ส่งออก Excel</button>
      </div>

      <div role="note" style={{ padding: 12, borderRadius: 8, background: "#fffbeb", color: "#92400e", fontSize: 12, lineHeight: 1.6 }}>
        ประวัติที่มีอยู่บันทึกโรงพยาบาลที่เกิดเหตุการณ์ แต่ไม่มี field ต้นทาง/ปลายทางโดยตรง รายงานจึงใช้เลขประวัติเป็นเลขอ้างอิง แสดงต้นทาง/ปลายทางเป็น “ไม่ระบุในประวัติ” และแสดงหมายเหตุจาก record จริง โดยไม่อนุมานข้อมูลที่ไม่มี
      </div>
      {error && <div role="alert" style={{ padding: 12, borderRadius: 8, background: "#fef2f2", color: "#991b1b" }}>{error}</div>}

      <div style={{ overflowX: "auto", border: "1px solid #e2e8f0", borderRadius: 8 }}>
        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 1250, fontSize: 12 }}>
          <thead><tr style={{ textAlign: "left", background: "#f1f5f9" }}>
            {["วันเวลา", "ประเภทเหตุการณ์", "เลขประวัติ", "หมายเลขถุง", "หมู่เลือด", "ผลิตภัณฑ์", "โรงพยาบาลที่บันทึก", "ต้นทาง", "ปลายทาง", "ผู้ดำเนินการ", "สถานะเดิม → ใหม่", "หมายเหตุจากประวัติ"].map((label) => <th key={label} style={{ padding: 9, whiteSpace: "nowrap" }}>{label}</th>)}
          </tr></thead>
          <tbody>
            {!loading && items.length === 0 && <tr><td colSpan={12} style={{ padding: 24, textAlign: "center", color: "#64748b" }}>{error ? "ไม่สามารถโหลดข้อมูลได้" : "ไม่พบประวัติในช่วงและตัวกรองที่เลือก"}</td></tr>}
            {items.map((item) => <tr key={item.historyId} style={{ borderTop: "1px solid #e2e8f0" }}>
              <td style={{ padding: 9, whiteSpace: "nowrap" }}>{dateTime(item.createdAt)}</td>
              <td style={{ padding: 9 }}>{item.actionType}</td>
              <td style={{ padding: 9 }}>#{item.historyId}</td>
              <td style={{ padding: 9, fontWeight: 600 }}>{item.bagNumber}</td>
              <td style={{ padding: 9 }}>{item.bloodGroup}</td>
              <td style={{ padding: 9 }}>{item.productCode || "-"}</td>
              <td style={{ padding: 9 }}>{item.locationHospitalName}</td>
              <td style={{ padding: 9 }}>{item.sourceHospitalName || "ไม่ระบุในประวัติ"}</td>
              <td style={{ padding: 9 }}>{item.destinationHospitalName || "ไม่ระบุในประวัติ"}</td>
              <td style={{ padding: 9 }}>{item.operatorName || "ไม่ระบุในประวัติ"}</td>
              <td style={{ padding: 9, whiteSpace: "nowrap" }}>{item.oldStatus || "-"} → {item.newStatus || "-"}</td>
              <td style={{ padding: 9, minWidth: 220, maxWidth: 360, whiteSpace: "normal" }}>{item.remarks || "ไม่มีหมายเหตุในประวัติ"}</td>
            </tr>)}
          </tbody>
        </table>
      </div>
      {items.length > 0 && <div style={{ color: "#64748b", fontSize: 12 }}>พบ {items.length.toLocaleString("th-TH")} เหตุการณ์ · รายการต่อแถวอ้างอิง BloodUnitHistory หนึ่ง record</div>}
    </div>
  );
}
