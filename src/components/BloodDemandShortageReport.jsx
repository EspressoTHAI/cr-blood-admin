import { useCallback, useEffect, useMemo, useState } from "react";
import Icon from "./Icon";
import { apiFetch } from "../api/apiClient";

const formatNumber = (value) => (Number(value) || 0).toLocaleString("th-TH");
const dateInput = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const formatDate = (value, withTime = false) => {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleString("th-TH", withTime
    ? { dateStyle: "medium", timeStyle: "short" }
    : { dateStyle: "medium" });
};
const eventLabel = {
  Submitted: "ส่งคำขอ",
  Acknowledged: "รับทราบคำขอ",
  Approved: "อนุมัติครบ",
  Outstanding: "อนุมัติบางส่วน / มีจำนวนค้างอนุมัติ",
  Shipping: "จัดส่ง",
  ShippingUndo: "ยกเลิกการส่งขนส่ง",
  ApproveAllocation: "อนุมัติจัดสรรถุง",
  ApproveOutstandingAllocation: "อนุมัติจัดสรรส่วนที่ค้าง",
  Receive: "รับเลือด",
  Transfuse: "ให้เลือดผู้ป่วย",
};

function EmptyState({ children }) {
  return <div className="bds-empty"><Icon name="emptyInbox" size={30} /><span>{children}</span></div>;
}

function SummaryCard({ icon, title, value, detail, tone }) {
  return (
    <article className={`bds-summary bds-tone-${tone}`}>
      <div className="bds-summary-top"><span>{title}</span><Icon name={icon} size={20} /></div>
      <strong>{formatNumber(value)}</strong>
      <small>{detail}</small>
    </article>
  );
}

function BarChart({ title, rows, nameField, valueField, emptyText }) {
  const max = Math.max(1, ...rows.map((row) => Number(row[valueField]) || 0));
  return (
    <section className="bds-panel bds-chart-panel">
      <h3>{title}</h3>
      {rows.length === 0 ? <EmptyState>{emptyText}</EmptyState> : (
        <div className="bds-bars">
          {rows.slice(0, 10).map((row, index) => {
            const value = Number(row[valueField]) || 0;
            const label = row[nameField] || (nameField === "productName" ? row.productCode : null) || "ไม่ระบุ";
            return (
              <div className="bds-bar-row" key={`${label}-${index}`} title={`${label}: ${formatNumber(value)} ถุง`}>
                <span className="bds-bar-label">{label}</span>
                <div className="bds-bar-track"><span style={{ width: `${Math.max(value > 0 ? 2 : 0, (value / max) * 100)}%` }} /></div>
                <strong>{formatNumber(value)}</strong>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function TrendChart({ rows }) {
  const width = 720;
  const height = 200;
  const pad = { top: 16, right: 18, bottom: 36, left: 44 };
  const values = rows.map((row) => Number(row.totalRequested) || 0);
  const max = Math.max(1, ...values);
  const points = rows.map((row, index) => {
    const x = rows.length <= 1 ? width / 2 : pad.left + (index * (width - pad.left - pad.right)) / (rows.length - 1);
    const y = height - pad.bottom - ((Number(row.totalRequested) || 0) / max) * (height - pad.top - pad.bottom);
    return { x, y, row };
  });
  const path = points.map((point, index) => `${index === 0 ? "M" : "L"}${point.x},${point.y}`).join(" ");
  return (
    <section className="bds-panel bds-trend-panel">
      <h3>แนวโน้มจำนวนถุงที่ร้องขอรายเดือน</h3>
      {rows.length === 0 ? <EmptyState>ไม่มีข้อมูลแนวโน้มในช่วงวันที่เลือก</EmptyState> : (
        <div className="bds-svg-wrap">
          <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="กราฟแนวโน้มจำนวนถุงที่ร้องขอรายเดือน">
            {[0, 1, 2, 3].map((step) => {
              const y = pad.top + (step * (height - pad.top - pad.bottom)) / 3;
              return <g key={step}><line x1={pad.left} x2={width - pad.right} y1={y} y2={y} stroke="#e8edf4" /><text x={pad.left - 8} y={y + 4} textAnchor="end">{formatNumber(Math.round(max * (1 - step / 3)))}</text></g>;
            })}
            {points.length > 1 && <path d={path} fill="none" stroke="#2563eb" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />}
            {points.map(({ x, y, row }, index) => (
              <g key={row.monthKey}>
                <circle cx={x} cy={y} r="4.5" fill="#fff" stroke="#2563eb" strokeWidth="3"><title>{`${row.monthKey}: ${formatNumber(row.totalRequested)} ถุง`}</title></circle>
                {(points.length <= 8 || index % Math.ceil(points.length / 8) === 0 || index === points.length - 1) && <text x={x} y={height - 12} textAnchor="middle">{row.monthKey}</text>}
              </g>
            ))}
          </svg>
        </div>
      )}
    </section>
  );
}

function EventTable({ rows, mode }) {
  if (!rows.length) return <EmptyState>ไม่มีประวัติในช่วงวันที่เลือก หรือไม่มีรายการที่เชื่อมโยงกับคำขอได้</EmptyState>;
  return (
    <div className="bds-table-wrap">
      <table className="bds-table">
        <thead><tr>
          <th>วันที่ Event</th><th>Event</th><th>เลขคำขอ</th><th>โรงพยาบาล</th>
          {mode === "unit" && <><th>เลขถุง</th><th>หมู่เลือด</th><th>ผลิตภัณฑ์</th><th>สถานะถุง</th></>}
          {mode === "request" && <th>รายละเอียด</th>}
        </tr></thead>
        <tbody>{rows.map((row, index) => (
          <tr key={`${row.eventLevel}-${row.requestId}-${row.unitId || index}-${row.eventDate}`}>
            <td>{formatDate(row.eventDate, true)}</td>
            <td><span className={`bds-event-tag bds-event-${String(row.eventType).toLowerCase()}`}>{eventLabel[row.eventType] || row.eventType}</span></td>
            <td>#{row.requestId}</td><td>{row.hospitalName || "—"}</td>
            {mode === "unit" && <><td>{row.bagNumber || "—"}</td><td>{row.bloodGroup || "—"}</td><td>{row.productCode || "—"}</td><td>{row.OldStatus || "—"} → {row.NewStatus || "—"}</td></>}
            {mode === "request" && <td>{row.description || "—"}</td>}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export default function BloodDemandShortageReport({ apiBaseUrl, currentUser, hospitals = [] }) {
  const role = String(currentUser?.role || currentUser?.Role || "").toUpperCase();
  const isHubAdmin = role === "HUB_ADMIN";
  const [startDate, setStartDate] = useState(() => { const date = new Date(); date.setDate(1); return dateInput(date); });
  const [endDate, setEndDate] = useState(() => dateInput(new Date()));
  const [selectedHospitalId, setSelectedHospitalId] = useState("");
  const [reportData, setReportData] = useState(null);
  // "กำลังโหลด" / ข้อความ error คำนวณจากชุดตัวกรองปัจจุบัน (requestKey) แทนการ setState ใน useEffect
  const requestKey = [apiBaseUrl, startDate, endDate, isHubAdmin ? selectedHospitalId : ""].join("|");
  const [manualLoading, setManualLoading] = useState(false);
  const [settledKey, setSettledKey] = useState(null);
  const [errorState, setErrorState] = useState({ key: null, message: "" });
  const loading = manualLoading || settledKey !== requestKey;
  const error = !manualLoading && errorState.key === requestKey ? errorState.message : "";
  const [activeTab, setActiveTab] = useState("requests");
  const [hospitalSearch, setHospitalSearch] = useState("");
  const [hospitalSort, setHospitalSort] = useState({ field: "totalRequested", direction: "desc" });

  // ดึงรายงาน (setState หลัง await เท่านั้น); isActive กันผลของตัวกรองเก่ามาทับผลใหม่
  const loadReport = useCallback((key, isActive = () => true) => Promise.resolve()
    .then(async () => {
      const params = new URLSearchParams({ startDate, endDate, limit: "2000" });
      if (isHubAdmin && selectedHospitalId) params.set("hospitalId", selectedHospitalId);
      const response = await apiFetch(`${apiBaseUrl}/api/reports/blood-demand-shortage?${params.toString()}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) throw new Error(body?.message || body?.error || `โหลดรายงานไม่สำเร็จ (HTTP ${response.status})`);
      return body;
    })
    .then((body) => {
      if (!isActive()) return;
      setReportData(body);
      setErrorState({ key, message: "" });
    })
    .catch((fetchError) => {
      if (!isActive()) return;
      setReportData(null);
      setErrorState({ key, message: fetchError?.message || "เกิดข้อผิดพลาดในการโหลดรายงาน" });
    })
    .finally(() => {
      if (isActive()) setSettledKey(key);
    }), [apiBaseUrl, endDate, isHubAdmin, selectedHospitalId, startDate]);

  // ปุ่ม "โหลดรายงาน" / "ลองอีกครั้ง"
  const fetchReport = async () => {
    setManualLoading(true);
    try {
      await loadReport(requestKey);
    } finally {
      setManualLoading(false);
    }
  };

  // โหลดอัตโนมัติเมื่อเปิดหน้าและเมื่อเปลี่ยนตัวกรอง (เหมือนเดิม)
  useEffect(() => {
    let active = true;
    void loadReport(requestKey, () => active);
    return () => { active = false; };
  }, [loadReport, requestKey]);

  const kpi = reportData?.kpi || {};
  const requests = reportData?.requests || [];
  const byHospital = useMemo(() => reportData?.byHospital || [], [reportData]);
  const byBloodGroup = reportData?.byBloodGroup || [];
  const byProduct = reportData?.byProduct || [];
  const monthlyTrend = reportData?.monthlyTrend || [];
  const rankedHospitals = useMemo(() => {
    const query = hospitalSearch.trim().toLocaleLowerCase("th");
    return byHospital.filter((row) => !query || String(row.hospitalName || "").toLocaleLowerCase("th").includes(query))
      .sort((a, b) => {
        const left = a[hospitalSort.field];
        const right = b[hospitalSort.field];
        const compare = typeof left === "number" ? left - right : String(left || "").localeCompare(String(right || ""), "th");
        return hospitalSort.direction === "asc" ? compare : -compare;
      });
  }, [byHospital, hospitalSearch, hospitalSort]);

  const changeSort = (field) => setHospitalSort((current) => ({
    field,
    direction: current.field === field && current.direction === "desc" ? "asc" : "desc",
  }));

  const tabs = [
    ["requests", "รายการคำขอเลือด"],
    ["approval", "ประวัติการอนุมัติและจัดส่ง"],
    ["receipt", "ประวัติการรับและให้เลือด"],
  ];

  return (
    <div className="bds-root">
      <style>{`
        .bds-root { --bds-ink:#172b4d; --bds-muted:#65758b; --bds-line:#e3eaf2; color:var(--bds-ink); width:100%; min-width:0; font-family:inherit; }
        .bds-root *, .bds-root *::before, .bds-root *::after { box-sizing:border-box; }
        .bds-controls { display:flex; align-items:end; flex-wrap:wrap; gap:12px; padding:14px; margin-bottom:18px; border:1px solid var(--bds-line); border-radius:12px; background:#f8fafc; }
        .bds-controls label { display:grid; gap:5px; color:var(--bds-muted); font-size:12px; font-weight:600; }
        .bds-controls input,.bds-controls select,.bds-search { border:1px solid #cbd5e1; border-radius:8px; background:white; color:var(--bds-ink); padding:9px 10px; min-height:38px; font:inherit; }
        .bds-controls button { display:inline-flex; align-items:center; gap:7px; border:0; border-radius:8px; background:#1d4ed8; color:white; padding:10px 14px; min-height:38px; cursor:pointer; font:inherit; }
        .bds-note { margin:0 0 18px; padding:11px 13px; border:1px solid #d7e5f5; border-radius:10px; background:#f2f7fc; color:#40536d; font-size:12px; line-height:1.65; }
        .bds-section { margin:20px 0 24px; }
        .bds-section-title { display:flex; align-items:center; gap:9px; margin:0 0 12px; font-size:17px; color:#1e3352; }
        .bds-kpis { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:12px; }
        .bds-summary { min-width:0; padding:15px; border:1px solid var(--bds-line); border-top:3px solid #2563eb; border-radius:12px; background:#fff; box-shadow:0 3px 12px #102a4308; }
        .bds-tone-green { border-top-color:#15803d; }.bds-tone-violet { border-top-color:#7c3aed; }.bds-tone-orange { border-top-color:#d97706; }.bds-tone-blue { border-top-color:#2563eb; }.bds-tone-cyan { border-top-color:#0891b2; }
        .bds-summary-top { display:flex; align-items:center; justify-content:space-between; gap:7px; color:#52647c; font-size:12px; font-weight:600; }
        .bds-summary-top img { opacity:.8; }.bds-summary strong { display:block; margin:12px 0 5px; font-size:25px; line-height:1.15; color:#172b4d; }
        .bds-summary small { display:block; color:#75849a; font-size:11px; line-height:1.45; }
        .bds-grid-2 { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px; }
        .bds-panel { min-width:0; border:1px solid var(--bds-line); border-radius:12px; background:#fff; padding:16px; box-shadow:0 3px 12px #102a4308; }
        .bds-panel h3 { margin:0 0 14px; font-size:14px; color:#263c5b; }
        .bds-bars { display:grid; gap:12px; }
        .bds-bar-row { display:grid; grid-template-columns:minmax(80px,135px) minmax(45px,1fr) 52px; align-items:center; gap:10px; font-size:12px; }
        .bds-bar-label { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#52647c; }
        .bds-bar-track { height:11px; background:#edf2f8; border-radius:20px; overflow:hidden; }.bds-bar-track span { display:block; height:100%; border-radius:inherit; background:linear-gradient(90deg,#60a5fa,#2563eb); }
        .bds-bar-row strong { text-align:right; font-variant-numeric:tabular-nums; }
        .bds-trend-panel { margin-top:14px; }.bds-svg-wrap { width:100%; overflow-x:auto; }.bds-svg-wrap svg { display:block; width:100%; min-width:480px; height:auto; }.bds-svg-wrap text { fill:#718198; font-size:11px; font-family:inherit; }
        .bds-table-panel { padding:0; overflow:hidden; }.bds-table-head { display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; padding:14px 16px; border-bottom:1px solid var(--bds-line); }.bds-table-head h3 { margin:0; font-size:14px; }
        .bds-table-wrap { width:100%; overflow:auto; }.bds-table { width:100%; border-collapse:collapse; min-width:760px; font-size:12px; }.bds-table th,.bds-table td { padding:10px 11px; text-align:left; border-bottom:1px solid #edf1f6; vertical-align:top; }.bds-table th { position:sticky; top:0; z-index:1; color:#50617a; background:#f8fafc; font-weight:700; white-space:nowrap; }.bds-table tbody tr:hover { background:#fafcff; }.bds-table button { border:0; padding:0; color:inherit; background:none; font:inherit; font-weight:700; cursor:pointer; }
        .bds-search { width:min(260px,100%); min-height:35px; }.bds-tabs { display:flex; gap:6px; overflow:auto; border-bottom:1px solid var(--bds-line); padding:0 12px; }.bds-tabs button { border:0; border-bottom:2px solid transparent; background:transparent; padding:12px 10px; color:#62738b; white-space:nowrap; cursor:pointer; font:inherit; font-size:12px; }.bds-tabs button[aria-selected="true"] { border-bottom-color:#2563eb; color:#1d4ed8; font-weight:700; }
        .bds-tab-content { padding:14px; }.bds-subnote { margin:0 0 12px; color:#697a90; font-size:11px; line-height:1.5; }
        .bds-empty { display:flex; flex-direction:column; align-items:center; justify-content:center; gap:9px; min-height:120px; color:#718198; text-align:center; font-size:12px; }
        .bds-error { display:flex; align-items:center; gap:10px; margin:14px 0; padding:14px; border:1px solid #fecaca; border-radius:10px; background:#fff7f7; color:#991b1b; font-size:13px; }.bds-error button { margin-left:auto; border:1px solid #fca5a5; border-radius:7px; background:white; padding:7px 10px; color:#991b1b; cursor:pointer; }
        .bds-loading { min-height:240px; display:grid; place-items:center; color:#52647c; font-size:13px; }.bds-event-tag { display:inline-block; border-radius:20px; padding:4px 8px; background:#edf4ff; color:#1d4ed8; white-space:nowrap; }.bds-event-receive { background:#ecfdf3;color:#166534; }.bds-event-transfuse { background:#fff1f2;color:#be123c; }.bds-event-shipping { background:#ecfeff;color:#0e7490; }
        .bds-truncated { margin:12px 14px; padding:10px 12px; background:#fff8e8; border:1px solid #f4d89c; border-radius:8px; color:#7a5512; font-size:11px; }
        @media(max-width:1000px) { .bds-kpis { grid-template-columns:repeat(3,minmax(0,1fr)); } }
        @media(max-width:700px) { .bds-kpis { grid-template-columns:repeat(2,minmax(0,1fr)); gap:9px; }.bds-grid-2 { grid-template-columns:minmax(0,1fr); }.bds-summary { padding:12px; }.bds-summary strong { font-size:22px; }.bds-controls { align-items:stretch; }.bds-controls label { flex:1 1 150px; }.bds-controls input,.bds-controls select { width:100%; }.bds-controls button { justify-content:center; }.bds-section-title { font-size:15px; } }
        @media(max-width:420px) { .bds-kpis { grid-template-columns:minmax(0,1fr); }.bds-table-head { align-items:stretch; }.bds-search { width:100%; } }
      `}</style>

      <div className="bds-controls">
        <label>ตั้งแต่วันที่<input type="date" value={startDate} max={endDate} onChange={(event) => setStartDate(event.target.value)} /></label>
        <label>ถึงวันที่<input type="date" value={endDate} min={startDate} onChange={(event) => setEndDate(event.target.value)} /></label>
        {isHubAdmin && <label>โรงพยาบาล
          <select value={selectedHospitalId} onChange={(event) => setSelectedHospitalId(event.target.value)}>
            <option value="">ทุกโรงพยาบาลในเครือข่าย</option>
            {hospitals.map((hospital) => <option key={hospital.id ?? hospital.HospitalId} value={hospital.id ?? hospital.HospitalId}>{hospital.name ?? hospital.HospitalName}</option>)}
          </select>
        </label>}
        <button type="button" onClick={() => void fetchReport()} disabled={loading}><Icon name="refresh" size={16} />{loading ? "กำลังโหลด" : "โหลดรายงาน"}</button>
      </div>

      <p className="bds-note">
        Demand กรองตามวันที่สร้างคำขอ (BloodRequest.CreatedAt) และค่าที่อนุมัติ/ค้างอนุมัติเป็นยอดปัจจุบันของคำขอในช่วงนั้น ไม่ใช่ยอดย้อนหลัง
        <br />Outstanding หมายถึงจำนวนที่ยังไม่ได้รับอนุมัติ ส่วน Approved และ Shipping ไม่ได้ยืนยันว่าโรงพยาบาลได้รับเลือดแล้ว
        <br />วันที่ในแท็บประวัติใช้วัน Event จาก Log/History โดยตรง; ประวัติรับและให้เลือดแสดงเฉพาะถุงที่ยังเชื่อมกลับ Request ได้
      </p>

      {error && <div className="bds-error" role="alert"><Icon name="error" size={20} /><span>{error}</span><button type="button" onClick={() => void fetchReport()}>ลองอีกครั้ง</button></div>}
      {loading && !reportData ? <div className="bds-loading" role="status">กำลังโหลดข้อมูลรายงาน…</div> : !error && reportData && <>
        <section className="bds-section">
          <h2 className="bds-section-title"><Icon name="chart" size={20} />ภาพรวมความต้องการและการจัดหา</h2>
          <div className="bds-kpis">
            <SummaryCard icon="document" title="คำขอเลือดทั้งหมด" value={kpi.totalRequests} detail="นับ Request ID ไม่ซ้ำตามวันที่สร้าง" tone="blue" />
            <SummaryCard icon="bloodDrop" title="ถุงเลือดที่ร้องขอ" value={kpi.totalRequested} detail="ผลรวม Amount ในช่วงวันที่เลือก" tone="cyan" />
            <SummaryCard icon="check" title="ถุงเลือดที่อนุมัติ" value={kpi.totalApproved} detail="ApprovedQuantity ปัจจุบันของคำขอในช่วง" tone="green" />
            <SummaryCard icon="hourglass" title="ยังไม่ได้รับอนุมัติ" value={kpi.totalOutstanding} detail="OutstandingQuantity ปัจจุบัน ไม่ใช่ยอดค้างรับ" tone="orange" />
            <SummaryCard icon="inbox" title="รอรับการอนุมัติ" value={kpi.waitingApprovalRequests} detail="จำนวนคำขอ Submitted และ Acknowledged" tone="violet" />
          </div>
          <p className="bds-subnote">ตามวัน Event ในช่วงที่เลือก: รับเลือด {formatNumber(kpi.receivedBags)} ถุง · ให้เลือดผู้ป่วย {formatNumber(kpi.transfusedBags)} ถุง (แยกนับจากประวัติ และไม่นำมารวมกับจำนวนอนุมัติ)</p>
        </section>

        <section className="bds-section">
          <h2 className="bds-section-title"><Icon name="chart" size={20} />วิเคราะห์ความต้องการเลือด</h2>
          <div className="bds-grid-2">
            <BarChart title="จำนวนถุงที่ร้องขอแยกตามหมู่เลือด" rows={byBloodGroup} nameField="bloodGroup" valueField="totalRequested" emptyText="ไม่มีข้อมูลหมู่เลือดในช่วงวันที่เลือก" />
            <BarChart title="จำนวนถุงที่ร้องขอแยกตามผลิตภัณฑ์" rows={byProduct} nameField="productName" valueField="totalRequested" emptyText="ไม่มีข้อมูลผลิตภัณฑ์ในช่วงวันที่เลือก" />
          </div>
          <TrendChart rows={monthlyTrend} />
        </section>

        <section className="bds-section">
          <h2 className="bds-section-title"><Icon name="hospital" size={20} />อันดับความต้องการรายโรงพยาบาล</h2>
          <div className="bds-panel bds-table-panel">
            <div className="bds-table-head"><h3>เรียงตามจำนวนถุงที่ร้องขอ</h3><input className="bds-search" type="search" value={hospitalSearch} onChange={(event) => setHospitalSearch(event.target.value)} placeholder="ค้นหาโรงพยาบาล" aria-label="ค้นหาโรงพยาบาล" /></div>
            {rankedHospitals.length === 0 ? <EmptyState>ไม่มีข้อมูลโรงพยาบาลตามตัวกรอง</EmptyState> : <div className="bds-table-wrap"><table className="bds-table"><thead><tr>
              {[["hospitalName", "โรงพยาบาล"], ["totalRequests", "จำนวนคำขอ"], ["totalRequested", "ถุงที่ร้องขอ"], ["totalApproved", "ถุงที่อนุมัติ"], ["totalOutstanding", "ยังไม่ได้รับอนุมัติ"]].map(([field, label]) => <th key={field}><button type="button" onClick={() => changeSort(field)}>{label}{hospitalSort.field === field ? (hospitalSort.direction === "desc" ? " ↓" : " ↑") : ""}</button></th>)}
            </tr></thead><tbody>{rankedHospitals.map((row) => <tr key={row.hospitalId}><td>{row.hospitalName}</td><td>{formatNumber(row.totalRequests)}</td><td>{formatNumber(row.totalRequested)}</td><td>{formatNumber(row.totalApproved)}</td><td>{formatNumber(row.totalOutstanding)}</td></tr>)}</tbody></table></div>}
          </div>
        </section>

        <section className="bds-section">
          <h2 className="bds-section-title"><Icon name="clock" size={20} />ติดตามการดำเนินงาน</h2>
          <div className="bds-panel bds-table-panel">
            <div className="bds-tabs" role="tablist" aria-label="รายละเอียดการดำเนินงาน">
              {tabs.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={activeTab === id} onClick={() => setActiveTab(id)}>{label}</button>)}
            </div>
            <div className="bds-tab-content" role="tabpanel">
              {activeTab === "requests" && <>
                <p className="bds-subnote">รายการคำขอเรียงตามวันที่สร้างล่าสุด ค่าอนุมัติและจำนวนค้างอนุมัติเป็นค่าปัจจุบัน</p>
                {requests.length === 0 ? <EmptyState>ไม่มีคำขอในช่วงวันที่เลือก</EmptyState> : <div className="bds-table-wrap"><table className="bds-table"><thead><tr><th>เลขคำขอ</th><th>โรงพยาบาล</th><th>วันที่สร้าง</th><th>หมู่เลือด</th><th>ผลิตภัณฑ์</th><th>จำนวนที่ขอ</th><th>อนุมัติ</th><th>ยังไม่อนุมัติ</th><th>สถานะ</th></tr></thead><tbody>
                  {requests.map((row) => <tr key={row.requestId}><td>#{row.requestId}</td><td>{row.hospitalName}</td><td>{formatDate(row.createdAt, true)}</td><td>{row.bloodGroup || "—"}</td><td>{row.productCode || "ไม่ระบุ"}</td><td>{formatNumber(row.amount)}</td><td>{formatNumber(row.approvedQuantity)}</td><td>{formatNumber(row.outstandingQuantity)}</td><td>{eventLabel[row.status] || row.status || "ไม่ระบุ"}</td></tr>)}
                </tbody></table></div>}
              </>}
              {activeTab === "approval" && <>
                <p className="bds-subnote">Request Status Log เป็น Event ระดับคำขอ; Approval/Shipping History เป็น Event ระดับถุง รายการ Event ไม่ใช่จำนวนถุงรวม และ Outstanding อาจเกิดจากการอนุมัติบางส่วนหรือการคงสถานะระหว่างจัดส่ง</p>
                <h3>สถานะและเหตุการณ์ระดับคำขอ</h3><EventTable rows={reportData.requestStatusEvents || []} mode="request" />
                <h3 style={{ marginTop: 20 }}>เหตุการณ์ระดับถุง</h3><EventTable rows={reportData.approvalShippingEvents || []} mode="unit" />
              </>}
              {activeTab === "receipt" && <>
                <p className="bds-subnote">Received และ Transfused แสดงแยกกัน นับ KPI จาก BloodUnitId ไม่ซ้ำตาม Event Date และไม่นับถุงที่ BloodRequestId ถูกล้างจนเชื่อมคำขอไม่ได้</p>
                <EventTable rows={reportData.receiveTransfuseEvents || []} mode="unit" />
              </>}
            </div>
            {reportData.isTruncated && <div className="bds-truncated" role="status">จำกัดรายการคำขอ, Request Status Log และ Unit History สูงสุดชุดละ {formatNumber(reportData.limit)} รายการ (Unit History รวมทุกประเภท Event ระดับถุง) บางรายการไม่แสดง แต่ KPI และยอดรวมคำนวณจากข้อมูลทั้งหมดที่ผ่านตัวกรอง</div>}
          </div>
          <p className="bds-subnote">ข้อมูลข้อจำกัด: คำขอที่มีสถานะ Cancelled, Rejected, Expired และ PickupExpired ถูกตัดออกจาก Demand KPI หลัก; รายการ Event ที่เชื่อมกลับ Request ไม่ได้จะไม่แสดงในประวัติของคำขอ</p>
        </section>
      </>}
    </div>
  );
}
