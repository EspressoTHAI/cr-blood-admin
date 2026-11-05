import { useState } from "react";
import * as XLSX from "xlsx";
import Icon from "./Icon";
import { apiFetch } from "../api/apiClient";
import "./RelativeDonorReport.css";

// รายงานนี้แสดงเฉพาะตัวเลขรวม ไม่มีชื่อญาติ เบอร์โทร เลขถุงรายคน ชื่อผู้ป่วย หรือการวินิจฉัย (ทั้งหน้าจอและ Excel)
// "ญาติบริจาคทดแทน" = ญาติที่มีเลขถุงหรือวันที่บริจาค; "ลงทะเบียน ยังไม่มีข้อมูลการบริจาค" = ไม่มีทั้งสองค่า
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
const hospitalTypeLabel = (type) => ({ HUB: "รพ.ศูนย์", NODE: "รพ.Node", COMMUNITY: "รพช." }[String(type || "").toUpperCase()] || type || "—");
const KPI_TARGET_TEXT = "เป้า: อย่างน้อย 2 ใน 5 รพ.";
// ตัวชี้วัดระดับเครือข่าย (HUB_ADMIN)
const networkKpiText = (kpi) => `รพ.ในเครือข่ายที่มีญาติบริจาค ${numberFmt(kpi.networkHospitalsWithDonation)} แห่ง จาก ${numberFmt(kpi.networkHospitalCount)} แห่ง (รพช. และ รพ.Node)`;
const countedHospitalsText = (kpi) => (kpi.countedHospitals || []).map((hospital) => `${hospital.hospitalName} (${hospitalTypeLabel(hospital.hospitalType)})`).join(", ");
// ตัวชี้วัดของ รพ. เดียว (ผู้ใช้ที่ไม่ใช่ HUB_ADMIN)
const ownHospitalKpiText = (kpi) => (kpi.hasDonation
  ? `รพ. ของท่านมีญาติบริจาคทดแทน ${numberFmt(kpi.donatedRelatives)} คน จาก ${numberFmt(kpi.requestsWithDonation)} คำขอ`
  : "ยังไม่มีข้อมูลญาติบริจาคในช่วงวันที่เลือก");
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
  const max = Math.max(1, ...rows.flatMap((row) => [row.donatedRelatives, row.registeredOnlyRelatives]));
  return (
    <div className="rdr-chart" role="img" aria-label="แนวโน้มรายเดือน จำนวนญาติที่บริจาคแล้ว และญาติที่ลงทะเบียนแต่ยังไม่มีข้อมูลการบริจาค">
      {rows.map((row) => (
        <div className="rdr-chart-col" key={`${row.year}-${row.month}`}>
          <div className="rdr-chart-bars">
            <i className="rdr-bar-requests" style={{ height: `${(row.donatedRelatives / max) * 100}%` }} title={`ญาติที่บริจาคแล้ว ${numberFmt(row.donatedRelatives)} คน`} />
            <i className="rdr-bar-relatives" style={{ height: `${(row.registeredOnlyRelatives / max) * 100}%` }} title={`ลงทะเบียน ยังไม่มีข้อมูลการบริจาค ${numberFmt(row.registeredOnlyRelatives)} คน`} />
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
  const isNetworkKpi = kpi?.scope === "network";
  const byHospital = report?.byHospital || [];
  const monthly = report?.monthlyTrend || [];
  const statuses = report?.byRelativeStatus || [];
  const limitations = report?.limitations || [];
  const periodText = report ? `${formatLongDate(report.filters?.startDate)} ถึง ${formatLongDate(report.filters?.endDate)}` : "";
  const legacyCount = Number(report?.legacyRelativeNameRequests) || 0;

  const exportExcel = () => {
    if (!report) return;
    const kpiRows = !kpi ? [] : isNetworkKpi
      ? [
          { "รายการ": "ตัวชี้วัดปี 2569", "ค่า": `${networkKpiText(kpi)} · ${KPI_TARGET_TEXT} · ${kpi.passed ? "ผ่านเป้า" : "ยังไม่ผ่านเป้า"}` },
          { "รายการ": "รพ. ที่นับในตัวชี้วัด", "ค่า": countedHospitalsText(kpi) || "ยังไม่มี" },
        ]
      : [{ "รายการ": "ตัวชี้วัดปี 2569 (รพ. ของท่าน)", "ค่า": ownHospitalKpiText(kpi) }];
    const summarySheet = [
      { "รายการ": "คำขอ Patient ทั้งหมด", "ค่า": summary.patientRequests },
      { "รายการ": "คำขอที่ดำเนินการ/สำเร็จ", "ค่า": summary.activeOrCompletedRequests },
      { "รายการ": "คำขอที่ยกเลิก/ปฏิเสธ/หมดเวลารับ", "ค่า": summary.closedRequests },
      { "รายการ": "คำขอที่มีญาติบริจาคทดแทน", "ค่า": summary.requestsWithDonation },
      { "รายการ": "ร้อยละคำขอที่มีญาติบริจาคทดแทน", "ค่า": summary.donationPercent ?? "" },
      { "รายการ": "ญาติที่บริจาคแล้ว (คน)", "ค่า": summary.donatedRelatives },
      { "รายการ": "ลงทะเบียน ยังไม่มีข้อมูลการบริจาค (คน)", "ค่า": summary.registeredOnlyRelatives },
      { "รายการ": "เฉลี่ยญาติที่บริจาคต่อคำขอที่มีญาติบริจาค", "ค่า": summary.averageDonatedRelativesPerRequest ?? "" },
      ...kpiRows,
      { "รายการ": "ช่วงวันที่สร้างคำขอ", "ค่า": periodText },
      ...(legacyCount > 0 ? [{ "รายการ": "คำขอที่มีค่า donor_relative_name เดิม (ไม่นับรวม)", "ค่า": legacyCount }] : []),
    ];
    const hospitalSheet = byHospital.map((row) => ({
      "โรงพยาบาล": row.hospitalName,
      "ประเภท": hospitalTypeLabel(row.hospitalType),
      "คำขอ Patient": row.patientRequests,
      "คำขอที่มีญาติบริจาค": row.requestsWithDonation,
      "ร้อยละ": row.donationPercent ?? "",
      "ญาติที่บริจาคแล้ว": row.donatedRelatives,
      "ลงทะเบียนยังไม่มีข้อมูลการบริจาค": row.registeredOnlyRelatives,
    }));
    const monthlySheet = monthly.map((row) => ({
      "เดือน": monthLabel(row.year, row.month),
      "คำขอ Patient (ตามวันที่สร้างคำขอ)": row.patientRequests,
      "ญาติที่บริจาคแล้ว (ตามวันที่บริจาค)": row.donatedRelatives,
      "ลงทะเบียนยังไม่มีข้อมูลการบริจาค (ตามวันที่สร้างคำขอ)": row.registeredOnlyRelatives,
    }));
    const statusSheet = statuses.map((row) => ({ "สถานะของญาติ (ค่าในระบบ ไม่ใช้ในการนับ)": row.status || "ไม่ระบุ", "จำนวนญาติ": row.relatives }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(summarySheet), "สรุป");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(hospitalSheet.length ? hospitalSheet : [{ "หมายเหตุ": "ไม่มีข้อมูล" }]), "ราย รพ.");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(monthlySheet.length ? monthlySheet : [{ "หมายเหตุ": "ไม่มีข้อมูล" }]), "รายเดือน");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(statusSheet.length ? statusSheet : [{ "หมายเหตุ": "ไม่มีข้อมูล" }]), "สถานะของญาติ");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(limitations.map((line) => ({ "ข้อจำกัดของข้อมูล": line }))), "ข้อจำกัดของข้อมูล");
    XLSX.writeFile(workbook, `relative-donors-${todayInput()}.xlsx`);
  };

  return (
    <section className="rdr-root" aria-label="ญาติบริจาคทดแทน">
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
            <SummaryCard icon="clipboard" label="คำขอ Patient ทั้งหมด" value={`${numberFmt(summary.patientRequests)} ใบ`} detail={`ดำเนินการ/สำเร็จ ${numberFmt(summary.activeOrCompletedRequests)} ใบ · ยกเลิก/ปฏิเสธ/หมดเวลารับ ${numberFmt(summary.closedRequests)} ใบ`} />
            <SummaryCard icon="family" label="คำขอที่มีญาติบริจาค" value={`${numberFmt(summary.requestsWithDonation)} ใบ`} detail={`${percentFmt(summary.donationPercent)} ของคำขอ Patient`} />
            <SummaryCard icon="users" label="ญาติที่บริจาคแล้ว" value={`${numberFmt(summary.donatedRelatives)} คน`} detail={`ลงทะเบียน ยังไม่มีข้อมูลการบริจาค ${numberFmt(summary.registeredOnlyRelatives)} คน`} />
            <SummaryCard icon="chart" label="เฉลี่ยญาติที่บริจาคต่อคำขอที่มีญาติบริจาค" value={`${decimalFmt(summary.averageDonatedRelativesPerRequest)} คน`} />
          </div>

          {kpi && isNetworkKpi && (
            <article className="rdr-kpi">
              <div>
                <span className="rdr-kpi-tag">ตัวชี้วัดปี 2569 · ระดับเครือข่าย</span>
                <h3>{networkKpiText(kpi)} · {KPI_TARGET_TEXT}</h3>
                <p className="rdr-kpi-list">
                  {kpi.countedHospitals?.length ? <>นับแล้ว: {countedHospitalsText(kpi)}</> : "ยังไม่มี รพ. ที่มีญาติบริจาคในช่วงวันที่เลือก"}
                </p>
                <small>นับ รพช. และ รพ.Node (ไม่รวม รพ.ศูนย์) ที่มีญาติบริจาคแล้ว (มีเลขถุงหรือวันที่บริจาค) อย่างน้อย 1 คน ทั้งเครือข่าย ตาม รพ. ที่ส่งคำขอ (ไม่ใช้ตัวกรองโรงพยาบาล)</small>
              </div>
              <span className={`rdr-kpi-status ${kpi.passed ? "rdr-pass" : "rdr-not-pass"}`}><b aria-hidden="true">{kpi.passed ? "✓" : "✕"}</b>{kpi.passed ? "ผ่านเป้า" : "ยังไม่ผ่านเป้า"}</span>
            </article>
          )}
          {kpi && !isNetworkKpi && (
            <article className="rdr-kpi">
              <div>
                <span className="rdr-kpi-tag">ตัวชี้วัดปี 2569 · รพ. ของท่าน</span>
                <h3>{ownHospitalKpiText(kpi)}</h3>
                <small>{kpi.isNetworkHospital ? "" : "รพ. ของท่านไม่ใช่ รพช. หรือ รพ.Node จึงไม่อยู่ในตัวหารของตัวชี้วัดนี้ · "}ภาพรวมเครือข่ายดูได้เฉพาะ HUB</small>
              </div>
            </article>
          )}

          <section className="rdr-panel" aria-labelledby="rdr-hospital-title">
            <h3 id="rdr-hospital-title"><Icon name="hospital" size={18} />ราย รพ. (เรียงตามร้อยละมากไปน้อย)</h3>
            {byHospital.length === 0 ? <EmptyState>ไม่มีโรงพยาบาลในขอบเขตนี้</EmptyState> : (
              <div className="rdr-table-scroll">
                <table className="rdr-table">
                  <thead><tr><th>ชื่อ รพ.</th><th>ประเภท</th><th className="rdr-number">คำขอ Patient</th><th className="rdr-number">คำขอที่มีญาติบริจาค</th><th className="rdr-number">ร้อยละ</th><th className="rdr-number">ญาติที่บริจาคแล้ว</th><th className="rdr-number">ลงทะเบียนยังไม่มีข้อมูลการบริจาค</th></tr></thead>
                  <tbody>{byHospital.map((row) => (
                    <tr key={row.hospitalId}>
                      <td>{row.hospitalName}</td>
                      <td>{hospitalTypeLabel(row.hospitalType)}</td>
                      <td className="rdr-number">{numberFmt(row.patientRequests)}</td>
                      <td className="rdr-number">{numberFmt(row.requestsWithDonation)}</td>
                      <td className="rdr-number">{row.patientRequests ? percentFmt(row.donationPercent) : "— (ไม่มีคำขอ)"}</td>
                      <td className="rdr-number">{numberFmt(row.donatedRelatives)}</td>
                      <td className="rdr-number">{numberFmt(row.registeredOnlyRelatives)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>

          <section className="rdr-panel" aria-labelledby="rdr-monthly-title">
            <h3 id="rdr-monthly-title"><Icon name="calendar" size={18} />แนวโน้มรายเดือน</h3>
            <p className="rdr-help">ญาติที่บริจาคแล้วนับตามวันที่บริจาค (ถ้าไม่มีใช้วันที่สร้างคำขอ) · คำขอและกลุ่มที่ยังไม่มีข้อมูลการบริจาคนับตามวันที่สร้างคำขอ</p>
            {monthly.length === 0 ? <EmptyState>ไม่มีคำขอ Patient ในช่วงวันที่ที่เลือก</EmptyState> : (
              <>
                <div className="rdr-legend"><span><i className="rdr-bar-requests" />ญาติที่บริจาคแล้ว</span><span><i className="rdr-bar-relatives" />ลงทะเบียน ยังไม่มีข้อมูลการบริจาค</span></div>
                <MonthlyChart rows={monthly} />
                <div className="rdr-table-scroll">
                  <table className="rdr-table">
                    <thead><tr><th>เดือน</th><th className="rdr-number">คำขอ Patient</th><th className="rdr-number">ญาติที่บริจาคแล้ว</th><th className="rdr-number">ลงทะเบียนยังไม่มีข้อมูลการบริจาค</th></tr></thead>
                    <tbody>{monthly.map((row) => (
                      <tr key={`${row.year}-${row.month}`}>
                        <td>{monthLabel(row.year, row.month)}</td>
                        <td className="rdr-number">{numberFmt(row.patientRequests)}</td>
                        <td className="rdr-number">{numberFmt(row.donatedRelatives)}</td>
                        <td className="rdr-number">{numberFmt(row.registeredOnlyRelatives)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          <section className="rdr-panel" aria-labelledby="rdr-status-title">
            <h3 id="rdr-status-title"><Icon name="note" size={18} />สถานะของญาติตามที่บันทึกในระบบ</h3>
            <p className="rdr-help">แสดงค่าในคอลัมน์ status ตามที่บันทึก โดยไม่แปลความ และไม่ได้ใช้ในการนับ “บริจาคแล้ว”</p>
            {statuses.length === 0 ? <EmptyState>ยังไม่มีญาติลงทะเบียนในช่วงวันที่ที่เลือก</EmptyState> : (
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
