import { useState } from "react";
import * as XLSX from "xlsx";
import Icon from "./Icon";
import { apiFetch } from "../api/apiClient";
import "./RelativeDonorReport.css";

// รายงานนี้แสดงเฉพาะตัวเลขรวม ไม่มีข้อมูลรายบุคคลของญาติหรือผู้ป่วย และใช้คำว่า "ลงทะเบียนญาติ" เท่านั้น
const numberFmt = (value) => (Number(value) || 0).toLocaleString("th-TH");
const decimalFmt = (value) => (value == null ? "—" : Number(value).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const percentFmt = (value) => (value == null ? "—" : `${Number(value).toLocaleString("th-TH", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);
// วันที่ YYYY-MM-DD แปลงเป็นเวลาท้องถิ่นเอง; th-TH แสดง พ.ศ. ให้แล้ว ไม่บวก 543 ซ้ำ
const formatLongDate = (value) => {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return "ไม่กำหนด";
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).toLocaleDateString("th-TH", { day: "numeric", month: "long", year: "numeric" });
};
const monthLabel = (year, month) => new Date(year, month - 1, 1).toLocaleDateString("th-TH", { month: "short", year: "numeric" });
const hospitalTypeLabel = (type) => ({ HUB: "HUB", NODE: "NODE", COMMUNITY: "รพช. (COMMUNITY)" }[String(type || "").toUpperCase()] || type || "—");
// ตัวชี้วัด รพช.: "X แห่ง จาก รพช. ในระบบ Y แห่ง · เป้า: อย่างน้อย 2 ใน 5 รพช." (Y = communityHospitalCount, API เก่าใช้ communityHospitalsTotal)
const kpiCountText = (kpi) => `${numberFmt(kpi.communityHospitalsWithDonorRegistration)} แห่ง จาก รพช. ในระบบ ${numberFmt(kpi.communityHospitalCount ?? kpi.communityHospitalsTotal)} แห่ง`;
const KPI_TARGET_TEXT = "เป้า: อย่างน้อย 2 ใน 5 รพช.";
const todayInput = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

function EmptyState({ children }) {
  return <div className="rdr-empty" role="status"><Icon name="emptyInbox" size={30} /><span>{children}</span></div>;
}

function SummaryCard({ icon, label, value, detail }) {
  return (
    <article className="rdr-card">
      <span><Icon name={icon} size={16} />{label}</span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </article>
  );
}

function MonthlyChart({ rows }) {
  const max = Math.max(1, ...rows.flatMap((row) => [row.requestsWithRegistration, row.registeredRelatives]));
  return (
    <div className="rdr-chart" role="img" aria-label="แนวโน้มรายเดือน จำนวนคำขอที่มีการลงทะเบียนญาติ และจำนวนญาติ">
      {rows.map((row) => (
        <div className="rdr-chart-col" key={`${row.year}-${row.month}`}>
          <div className="rdr-chart-bars">
            <i className="rdr-bar-requests" style={{ height: `${(row.requestsWithRegistration / max) * 100}%` }} title={`คำขอที่มีการลงทะเบียน ${numberFmt(row.requestsWithRegistration)}`} />
            <i className="rdr-bar-relatives" style={{ height: `${(row.registeredRelatives / max) * 100}%` }} title={`ญาติที่ลงทะเบียน ${numberFmt(row.registeredRelatives)}`} />
          </div>
          <span>{monthLabel(row.year, row.month)}</span>
        </div>
      ))}
    </div>
  );
}

export default function RelativeDonorReport({ apiBaseUrl, currentUser, hospitals = [] }) {
  const isHubAdmin = String(currentUser?.role || currentUser?.Role || "").toUpperCase() === "HUB_ADMIN";
  const [filters, setFilters] = useState({ startDate: "", endDate: "", hospitalId: "" });
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const updateFilter = (key) => (event) => setFilters((current) => ({ ...current, [key]: event.target.value }));

  const loadReport = async (event) => {
    event?.preventDefault();
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (filters.startDate) params.set("startDate", filters.startDate);
      if (filters.endDate) params.set("endDate", filters.endDate);
      if (isHubAdmin && filters.hospitalId) params.set("hospitalId", filters.hospitalId);
      const response = await apiFetch(`${apiBaseUrl}/api/reports/relative-donors?${params.toString()}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) throw new Error(body?.message || `โหลดรายงานไม่สำเร็จ (HTTP ${response.status})`);
      setReport(body);
    } catch (loadError) {
      setReport(null);
      setError(loadError?.message || "เกิดข้อผิดพลาดในการโหลดรายงาน");
    } finally {
      setLoading(false);
    }
  };

  const summary = report?.summary;
  const kpi = report?.kpi2569;
  const byHospital = report?.byHospital || [];
  const monthly = report?.monthlyTrend || [];
  const statuses = report?.byRelativeStatus || [];
  const limitations = report?.limitations || [];
  const periodText = report ? `${formatLongDate(report.filters?.startDate)} ถึง ${formatLongDate(report.filters?.endDate)}` : "";
  const legacyCount = Number(report?.legacyRelativeNameRequests) || 0;

  const exportExcel = () => {
    if (!report) return;
    const summarySheet = [
      { "รายการ": "คำขอ Patient ทั้งหมด", "ค่า": summary.patientRequests },
      { "รายการ": "คำขอที่มีการลงทะเบียนญาติอย่างน้อย 1 คน", "ค่า": summary.requestsWithRegistration },
      { "รายการ": "ร้อยละคำขอที่มีการลงทะเบียนญาติ", "ค่า": summary.registrationPercent ?? "" },
      { "รายการ": "จำนวนญาติที่ลงทะเบียนทั้งหมด", "ค่า": summary.registeredRelatives },
      { "รายการ": "เฉลี่ยญาติต่อคำขอที่มีการลงทะเบียน", "ค่า": summary.averageRelativesPerRegisteredRequest ?? "" },
      ...(kpi ? [{ "รายการ": "ตัวชี้วัดปี 2569: รพช. ที่มีการลงทะเบียนญาติ", "ค่า": `${kpiCountText(kpi)} · ${KPI_TARGET_TEXT} · ${kpi.passed ? "ผ่านเป้า" : "ยังไม่ผ่านเป้า"}` }] : []),
      { "รายการ": "ช่วงวันที่สร้างคำขอ", "ค่า": periodText },
      ...(legacyCount > 0 ? [{ "รายการ": "คำขอที่มีค่า donor_relative_name เดิม (ไม่นับรวม)", "ค่า": legacyCount }] : []),
    ];
    const hospitalSheet = byHospital.map((row) => ({
      "โรงพยาบาล": row.hospitalName,
      "ประเภท รพ.": hospitalTypeLabel(row.hospitalType),
      "คำขอ Patient": row.patientRequests,
      "คำขอที่มีการลงทะเบียน": row.requestsWithRegistration,
      "ร้อยละ": row.registrationPercent ?? "",
      "จำนวนญาติ": row.registeredRelatives,
    }));
    const monthlySheet = monthly.map((row) => ({
      "เดือน": monthLabel(row.year, row.month),
      "คำขอ Patient": row.patientRequests,
      "คำขอที่มีการลงทะเบียน": row.requestsWithRegistration,
      "จำนวนญาติที่ลงทะเบียน": row.registeredRelatives,
    }));
    const statusSheet = statuses.map((row) => ({ "สถานะของญาติ (ค่าในระบบ)": row.status || "ไม่ระบุ", "จำนวนญาติ": row.relatives }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(summarySheet), "สรุป");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(hospitalSheet.length ? hospitalSheet : [{ "หมายเหตุ": "ไม่มีข้อมูล" }]), "ราย รพ.");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(monthlySheet.length ? monthlySheet : [{ "หมายเหตุ": "ไม่มีข้อมูล" }]), "รายเดือน");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(statusSheet.length ? statusSheet : [{ "หมายเหตุ": "ไม่มีข้อมูล" }]), "สถานะของญาติ");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(limitations.map((line) => ({ "ข้อจำกัดของข้อมูล": line }))), "ข้อจำกัดของข้อมูล");
    XLSX.writeFile(workbook, `relative-donor-registration-${todayInput()}.xlsx`);
  };

  return (
    <section className="rdr-root" aria-label="การลงทะเบียนญาติบริจาคทดแทน">
      <div className="rdr-heading">
        <h2><Icon name="family" size={22} />การลงทะเบียนญาติบริจาคทดแทน</h2>
        <p>จำนวนคำขอเลือดรายผู้ป่วย (Patient) ที่มีการลงทะเบียนญาติ แยกราย รพ. และรายเดือน · แสดงเฉพาะตัวเลขรวม</p>
      </div>

      <form className="rdr-filters" onSubmit={loadReport}>
        <label><span>วันที่สร้างคำขอ ตั้งแต่</span><input type="date" value={filters.startDate} max={filters.endDate || undefined} onChange={updateFilter("startDate")} /></label>
        <label><span>ถึง</span><input type="date" value={filters.endDate} min={filters.startDate || undefined} onChange={updateFilter("endDate")} /></label>
        {isHubAdmin && (
          <label><span>โรงพยาบาล</span>
            <select value={filters.hospitalId} onChange={updateFilter("hospitalId")}>
              <option value="">ทุกโรงพยาบาล</option>
              {hospitals.map((hospital) => <option key={hospital.id} value={hospital.id}>{hospital.name}</option>)}
            </select>
          </label>
        )}
        <button type="submit" disabled={loading}><Icon name="search" size={16} />{loading ? "กำลังโหลด…" : "แสดงรายงาน"}</button>
        <button type="button" className="rdr-secondary" onClick={exportExcel} disabled={!report || loading}><Icon name="document" size={16} />ส่งออก Excel</button>
      </form>

      {error && <div className="rdr-error" role="alert"><Icon name="error" size={18} /><span>{error}</span></div>}
      {!report && !loading && !error && <EmptyState>เลือกช่วงวันที่ แล้วกด “แสดงรายงาน” (ไม่เลือกวันที่ = ข้อมูลทั้งหมด)</EmptyState>}
      {loading && !report && <div className="rdr-loading" role="status">กำลังโหลดรายงาน…</div>}

      {report && (
        <>
          <p className="rdr-scope">ช่วงวันที่สร้างคำขอ: {periodText}</p>

          <div className="rdr-cards">
            <SummaryCard icon="clipboard" label="คำขอ Patient ทั้งหมด" value={`${numberFmt(summary.patientRequests)} ใบ`} detail="สถานะไม่ใช่ Rejected หรือ Cancelled" />
            <SummaryCard icon="family" label="คำขอที่มีการลงทะเบียนญาติ" value={`${numberFmt(summary.requestsWithRegistration)} ใบ`} detail={`${percentFmt(summary.registrationPercent)} ของคำขอ Patient · อย่างน้อย 1 คน`} />
            <SummaryCard icon="users" label="จำนวนญาติที่ลงทะเบียนทั้งหมด" value={`${numberFmt(summary.registeredRelatives)} คน`} />
            <SummaryCard icon="chart" label="เฉลี่ยญาติต่อคำขอที่มีการลงทะเบียน" value={`${decimalFmt(summary.averageRelativesPerRegisteredRequest)} คน`} />
          </div>

          {kpi && (
            <article className="rdr-kpi">
              <div>
                <span className="rdr-kpi-tag">ตัวชี้วัดปี 2569 · ระดับเครือข่าย</span>
                <h3>รพช. ที่มีการลงทะเบียนญาติ {kpiCountText(kpi)} · {KPI_TARGET_TEXT}</h3>
                <small>นับเฉพาะ รพ. ประเภท COMMUNITY ที่มีการลงทะเบียนอย่างน้อย 1 รายการ ทั้งเครือข่าย (ไม่ใช้ตัวกรองโรงพยาบาล)</small>
              </div>
              <span className={`rdr-kpi-status ${kpi.passed ? "rdr-pass" : "rdr-not-pass"}`}><b aria-hidden="true">{kpi.passed ? "✓" : "✕"}</b>{kpi.passed ? "ผ่านเป้า" : "ยังไม่ผ่านเป้า"}</span>
            </article>
          )}

          <section className="rdr-panel" aria-labelledby="rdr-hospital-title">
            <h3 id="rdr-hospital-title"><Icon name="hospital" size={18} />ราย รพ. (เรียงตามร้อยละมากไปน้อย)</h3>
            {byHospital.length === 0 ? <EmptyState>ไม่มีโรงพยาบาลในขอบเขตนี้</EmptyState> : (
              <div className="rdr-table-scroll">
                <table className="rdr-table">
                  <thead><tr><th>ชื่อ รพ.</th><th>ประเภท รพ.</th><th className="rdr-number">คำขอ Patient</th><th className="rdr-number">คำขอที่มีการลงทะเบียน</th><th className="rdr-number">ร้อยละ</th><th className="rdr-number">จำนวนญาติ</th></tr></thead>
                  <tbody>{byHospital.map((row) => (
                    <tr key={row.hospitalId}>
                      <td>{row.hospitalName}</td>
                      <td>{hospitalTypeLabel(row.hospitalType)}</td>
                      <td className="rdr-number">{numberFmt(row.patientRequests)}</td>
                      <td className="rdr-number">{numberFmt(row.requestsWithRegistration)}</td>
                      <td className="rdr-number">{row.patientRequests ? percentFmt(row.registrationPercent) : "— (ไม่มีคำขอ)"}</td>
                      <td className="rdr-number">{numberFmt(row.registeredRelatives)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>

          <section className="rdr-panel" aria-labelledby="rdr-monthly-title">
            <h3 id="rdr-monthly-title"><Icon name="calendar" size={18} />แนวโน้มรายเดือน</h3>
            {monthly.length === 0 ? <EmptyState>ไม่มีคำขอ Patient ในช่วงวันที่ที่เลือก</EmptyState> : (
              <>
                <div className="rdr-legend"><span><i className="rdr-bar-requests" />คำขอที่มีการลงทะเบียน</span><span><i className="rdr-bar-relatives" />จำนวนญาติ</span></div>
                <MonthlyChart rows={monthly} />
                <div className="rdr-table-scroll">
                  <table className="rdr-table">
                    <thead><tr><th>เดือน</th><th className="rdr-number">คำขอ Patient</th><th className="rdr-number">คำขอที่มีการลงทะเบียน</th><th className="rdr-number">จำนวนญาติ</th></tr></thead>
                    <tbody>{monthly.map((row) => (
                      <tr key={`${row.year}-${row.month}`}>
                        <td>{monthLabel(row.year, row.month)}</td>
                        <td className="rdr-number">{numberFmt(row.patientRequests)}</td>
                        <td className="rdr-number">{numberFmt(row.requestsWithRegistration)}</td>
                        <td className="rdr-number">{numberFmt(row.registeredRelatives)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          <section className="rdr-panel" aria-labelledby="rdr-status-title">
            <h3 id="rdr-status-title"><Icon name="note" size={18} />สรุปตามสถานะของญาติ</h3>
            <p className="rdr-help">แสดงค่าในคอลัมน์ status ตามที่บันทึกในระบบ โดยไม่แปลความ</p>
            {statuses.length === 0 ? <EmptyState>ยังไม่มีการลงทะเบียนญาติในช่วงวันที่ที่เลือก</EmptyState> : (
              <div className="rdr-status-list">{statuses.map((row) => (
                <div key={row.status || "none"} className="rdr-status-item"><code>{row.status || "ไม่ระบุ"}</code><strong>{numberFmt(row.relatives)} คน</strong></div>
              ))}</div>
            )}
          </section>

          <section className="rdr-limitations" aria-labelledby="rdr-limit-title">
            <h3 id="rdr-limit-title"><Icon name="warning" size={18} />ข้อจำกัดของข้อมูล</h3>
            <ul>
              {limitations.map((line) => <li key={line}>{line}</li>)}
              {legacyCount > 0 && <li>หมายเหตุแยก: มีคำขอ {numberFmt(legacyCount)} ใบที่มีค่า donor_relative_name เดิม ซึ่งไม่ได้นับรวมในรายงานนี้</li>}
            </ul>
          </section>
        </>
      )}
    </section>
  );
}
