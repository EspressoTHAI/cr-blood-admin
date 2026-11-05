import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Icon from "./Icon";
import { apiFetch } from "../api/apiClient";
import "./WaitTimeReport.css";

const PAGE_SIZE = 50;
const STATUS_OPTIONS = [
  ["Submitted", "ส่งคำขอ"],
  ["Pending", "รอดำเนินการ (ข้อมูลเดิม)"],
  ["Acknowledged", "รับทราบแล้ว"],
  ["Approved", "อนุมัติแล้ว"],
  ["Outstanding", "ค้างอนุมัติบางส่วน"],
  ["Shipping", "กำลังจัดส่ง"],
  ["Completed", "เสร็จสิ้น"],
  ["Cancelled", "ยกเลิก"],
  ["Rejected", "ปฏิเสธ"],
  ["Expired", "หมดอายุ"],
  ["PickupExpired", "เลยกำหนดรับ (ข้อมูลเดิม)"],
];

const formatNumber = (value, digits = 0) => value == null ? "—" : Number(value).toLocaleString("th-TH", { maximumFractionDigits: digits, minimumFractionDigits: digits });
// แสดงเวลาเป็น ชม./นาที (ไม่แปลงเป็นวัน) เช่น 26 ชม. 5 นาที
const formatDuration = (minutes) => {
  if (minutes == null || !Number.isFinite(Number(minutes)) || Number(minutes) < 0) return "ไม่มีข้อมูล";
  const whole = Math.round(Number(minutes));
  const hours = Math.floor(whole / 60);
  const mins = whole % 60;
  if (hours) return `${formatNumber(hours)} ชม. ${formatNumber(mins)} นาที`;
  return `${formatNumber(mins)} นาที`;
};
const SEGMENT_ORDER = ["submitToAcknowledged", "acknowledgedToFirstAllocation", "firstAllocationToFirstShipping", "firstShippingToFirstReceive", "completion", "currentWait"];
const URGENCY_LABELS = { Emergency: "ฉุกเฉิน", Normal: "ปกติ" };
const REQUEST_TYPE_LABELS = { Patient: "ผู้ป่วย", Stock: "สำรองคลัง" };

function LowSample() {
  return <span className="wt-low-sample">ข้อมูลน้อย</span>;
}

// มัธยฐานเป็นตัวเลขหลัก ค่าเฉลี่ย/P90 เป็นข้อมูลรอง และแสดง n ทุกช่อง
function StatValue({ stats, compact = false }) {
  if (!stats || !stats.samples) return <div className="wt-stat"><span className="wt-stat-main wt-stat-empty">ไม่มีข้อมูล</span><small>n = 0</small></div>;
  return (
    <div className={`wt-stat${stats.lowSample ? " wt-stat-low" : ""}`}>
      <span className="wt-stat-main">{formatDuration(stats.medianMinutes)}</span>
      <small>{compact ? "" : "มัธยฐาน · "}เฉลี่ย {formatDuration(stats.averageMinutes)} · P90 {formatDuration(stats.p90Minutes)}</small>
      <small>n = {formatNumber(stats.samples)} {stats.lowSample && <LowSample />}</small>
    </div>
  );
}
const formatDate = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" });
};

function SummaryCard({ icon, title, value, detail, tone }) {
  return <article className={`wt-summary wt-${tone}`}>
    <div className="wt-summary-head"><span>{title}</span><Icon name={icon} size={20} /></div>
    <strong>{value}</strong><small>{detail}</small>
  </article>;
}

function NoData({ children }) {
  return <div className="wt-empty"><Icon name="emptyInbox" size={30} /><span>{children}</span></div>;
}

function HorizontalBars({ title, rows, labelKey, valueKey, emptyMessage }) {
  const max = Math.max(1, ...rows.map((row) => Number(row[valueKey]) || 0));
  return <section className="wt-panel">
    <h3>{title}</h3>
    {rows.length === 0 ? <NoData>{emptyMessage}</NoData> : <div className="wt-bars">
      {rows.slice(0, 12).map((row, index) => {
        const value = Number(row[valueKey]) || 0;
        return <div className="wt-bar-row" key={`${row[labelKey]}-${index}`}>
          <span title={row[labelKey]}>{row[labelKey]}</span>
          <div className="wt-bar-track"><i style={{ width: `${Math.max(value ? 2 : 0, value / max * 100)}%` }} /></div>
          <b>{formatDuration(value)}</b>
        </div>;
      })}
    </div>}
  </section>;
}

function DailyTrend({ rows }) {
  const width = 720;
  const height = 210;
  const pad = { top: 18, right: 18, bottom: 38, left: 52 };
  const max = Math.max(1, ...rows.map((row) => Number(row.averageCompletionMinutes) || 0));
  const points = rows.map((row, index) => ({
    row,
    x: rows.length < 2 ? width / 2 : pad.left + index * (width - pad.left - pad.right) / (rows.length - 1),
    y: height - pad.bottom - (Number(row.averageCompletionMinutes) || 0) / max * (height - pad.top - pad.bottom),
  }));
  const path = points.map((point, index) => `${index ? "L" : "M"}${point.x},${point.y}`).join(" ");
  return <section className="wt-panel wt-trend">
    <h3>แนวโน้มระยะเวลาคำขอจนเสร็จสิ้นรายวัน</h3>
    <p className="wt-help">จัดกลุ่มตามวันที่ส่งคำขอ เฉพาะคำขอที่มีเวลา Completed ที่ตรวจสอบได้</p>
    {rows.length === 0 ? <NoData>ไม่มีข้อมูล Completed ที่มี Timestamp เพียงพอสำหรับแนวโน้ม</NoData> : <div className="wt-svg-scroll">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label="แนวโน้มเวลาคำขอจนเสร็จสิ้นรายวัน">
        {[0, 1, 2, 3].map((step) => {
          const y = pad.top + step * (height - pad.top - pad.bottom) / 3;
          return <g key={step}><line x1={pad.left} x2={width - pad.right} y1={y} y2={y} stroke="#e7edf5" /><text x={pad.left - 8} y={y + 4} textAnchor="end">{formatDuration(Math.round(max * (1 - step / 3)))}</text></g>;
        })}
        {points.length > 1 && <path d={path} fill="none" stroke="#2563eb" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />}
        {points.map(({ row, x, y }, index) => <g key={row.date}>
          <circle cx={x} cy={y} r="4.5" fill="white" stroke="#2563eb" strokeWidth="3"><title>{`${row.date}: ${formatDuration(row.averageCompletionMinutes)} (${formatNumber(row.completedRequests)} คำขอ)`}</title></circle>
          {(points.length < 9 || index % Math.ceil(points.length / 8) === 0 || index === points.length - 1) && <text x={x} y={height - 12} textAnchor="middle">{String(row.date).slice(0, 10)}</text>}
        </g>)}
      </svg>
    </div>}
  </section>;
}

export default function WaitTimeReport({ apiBaseUrl, currentUser, hospitals = [] }) {
  const isHubAdmin = String(currentUser?.role || currentUser?.Role || "").toUpperCase() === "HUB_ADMIN";
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [hospitalId, setHospitalId] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [sortDescending, setSortDescending] = useState(true);

  // คำขอล่าสุด: คำขอใหม่จะยกเลิกคำขอเก่า และคำตอบของคำขอที่ถูกยกเลิกจะไม่ทับข้อมูลบนหน้าจอ
  const activeRequestRef = useRef(null);

  const load = useCallback(async () => {
    activeRequestRef.current?.abort();
    const controller = new AbortController();
    activeRequestRef.current = controller;

    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
      if (startDate) params.set("startDate", startDate);
      if (endDate) params.set("endDate", endDate);
      if (isHubAdmin && hospitalId) params.set("hospitalId", hospitalId);
      if (status) params.set("status", status);
      const response = await apiFetch(`${apiBaseUrl}/api/reports/wait-time?${params.toString()}`, { signal: controller.signal });
      const body = await response.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      if (!response.ok || !body?.success) throw new Error(body?.message || body?.error || `โหลดรายงานไม่สำเร็จ (HTTP ${response.status})`);
      setReport(body);
    } catch (loadError) {
      if (controller.signal.aborted) return;
      setReport(null);
      setError(loadError?.message || "เกิดข้อผิดพลาดในการโหลดรายงาน");
    } finally {
      if (activeRequestRef.current === controller) {
        activeRequestRef.current = null;
        setLoading(false);
      }
    }
  }, [apiBaseUrl, endDate, hospitalId, isHubAdmin, page, startDate, status]);

  // ออกจากหน้ารายงาน: ยกเลิกคำขอที่ค้างอยู่
  useEffect(() => () => activeRequestRef.current?.abort(), []);

  // โหลดอัตโนมัติเมื่อเปิดหน้าและเมื่อตัวกรอง/หน้าเปลี่ยน: เริ่มใน callback ของ timer (ไม่ setState ตรงใน effect)
  useEffect(() => {
    const timer = setTimeout(() => { void load(); }, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const requests = useMemo(() => report?.requests || [], [report]);
  const sortedRequests = useMemo(() => [...requests].sort((a, b) => {
    const left = a.currentWaitMinutes ?? a.completionDurationMinutes ?? -1;
    const right = b.currentWaitMinutes ?? b.completionDurationMinutes ?? -1;
    return sortDescending ? right - left : left - right;
  }), [requests, sortDescending]);
  const kpi = report?.kpi || {};
  const waitStats = report?.waitTimeStats;
  const segments = (waitStats?.segments || []).slice().sort((a, b) => SEGMENT_ORDER.indexOf(a.key) - SEGMENT_ORDER.indexOf(b.key));
  const segmentByKey = Object.fromEntries(segments.map((segment) => [segment.key, segment]));
  const stageSegments = segments.filter((segment) => segment.key !== "completion" && segment.key !== "currentWait");
  const completionStats = segmentByKey.completion?.overall;
  const pendingRequests = report?.pendingRequests || [];
  const limitations = report?.limitations || [];
  const pageInfo = report?.pagination || { page, pageSize: PAGE_SIZE, totalPages: 0, totalRequests: 0 };

  const resetPage = (setter) => (event) => { setter(event.target.value); setPage(1); };

  return <div className="wt-root">
    <div className="wt-heading">
      <div><h2><Icon name="stopwatch" size={22} />รายงานระยะเวลาการดำเนินการคำขอเลือด</h2>
        <p>ติดตามเวลาตั้งแต่ส่งคำขอจนถึงการรับเลือดครบ และเวลาที่คำขอยังรอดำเนินการ</p></div>
      {report?.evaluatedAt && <span className="wt-evaluated">ประเมินข้อมูล ณ {formatDate(report.evaluatedAt)}</span>}
    </div>

    <div className="wt-filters">
      <label>วันที่เริ่มต้น<input type="date" value={startDate} max={endDate || undefined} onChange={resetPage(setStartDate)} /></label>
      <label>วันที่สิ้นสุด<input type="date" value={endDate} min={startDate || undefined} onChange={resetPage(setEndDate)} /></label>
      {isHubAdmin && <label>โรงพยาบาล
        <select value={hospitalId} onChange={resetPage(setHospitalId)}><option value="">ทุกโรงพยาบาล</option>
          {hospitals.map((hospital) => <option key={hospital.id ?? hospital.HospitalId} value={hospital.id ?? hospital.HospitalId}>{hospital.name ?? hospital.HospitalName}</option>)}
        </select>
      </label>}
      <label>สถานะคำขอ<select value={status} onChange={resetPage(setStatus)}><option value="">ทุกสถานะ</option>{STATUS_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <button type="button" onClick={() => void load()} disabled={loading}><Icon name="refresh" size={16} />{loading ? "กำลังโหลด" : "ค้นหา"}</button>
    </div>

    <div className="wt-notice">
      ระยะเวลาสำเร็จคำนวณจาก <b>BloodRequest.CreatedAt → RequestStatusLog แรกที่มี Status=Completed</b> และค่าเฉลี่ยใช้เฉพาะคำขอที่มี Timestamp ครบและไม่ติดลบ
      รายการที่ยังดำเนินการแสดงเวลารอจาก CreatedAt ถึงเวลาประเมินด้านบน; คำขอยกเลิก/ปฏิเสธ/หมดอายุไม่รวมในค่าเฉลี่ยระยะเวลาสำเร็จ
      เวลาตามขั้นตอนอนุมัติและจัดส่งอิงเวลา Event ของถุงที่เชื่อมกับ Request ได้
    </div>

    {error && <div className="wt-error" role="alert"><Icon name="error" size={20} /><span>{error}</span><button type="button" onClick={() => void load()}>ลองอีกครั้ง</button></div>}
    {loading && !report ? <div className="wt-loading" role="status">กำลังโหลดรายงาน…</div> : !error && report && <>
      <section className="wt-section">
        <h3 className="wt-section-title"><Icon name="chart" size={18} />ภาพรวม</h3>
        <div className="wt-summary-grid">
          <SummaryCard icon="document" title="คำขอทั้งหมด" value={formatNumber(kpi.totalRequests)} detail="หลังใช้ตัวกรองวันที่ โรงพยาบาล และสถานะ" tone="blue" />
          <SummaryCard icon="stopwatch" title="มัธยฐานเวลาจนเสร็จ" value={completionStats?.samples ? formatDuration(completionStats.medianMinutes) : formatDuration(null)} detail={`เฉลี่ย ${formatDuration(kpi.averageCompletedWaitMinutes)} · n = ${formatNumber(kpi.completedWithValidDuration)} คำขอที่มีเวลา Completed ถูกต้อง${completionStats?.lowSample ? " · ข้อมูลน้อย" : ""}`} tone="green" />
          <SummaryCard icon="hourglass" title="เวลารอสูงสุดปัจจุบัน" value={formatDuration(kpi.maximumCurrentWaitMinutes)} detail={`${formatNumber(kpi.inProgressWithValidWait)} คำขอที่กำลังดำเนินการ; คำนวณถึงเวลาประเมิน`} tone="orange" />
          <SummaryCard icon="check" title="ดำเนินการเสร็จสิ้น" value={formatNumber(kpi.completedRequests)} detail={`${formatNumber(kpi.completedMissingOrInvalidTimestamp)} รายการไม่มีช่วงเวลาที่ใช้คำนวณได้`} tone="cyan" />
          <SummaryCard icon="inbox" title="อยู่ระหว่างดำเนินการ" value={formatNumber(kpi.inProgressRequests)} detail="Submitted, Pending, Acknowledged, Approved, Outstanding และ Shipping" tone="violet" />
        </div>
      </section>

      <section className="wt-section">
        <h3 className="wt-section-title"><Icon name="chart" size={18} />วิเคราะห์ระยะเวลารอ</h3>
        <div className="wt-grid-2">
          <HorizontalBars title="เวลาเฉลี่ยจนเสร็จสิ้นแยกตามโรงพยาบาล" rows={report.averageWaitByHospital || []} labelKey="hospitalName" valueKey="averageCompletionMinutes" emptyMessage="ไม่มีคำขอที่มี Timestamp ครบสำหรับเปรียบเทียบโรงพยาบาล" />
          <section className="wt-panel wt-stage-panel"><h3>ระยะเวลาระหว่างขั้นตอน (มัธยฐาน)</h3>
            {stageSegments.length === 0 ? <NoData>ไม่มีข้อมูลระยะเวลาระหว่างขั้นตอน</NoData> : stageSegments.map((segment) => (
              <div className="wt-stage-row" key={segment.key}>
                <span>{segment.label}</span>
                <StatValue stats={segment.overall} />
              </div>
            ))}
            <p className="wt-help">ขั้นอนุมัติ/จัดส่ง/รับคำนวณจาก Event ของถุงแรกที่พบ ไม่ใช่เวลาที่อนุมัติ จัดส่ง หรือรับครบทุกถุง · ส่ง → รับ ใช้ Receive แรกที่เกิดตั้งแต่ Shipping แรก</p>
          </section>
        </div>
        <section className="wt-panel">
          <h3>แยกตามความเร่งด่วนและประเภทคำขอ</h3>
          <p className="wt-help">ตัวเลขหลัก = มัธยฐาน · รองลงมา = ค่าเฉลี่ยและ P90 · n = จำนวนตัวอย่าง · n น้อยกว่า {formatNumber(waitStats?.minimumSample ?? 5)} ขึ้นว่า “ข้อมูลน้อย”</p>
          {waitStats?.anyTruncated && <p className="wt-limit-note">บางช่วงมีตัวอย่างเกิน {formatNumber(waitStats.valueLimit)} ค่า สถิติคำนวณจาก {formatNumber(waitStats.valueLimit)} คำขอใหม่สุด: {segments.filter((segment) => segment.truncated).map((segment) => `${segment.label} (ทั้งหมด ${formatNumber(segment.totalSamples)})`).join(", ")}</p>}
          {segments.length === 0 ? <NoData>ไม่มีข้อมูลสถิติระยะเวลา</NoData> : <div className="wt-table-scroll"><table className="wt-table wt-breakdown-table"><thead><tr>
            <th>ช่วงเวลา</th><th>ทั้งหมด</th>
            {Object.entries(URGENCY_LABELS).map(([key, label]) => <th key={key}>{label}</th>)}
            {Object.entries(REQUEST_TYPE_LABELS).map(([key, label]) => <th key={key}>{label}</th>)}
          </tr></thead><tbody>{segments.map((segment) => <tr key={segment.key}>
            <td><b>{segment.label}</b>{segment.truncated && <small className="wt-truncated">ใช้ {formatNumber(segment.usedSamples)} จาก {formatNumber(segment.totalSamples)} ค่า</small>}</td>
            <td><StatValue stats={segment.overall} compact /></td>
            {Object.keys(URGENCY_LABELS).map((key) => <td key={key}><StatValue stats={segment.byUrgency?.find((item) => item.key === key)} compact /></td>)}
            {Object.keys(REQUEST_TYPE_LABELS).map((key) => <td key={key}><StatValue stats={segment.byRequestType?.find((item) => item.key === key)} compact /></td>)}
          </tr>)}</tbody></table></div>}
        </section>
        <DailyTrend rows={report.dailyWaitTrend || []} />
        {report.dailyWaitTrendTruncated && <p className="wt-limit-note">กราฟแสดง {formatNumber((report.dailyWaitTrend || []).length)} จาก {formatNumber(report.dailyWaitTrendTotalDays)} วันแรกตามลำดับวันที่</p>}
      </section>

      <section className="wt-section">
        <h3 className="wt-section-title"><Icon name="hourglass" size={18} />คำขอที่ค้างอยู่ตอนนี้</h3>
        <div className="wt-panel wt-table-panel">
          <p className="wt-help">ทุกคำขอที่ยังดำเนินการในขอบเขตโรงพยาบาล (ไม่ใช้ตัวกรองวันที่และสถานะ) เรียงจากรอนานสุด · แสดง {formatNumber(pendingRequests.length)} จาก {formatNumber(report.pendingRequestsTotal)} คำขอ{report.pendingRequestsTruncated ? ` (จำกัด ${formatNumber(report.pendingRequestsLimit)} รายการ)` : ""}</p>
          {pendingRequests.length === 0 ? <NoData>ไม่มีคำขอที่ค้างอยู่ในขณะนี้</NoData> : <div className="wt-table-scroll"><table className="wt-table"><thead><tr>
            <th>เลขคำขอ</th><th>โรงพยาบาล</th><th>ความเร่งด่วน</th><th>ประเภท</th><th>ขั้นตอนที่ค้าง</th><th>ค้างในขั้นนี้</th><th>รอทั้งหมด</th><th>วันที่ส่งคำขอ</th>
          </tr></thead><tbody>{pendingRequests.map((row) => <tr key={row.requestId}>
            <td>#{row.requestId}</td><td>{row.hospitalName}</td>
            <td><span className={`wt-urgency wt-urgency-${String(row.urgency || "unknown").toLowerCase()}`}>{URGENCY_LABELS[row.urgency] || row.urgency || "ไม่ระบุ"}</span></td>
            <td>{REQUEST_TYPE_LABELS[row.requestType] || row.requestType || "—"}</td>
            <td><span className="wt-stage-tag">{row.stageLabel}</span></td>
            <td>{formatDuration(row.stageWaitMinutes)}</td><td><b>{formatDuration(row.totalWaitMinutes)}</b></td><td>{formatDate(row.submittedAt)}</td>
          </tr>)}</tbody></table></div>}
        </div>
      </section>

      <section className="wt-section">
        <h3 className="wt-section-title"><Icon name="document" size={18} />รายละเอียดคำขอ</h3>
        <div className="wt-panel wt-table-panel">
          <div className="wt-table-head"><span>หน้า {formatNumber(pageInfo.page)} จาก {formatNumber(pageInfo.totalPages)} · ทั้งหมด {formatNumber(pageInfo.totalRequests)} คำขอ</span>
            <button type="button" className="wt-sort-button" onClick={() => setSortDescending((value) => !value)}>เรียงเวลารอ {sortDescending ? "มากไปน้อย" : "น้อยไปมาก"} (หน้าปัจจุบัน)</button>
          </div>
          {loading && report && <div className="wt-refreshing" role="status">กำลังปรับปรุงข้อมูล…</div>}
          {sortedRequests.length === 0 ? <NoData>ไม่พบคำขอตามตัวกรองที่เลือก</NoData> : <div className="wt-table-scroll"><table className="wt-table"><thead><tr>
            <th>เลขคำขอ</th><th>โรงพยาบาลต้นทาง</th><th>วันที่ส่งคำขอ</th><th>สถานะปัจจุบัน</th><th>ระยะเวลาดำเนินการ</th><th>เวลาที่รอ</th><th>ดำเนินการล่าสุด</th>
          </tr></thead><tbody>{sortedRequests.map((row) => <tr key={row.requestId}>
            <td>#{row.requestId}</td><td>{row.hospitalName}</td><td>{formatDate(row.submittedAt)}</td><td><span className={`wt-status wt-status-${String(row.status || "unknown").toLowerCase()}`}>{STATUS_OPTIONS.find(([value]) => value === row.status)?.[1] || row.status || "ไม่ระบุ"}</span></td>
            <td>{row.isCompleted ? formatDuration(row.completionDurationMinutes) : "—"}</td><td>{row.isInProgress ? formatDuration(row.currentWaitMinutes) : "—"}</td><td>{formatDate(row.lastActivityAt)}</td>
          </tr>)}</tbody></table></div>}
          <div className="wt-pagination">
            <button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={pageInfo.page <= 1 || loading}>ก่อนหน้า</button>
            <span>หน้า {formatNumber(pageInfo.page)} / {formatNumber(Math.max(pageInfo.totalPages, 1))}</span>
            <button type="button" onClick={() => setPage((value) => Math.min(pageInfo.totalPages, value + 1))} disabled={pageInfo.page >= pageInfo.totalPages || loading}>ถัดไป</button>
          </div>
        </div>
      </section>
      <p className="wt-limit-note">{formatNumber(kpi.missingCreatedAt)} รายการในขอบเขตโรงพยาบาล/สถานะที่เลือกไม่มี CreatedAt จึงไม่สามารถจัดเข้าช่วงวันที่ได้; {formatNumber(kpi.inProgressMissingOrFutureCreatedAt)} คำขอที่กำลังดำเนินการไม่มีเวลารอที่คำนวณได้ · เวลาทั้งหมดแสดงตามเวลาท้องถิ่นของ Server</p>
      <section className="wt-limitations" aria-labelledby="wt-limit-title">
        <h3 id="wt-limit-title"><Icon name="warning" size={18} />ข้อจำกัดของข้อมูล</h3>
        <ul>{limitations.map((line) => <li key={line}>{line}</li>)}</ul>
      </section>
    </>}
  </div>;
}
