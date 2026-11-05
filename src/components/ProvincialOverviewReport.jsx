import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import Icon from "./Icon";
import { apiFetch } from "../api/apiClient";

const BLOOD_GROUPS = ["O", "A", "B", "AB"];
const numberFmt = (value) => (Number(value) || 0).toLocaleString("th-TH");

const STATUS_META = {
  Submitted: { label: "รอรับเรื่อง", tone: "amber" },
  Acknowledged: { label: "รับเรื่องแล้ว", tone: "blue" },
  Approved: { label: "อนุมัติแล้ว", tone: "indigo" },
  Shipping: { label: "กำลังจัดส่ง", tone: "cyan" },
  Outstanding: { label: "ค้างจ่าย", tone: "orange" },
  Completed: { label: "เสร็จสิ้น", tone: "green" },
  Cancelled: { label: "ยกเลิก", tone: "gray" },
  Rejected: { label: "ปฏิเสธ", tone: "red" },
  PickupExpired: { label: "พ้นกำหนดรับเลือด", tone: "gray" },
  Expired: { label: "หมดอายุ", tone: "gray" },
};

// สถานะเทียบ Minimum Stock: ทุกสถานะมีข้อความและสัญลักษณ์กำกับ ไม่สื่อด้วยสีอย่างเดียว
const STOCK_STATUS = {
  red: { label: "ต่ำกว่าขั้นต่ำ", symbol: "✕", rank: 3 },
  yellow: { label: "ใกล้ขั้นต่ำ", symbol: "!", rank: 2 },
  green: { label: "เพียงพอ", symbol: "✓", rank: 1 },
  gray: { label: "ไม่ได้ตั้งขั้นต่ำ", symbol: "–", rank: 0 },
};
const PRODUCT_ORDER = ["PRC", "FFP", "PC", "CRYO"];

function stockStatus(quantity, min) {
  const minimum = Number(min) || 0;
  const stock = Number(quantity) || 0;
  if (minimum <= 0) return "gray";
  if (stock < minimum) return "red";
  if (stock <= minimum * 1.2) return "yellow";
  return "green";
}

function sortProducts(codes) {
  return [...codes].sort((a, b) => {
    const left = PRODUCT_ORDER.indexOf(a);
    const right = PRODUCT_ORDER.indexOf(b);
    if (left !== -1 || right !== -1) return (left === -1 ? 99 : left) - (right === -1 ? 99 : right);
    return a.localeCompare(b);
  });
}

function assessHospital(hospital) {
  const minStock = hospital.minStock || {};
  const stock = hospital.stockByProductAndGroup || {};
  const products = sortProducts(new Set([...Object.keys(minStock), ...Object.keys(stock)]));
  const rows = products.map((productCode) => ({
    productCode,
    cells: BLOOD_GROUPS.map((group) => {
      const quantity = Number(stock[productCode]?.[group]) || 0;
      const min = Number(minStock[productCode]?.[group]) || 0;
      return { group, quantity, min, status: stockStatus(quantity, min) };
    }),
  }));
  const cells = rows.flatMap((row) => row.cells);
  const count = (status) => cells.filter((cell) => cell.status === status).length;
  const hasMin = cells.some((cell) => cell.min > 0);
  const worst = cells.reduce((current, cell) => (STOCK_STATUS[cell.status].rank > STOCK_STATUS[current].rank ? cell.status : current), "gray");
  return { rows, hasMin, status: hasMin ? worst : "gray", redCells: count("red"), yellowCells: count("yellow"), greenCells: count("green"), grayCells: count("gray") };
}

function StockStatusTag({ status, compact = false }) {
  const meta = STOCK_STATUS[status] || STOCK_STATUS.gray;
  return <span className={`pov-stock-tag pov-stock-${status}`}><b aria-hidden="true">{meta.symbol}</b>{compact ? null : meta.label}{compact && <span className="pov-visually-hidden">{meta.label}</span>}</span>;
}

function dateInput(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDate(value, includeTime = false) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("th-TH", includeTime
    ? { dateStyle: "medium", timeStyle: "short" }
    : { dateStyle: "medium" });
}

function StatusBadge({ status }) {
  const meta = STATUS_META[status] || { label: status || "ไม่ระบุสถานะ", tone: "gray" };
  return <span className={`pov-status pov-status-${meta.tone}`}>{meta.label}</span>;
}

function EmptyState({ title, detail }) {
  return (
    <div className="pov-empty" role="status">
      <Icon name="emptyInbox" size={34} />
      <strong>{title}</strong>
      {detail && <span>{detail}</span>}
    </div>
  );
}

function SummaryCard({ icon, label, value, detail, tone = "blue", unavailable = false }) {
  return (
    <article className={`pov-summary-card pov-card-${tone}`}>
      <div className="pov-summary-head">
        <span>{label}</span>
        <span className="pov-summary-icon"><Icon name={icon} size={20} /></span>
      </div>
      <strong className={unavailable ? "pov-unavailable-value" : "pov-summary-value"}>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}

export default function ProvincialOverviewReport({
  apiBaseUrl,
  currentUser,
  hospitals = [],
  showToast,
  onOpenReport,
}) {
  const role = String(currentUser?.role || currentUser?.Role || "").toUpperCase();
  const isHubAdmin = role === "HUB_ADMIN";
  const ownHospitalId = currentUser?.hospitalId || currentUser?.hospital_id || currentUser?.HospitalId;
  const [dateRange, setDateRange] = useState(() => {
    const end = new Date();
    const start = new Date();
    start.setDate(start.getDate() - 30);
    return { startDate: dateInput(start), endDate: dateInput(end) };
  });
  const [selectedHospitalId, setSelectedHospitalId] = useState(isHubAdmin ? "" : String(ownHospitalId || ""));
  const [activeTab, setActiveTab] = useState("inventory");
  const [reportData, setReportData] = useState(null);
  const [snapshotFetchedAt, setSnapshotFetchedAt] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // คำขอล่าสุด: คำขอใหม่จะยกเลิกคำขอเก่า และคำตอบของคำขอที่ถูกยกเลิกจะไม่ทับข้อมูลบนหน้าจอ
  const activeRequestRef = useRef(null);

  const fetchReport = useCallback(async () => {
    activeRequestRef.current?.abort();
    const controller = new AbortController();
    activeRequestRef.current = controller;

    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({
        startDate: dateRange.startDate,
        endDate: dateRange.endDate,
        limit: "2000",
      });
      if (isHubAdmin && selectedHospitalId) params.set("hospitalId", selectedHospitalId);

      const response = await apiFetch(`${apiBaseUrl}/api/reports/provincial-overview?${params.toString()}`, { signal: controller.signal });
      const body = await response.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      if (!response.ok || !body?.success) {
        throw new Error(body?.message || body?.error || `ไม่สามารถโหลดรายงานได้ (HTTP ${response.status})`);
      }

      setReportData(body);
      setSnapshotFetchedAt(new Date());
    } catch (fetchError) {
      if (controller.signal.aborted) return;
      setError(fetchError?.message || "เกิดข้อผิดพลาดในการโหลดรายงาน");
      setReportData(null);
      setSnapshotFetchedAt(null);
    } finally {
      if (activeRequestRef.current === controller) {
        activeRequestRef.current = null;
        setLoading(false);
      }
    }
  }, [apiBaseUrl, dateRange.endDate, dateRange.startDate, isHubAdmin, selectedHospitalId]);

  // ออกจากหน้ารายงาน: ยกเลิกคำขอที่ค้างอยู่
  useEffect(() => () => activeRequestRef.current?.abort(), []);

  // โหลดอัตโนมัติเมื่อเปิดหน้าและเมื่อตัวกรองเปลี่ยน: เริ่มใน callback ของ timer (ไม่ setState ตรงใน effect)
  // และยกเลิกรอบที่ยังไม่เริ่มเมื่อตัวกรองเปลี่ยนติดกัน
  useEffect(() => {
    const timer = setTimeout(() => { void fetchReport(); }, 0);
    return () => clearTimeout(timer);
  }, [fetchReport]);

  const hospitalSummaries = useMemo(() => reportData?.hospitalSummaries || [], [reportData]);
  const requests = reportData?.requests || [];
  const kpi = reportData?.kpi || {};
  const stockByGroup = reportData?.stockByGroup || {};
  const hasStockByGroup = BLOOD_GROUPS.some((group) => Object.prototype.hasOwnProperty.call(stockByGroup, group));
  const transitByGroup = reportData?.inTransitBagsByGroup || {};
  const totalStock = kpi.totalStockBags;

  const sortedHospitals = useMemo(() => [...hospitalSummaries].sort((a, b) => (
    String(a.hospitalName || "").localeCompare(String(b.hospitalName || ""), "th")
  )), [hospitalSummaries]);

  const assessedHospitals = useMemo(() => sortedHospitals.map((hospital) => ({ hospital, assessment: assessHospital(hospital) })), [sortedHospitals]);
  const assessmentById = useMemo(() => new Map(assessedHospitals.map(({ hospital, assessment }) => [hospital.hospitalId, assessment])), [assessedHospitals]);
  const belowMinHospitals = assessedHospitals.filter(({ assessment }) => assessment.redCells > 0).length;
  const sufficientHospitals = assessedHospitals.filter(({ assessment }) => assessment.hasMin && assessment.redCells === 0).length;
  const unsetHospitals = assessedHospitals.filter(({ assessment }) => !assessment.hasMin).length;
  const statusCounts = Object.keys(STOCK_STATUS).reduce((counts, status) => ({ ...counts, [status]: assessedHospitals.filter(({ assessment }) => assessment.status === status).length }), {});
  // การ์ดหมู่เลือด: คิดเฉพาะช่องที่ตั้งขั้นต่ำ เพื่อไม่ให้ยอดของผลิตภัณฑ์ที่ไม่มีขั้นต่ำมาบังการขาด
  const groupAssessment = BLOOD_GROUPS.reduce((result, group) => {
    const groupCells = assessedHospitals.flatMap(({ assessment }) => assessment.rows.map((row) => row.cells.find((cell) => cell.group === group))).filter((cell) => cell && cell.min > 0);
    const stockWithMin = groupCells.reduce((sum, cell) => sum + cell.quantity, 0);
    const minTotal = groupCells.reduce((sum, cell) => sum + cell.min, 0);
    const hospitalsBelow = assessedHospitals.filter(({ assessment }) => assessment.rows.some((row) => row.cells.some((cell) => cell.group === group && cell.status === "red"))).length;
    return { ...result, [group]: { stockWithMin, minTotal, hospitalsBelow, status: stockStatus(stockWithMin, minTotal) } };
  }, {});
  const kpi2569 = reportData?.kpi2569;

  const maxGroupStock = Math.max(1, ...BLOOD_GROUPS.map((group) => Number(stockByGroup[group]) || 0));
  const selectedHospitalName = useMemo(() => {
    if (isHubAdmin && !selectedHospitalId) return "ทุกโรงพยาบาลในเครือข่าย";
    const selected = hospitals.find((hospital) => String(hospital.id ?? hospital.HospitalId) === String(selectedHospitalId || ownHospitalId));
    return selected?.name || selected?.HospitalName || currentUser?.hospitalName || hospitalSummaries[0]?.hospitalName || `รพ. #${selectedHospitalId || ownHospitalId || "—"}`;
  }, [currentUser, hospitalSummaries, hospitals, isHubAdmin, ownHospitalId, selectedHospitalId]);

  const handleExport = () => {
    if (!reportData) return;
    const hospitalRows = assessedHospitals.map(({ hospital, assessment }) => ({
      "โรงพยาบาล": hospital.hospitalName,
      "ประเภท": hospital.hospitalType || "—",
      "คงคลังรวม (ถุง)": hospital.totalStock || 0,
      O: hospital.stockByGroup?.O || 0,
      A: hospital.stockByGroup?.A || 0,
      B: hospital.stockByGroup?.B || 0,
      AB: hospital.stockByGroup?.AB || 0,
      "Minimum Stock": STOCK_STATUS[assessment.status].label,
      "ช่องต่ำกว่าขั้นต่ำ": assessment.redCells,
      "ช่องใกล้ขั้นต่ำ": assessment.yellowCells,
      "คำขอทั้งหมด": hospital.totalRequests || 0,
      "รอดำเนินการ": hospital.pendingRequests || 0,
      "ค้างจ่าย": hospital.outstandingRequests || 0,
      "เลือดระหว่างขนส่ง (ถุง)": hospital.inTransitBags || 0,
    }));
    const requestRows = requests.map((request) => ({
      "วันที่ยื่น": formatDate(request.createdAt, true),
      "โรงพยาบาล": request.hospitalName,
      "ประเภทคำขอ": request.requestType === "Patient" ? "ผู้ป่วย" : "สำรองคลัง",
      // ชื่อผู้ป่วยถูก mask ที่ API แล้ว (ชื่อแรก + อักษรแรกของนามสกุล)
      "ผู้ป่วย": request.patientName || "—",
      "ผลิตภัณฑ์": request.productCode || "—",
      "หมู่เลือด": request.bloodType || "—",
      "จำนวนที่ขอ": request.amount ?? 0,
      "จำนวนอนุมัติ": request.approvedQuantity ?? "—",
      "จำนวนค้างจ่าย": request.outstandingQuantity ?? "—",
      "สถานะ": STATUS_META[request.status]?.label || request.status || "ไม่ระบุสถานะ",
    }));

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(hospitalRows), "สถานการณ์โรงพยาบาล");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(requestRows), "รายการคำขอ");
    const minStockRows = assessedHospitals.flatMap(({ hospital, assessment }) => assessment.rows.flatMap((row) => row.cells.map((cell) => ({
      "โรงพยาบาล": hospital.hospitalName,
      "ประเภท": hospital.hospitalType || "—",
      "ผลิตภัณฑ์": row.productCode,
      "หมู่เลือด": cell.group,
      "คงคลัง (ถุง)": cell.quantity,
      "ขั้นต่ำ (ถุง)": cell.min,
      "สถานะ": STOCK_STATUS[cell.status].label,
    }))));
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(minStockRows.length ? minStockRows : [{ "หมายเหตุ": "ไม่มีข้อมูลคงคลังหรือขั้นต่ำ" }]), "เทียบขั้นต่ำ");
    XLSX.writeFile(workbook, `provincial-overview-${dateInput(new Date())}.xlsx`);
    showToast?.("ส่งออกรายงาน Excel แล้ว");
  };

  const tabs = [
    { id: "inventory", label: "คลังเลือดรายโรงพยาบาล", icon: "hospital" },
    { id: "requests", label: "รายการคำขอเลือด", icon: "clipboard" },
    { id: "transit", label: "เลือดระหว่างขนส่ง", icon: "deliveryTruck" },
  ];

  return (
    <section className="provincial-overview" aria-label="ภาพรวมสถานการณ์เลือด">
      <style>{`
        .provincial-overview { --pov-ink:#172b4d; --pov-muted:#64748b; --pov-line:#e2e8f0; --pov-panel:#fff; color:var(--pov-ink); display:grid; gap:20px; min-width:0; }
        .pov-section { background:var(--pov-panel); border:1px solid var(--pov-line); border-radius:16px; padding:20px; min-width:0; box-shadow:0 3px 14px rgba(15,23,42,.035); }
        .pov-section-heading { display:flex; align-items:flex-start; justify-content:space-between; gap:14px; margin-bottom:16px; }
        .pov-section-heading h3 { margin:0; font-size:16px; font-weight:750; color:var(--pov-ink); }
        .pov-section-heading p { margin:5px 0 0; color:var(--pov-muted); font-size:12px; line-height:1.55; }
        .pov-heading-label { display:flex; align-items:center; gap:9px; }
        .pov-heading-icon { width:34px; height:34px; border-radius:10px; display:grid; place-items:center; color:#2457a6; background:#edf4ff; flex:none; }
        .pov-toolbar { display:flex; flex-wrap:wrap; align-items:end; gap:10px; padding:14px; background:#f8fafc; border:1px solid var(--pov-line); border-radius:13px; }
        .pov-field { display:grid; gap:5px; color:#475569; font-size:11px; font-weight:650; }
        .pov-field input,.pov-field select { min-height:38px; padding:7px 10px; border:1px solid #cbd5e1; border-radius:8px; background:#fff; color:#1e293b; font:inherit; font-size:13px; }
        .pov-button { min-height:38px; border:1px solid #1d4ed8; border-radius:8px; padding:8px 12px; display:inline-flex; align-items:center; justify-content:center; gap:7px; background:#1d4ed8; color:#fff; font-weight:650; cursor:pointer; }
        .pov-button:disabled { opacity:.6; cursor:wait; }
        .pov-button-secondary { background:#fff; border-color:#cbd5e1; color:#334155; }
        .pov-snapshot { margin-left:auto; display:flex; align-items:center; gap:7px; color:#52637a; font-size:11px; }
        .pov-summary-grid { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:12px; }
        .pov-summary-card { padding:15px; min-height:132px; border:1px solid var(--pov-line); border-top:3px solid #5285d1; border-radius:13px; background:#fff; display:flex; flex-direction:column; gap:9px; }
        .pov-card-green { border-top-color:#1d9a72; }.pov-card-amber { border-top-color:#d39b24; }.pov-card-cyan { border-top-color:#0f91b4; }.pov-card-slate { border-top-color:#64748b; }
        .pov-summary-head { display:flex; justify-content:space-between; align-items:center; gap:8px; color:#52637a; font-size:12px; font-weight:650; line-height:1.4; }
        .pov-summary-icon { color:#5077aa; flex:none; }.pov-summary-value { font-size:26px; line-height:1.1; letter-spacing:-.04em; color:#172b4d; }.pov-summary-card small { color:#718096; font-size:11px; line-height:1.45; }.pov-unavailable-value { font-size:18px; color:#64748b; font-weight:700; }
        .pov-info { display:flex; align-items:flex-start; gap:9px; padding:11px 12px; border-radius:10px; background:#f1f6fc; border:1px solid #dbe7f5; color:#40566f; font-size:12px; line-height:1.55; }
        .pov-warning { background:#fff9e9; border-color:#f1dfad; color:#755715; }
        .pov-info-icon { flex:none; margin-top:1px; }
        .pov-availability-grid { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; }
        .pov-blood-card { border:1px solid var(--pov-line); border-radius:12px; padding:14px; background:linear-gradient(180deg,#fff,#fbfdff); }
        .pov-blood-top { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:14px; }.pov-blood-type { font-size:19px; font-weight:800; }.pov-blood-count { color:#244f83; font-size:14px; font-weight:750; }
        .pov-bar-track { height:9px; overflow:hidden; border-radius:99px; background:#edf2f7; }.pov-bar-fill { height:100%; border-radius:inherit; background:linear-gradient(90deg,#4f84c4,#2b65a8); transition:width .25s ease; }
        .pov-blood-note { margin-top:10px; color:var(--pov-muted); font-size:11px; line-height:1.45; }
        .pov-risk-summary { display:flex; justify-content:space-between; gap:10px; align-items:center; padding:11px 13px; background:#f8fafc; border:1px solid var(--pov-line); border-radius:10px; margin-bottom:12px; color:#52637a; font-size:12px; }
        .pov-unassessed { display:inline-flex; align-items:center; gap:6px; padding:5px 9px; border-radius:99px; background:#eef2f6; color:#52637a; font-size:11px; font-weight:700; white-space:nowrap; }
        .pov-table-wrap { overflow:auto; border:1px solid var(--pov-line); border-radius:11px; }
        .pov-table { width:100%; border-collapse:separate; border-spacing:0; min-width:850px; font-size:12px; }
        .pov-table th { position:sticky; top:0; z-index:1; padding:11px 12px; background:#f5f8fc; color:#52637a; font-size:11px; font-weight:700; text-align:left; white-space:nowrap; border-bottom:1px solid var(--pov-line); }
        .pov-table td { padding:11px 12px; border-bottom:1px solid #edf1f5; color:#334155; vertical-align:middle; }
        .pov-table tbody tr:last-child td { border-bottom:0; }.pov-table tbody tr:hover { background:#f8fbff; }.pov-number { text-align:right!important; font-variant-numeric:tabular-nums; white-space:nowrap; }.pov-muted { color:#7b899a!important; }
        .pov-status { display:inline-flex; align-items:center; padding:4px 8px; border-radius:99px; font-size:10px; font-weight:700; white-space:nowrap; }
        .pov-status-amber { background:#fff4d6;color:#8a5d05 }.pov-status-blue { background:#e8f1ff;color:#2457a6 }.pov-status-indigo { background:#eeedff;color:#5043a5 }.pov-status-cyan { background:#e3f7fb;color:#087693 }.pov-status-orange { background:#fff0e3;color:#9d4f0b }.pov-status-green { background:#e5f7ee;color:#18734d }.pov-status-gray { background:#edf1f5;color:#596879 }.pov-status-red { background:#ffebeb;color:#a83333 }
        .pov-tab-list { display:flex; flex-wrap:wrap; gap:7px; border-bottom:1px solid var(--pov-line); padding-bottom:10px; margin-bottom:14px; }
        .pov-tab { border:1px solid transparent; border-radius:9px; padding:9px 12px; display:inline-flex; align-items:center; gap:7px; background:transparent; color:#52637a; font:inherit; font-size:12px; font-weight:650; cursor:pointer; }
        .pov-tab[aria-selected="true"] { color:#1d4f91; border-color:#c8daf0; background:#eff6ff; }
        .pov-empty { min-height:150px; padding:24px; display:flex; flex-direction:column; justify-content:center; align-items:center; gap:8px; text-align:center; color:#748398; }.pov-empty strong { color:#43536a; font-size:13px; }.pov-empty span { font-size:11px; line-height:1.5; }
        .pov-inline-total { display:flex; flex-wrap:wrap; gap:8px; margin:0 0 12px; }.pov-inline-total span { border:1px solid var(--pov-line); border-radius:8px; padding:6px 9px; background:#fafcff; font-size:11px; color:#4b5c72; }
        .pov-error { padding:14px; border:1px solid #efb8b8; border-radius:11px; background:#fff3f2; color:#8e3030; font-size:13px; display:flex; align-items:center; justify-content:space-between; gap:12px; }
        .provincial-overview .pov-stock-tag { display:inline-flex; align-items:center; gap:5px; padding:3px 8px; border:1px solid transparent; border-radius:99px; font-size:11px; font-weight:700; white-space:nowrap; }
        .provincial-overview .pov-stock-tag b { display:inline-grid; place-items:center; width:15px; height:15px; border-radius:50%; font-size:10px; line-height:1; color:#fff; }
        .provincial-overview .pov-stock-red { background:#ffebeb; border-color:#f3b4b4; color:#9b2c2c; }.provincial-overview .pov-stock-red b { background:#c53030; }
        .provincial-overview .pov-stock-yellow { background:#fff6db; border-color:#efd58a; color:#7a5a06; }.provincial-overview .pov-stock-yellow b { background:#b7791f; }
        .provincial-overview .pov-stock-green { background:#e6f6ee; border-color:#a9dcc2; color:#1d6b47; }.provincial-overview .pov-stock-green b { background:#2f855a; }
        .provincial-overview .pov-stock-gray { background:#eef2f6; border-color:#d3dbe4; color:#52637a; }.provincial-overview .pov-stock-gray b { background:#8a99ab; }
        .provincial-overview .pov-status-counts { display:flex; flex-wrap:wrap; gap:10px; align-items:center; }
        .provincial-overview .pov-blood-ratio { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin-top:10px; color:#334155; font-size:12px; font-weight:650; }
        .provincial-overview .pov-traffic-table td { vertical-align:top; }
        .provincial-overview .pov-traffic-numbers { margin-top:4px; color:#52637a; font-size:11px; white-space:nowrap; }
        .provincial-overview .pov-kpi-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; }
        .provincial-overview .pov-kpi-card { display:flex; flex-direction:column; gap:8px; padding:15px; border:1px solid var(--pov-line); border-radius:13px; background:#fff; }
        .provincial-overview .pov-kpi-card h4 { margin:0; font-size:14px; color:#172b4d; }.provincial-overview .pov-kpi-card small { color:#64748b; font-size:11px; line-height:1.5; }
        .provincial-overview .pov-kpi-number { align-self:flex-start; padding:2px 8px; border-radius:99px; background:#edf4ff; color:#2457a6; font-size:11px; font-weight:700; }
        .provincial-overview .pov-kpi-unmeasurable { background:#f8fafc; border-style:dashed; }
        .provincial-overview .pov-limitations { background:#fffbef; border-color:#ecdcae; }.provincial-overview .pov-limitations ul { margin:0; padding-left:20px; color:#5b4a17; font-size:12px; line-height:1.7; }
        .provincial-overview .pov-link { padding:0; border:0; background:none; color:#1d4ed8; font:inherit; text-decoration:underline; cursor:pointer; }
        .provincial-overview .pov-visually-hidden { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
        @media(max-width:1100px) { .pov-summary-grid { grid-template-columns:repeat(3,minmax(0,1fr)); } }
        @media(max-width:768px) { .provincial-overview .pov-kpi-grid { grid-template-columns:1fr; } }
        @media(max-width:768px) { .pov-section { padding:15px; }.pov-summary-grid { grid-template-columns:repeat(2,minmax(0,1fr)); }.pov-availability-grid { grid-template-columns:repeat(2,minmax(0,1fr)); }.pov-snapshot { margin-left:0; width:100%; }.pov-toolbar { align-items:stretch; }.pov-field { flex:1 1 145px; }.pov-field input,.pov-field select { width:100%; }.pov-button { flex:1 1 auto; }.pov-section-heading { align-items:flex-start; } }
        @media(max-width:480px) { .pov-summary-grid { grid-template-columns:1fr 1fr; gap:8px; }.pov-summary-card { min-height:124px; padding:12px; }.pov-summary-head { font-size:11px; }.pov-summary-value { font-size:22px; }.pov-unavailable-value { font-size:15px; }.pov-tab { flex:1 1 100%; justify-content:flex-start; }.pov-risk-summary { align-items:flex-start; flex-direction:column; } }
        @media print { .provincial-overview .pov-toolbar,.provincial-overview .pov-tab-list,.provincial-overview .pov-button { display:none!important; }.provincial-overview .pov-section { box-shadow:none; break-inside:avoid; } }
      `}</style>

      <div className="pov-toolbar" aria-label="ตัวกรองรายงาน">
        <label className="pov-field">ตั้งแต่วันที่<input type="date" value={dateRange.startDate} onChange={(event) => setDateRange((value) => ({ ...value, startDate: event.target.value }))} /></label>
        <label className="pov-field">ถึงวันที่<input type="date" value={dateRange.endDate} onChange={(event) => setDateRange((value) => ({ ...value, endDate: event.target.value }))} /></label>
        {isHubAdmin && (
          <label className="pov-field">โรงพยาบาล
            <select value={selectedHospitalId} onChange={(event) => setSelectedHospitalId(event.target.value)}>
              <option value="">ทุกโรงพยาบาลในเครือข่าย</option>
              {hospitals.map((hospital, index) => {
                const id = hospital.id ?? hospital.HospitalId ?? hospital.hospitalId;
                const name = hospital.name ?? hospital.HospitalName ?? hospital.hospitalName;
                return <option key={id ?? index} value={id}>{name}</option>;
              })}
            </select>
          </label>
        )}
        <button className="pov-button" type="button" onClick={fetchReport} disabled={loading}>
          <Icon name="refresh" size={15} />{loading ? "กำลังโหลด" : "รีเฟรช"}
        </button>
        <button className="pov-button pov-button-secondary" type="button" onClick={handleExport} disabled={!reportData || loading}>
          <Icon name="document" size={15} />ส่งออก Excel
        </button>
        <span className="pov-snapshot"><Icon name="clock" size={14} />ดึงข้อมูลคลังเมื่อ {snapshotFetchedAt ? formatDate(snapshotFetchedAt, true) : "—"}</span>
      </div>

      {error && (
        <div className="pov-error" role="alert">
          <span>{error}</span>
          <button className="pov-button pov-button-secondary" type="button" onClick={fetchReport}>ลองอีกครั้ง</button>
        </div>
      )}

      {loading && !reportData && <EmptyState title="กำลังโหลดข้อมูลรายงาน" detail="กำลังดึงสถานะคลังปัจจุบันและสรุปคำขอตามช่วงวันที่" />}

      {!loading && !error && reportData && (
        <>
          <div className="pov-info">
            <Icon name="calendar" size={16} className="pov-info-icon" />
            <span>ขอบเขต: {selectedHospitalName} · ช่วงวันที่ {formatDate(dateRange.startDate)} – {formatDate(dateRange.endDate)} ใช้กรองเฉพาะคำขอเลือด ยอดคลังและเลือดระหว่างขนส่งเป็น Current Stock Snapshot ณ เวลาที่ดึงข้อมูล</span>
          </div>

          {reportData.isTruncated && (
            <div className="pov-info pov-warning" role="status">
              <Icon name="warning" size={16} className="pov-info-icon" />
              <span>รายการคำขอแสดงสูงสุด {numberFmt(reportData.limit || 2000)} รายการ จากทั้งหมด {numberFmt(reportData.totalRequestCount)} รายการ ส่วนตัวเลขสรุปยังคำนวณจากข้อมูลทั้งหมดตามตัวกรอง</span>
            </div>
          )}

          <section className="pov-section" aria-labelledby="pov-executive-title">
            <div className="pov-section-heading">
              <div className="pov-heading-label"><span className="pov-heading-icon"><Icon name="chart" size={18} /></span><div><h3 id="pov-executive-title">ภาพรวมสำหรับผู้บริหาร</h3><p>สถานะคลังปัจจุบันและงานคำขอในช่วงเวลาที่เลือก</p></div></div>
            </div>
            <div className="pov-summary-grid">
              <SummaryCard icon="package" label="เลือดคงคลังในเครือข่าย" value={totalStock == null ? "ไม่มีข้อมูล" : numberFmt(totalStock)} detail="ถุง · ยอดจาก Numeric Stock ใน API" tone="blue" unavailable={totalStock == null} />
              <SummaryCard icon="warning" label="โรงพยาบาลต่ำกว่า Minimum Stock" value={`${numberFmt(belowMinHospitals)} แห่ง`} detail={`มีอย่างน้อย 1 ช่อง (ผลิตภัณฑ์ × หมู่เลือด) ที่คงคลังน้อยกว่าขั้นต่ำ จาก ${numberFmt(assessedHospitals.length)} แห่ง`} tone="amber" />
              <SummaryCard icon="check" label="โรงพยาบาลมีเลือดเพียงพอ" value={`${numberFmt(sufficientHospitals)} แห่ง`} detail={`ไม่มีช่องต่ำกว่าขั้นต่ำเลย · ไม่นับ รพ. ที่ไม่ได้ตั้งขั้นต่ำ ${numberFmt(unsetHospitals)} แห่ง`} tone="green" />
              <SummaryCard icon="hourglass" label="คำขอรอดำเนินการ" value={kpi.pendingRequests == null ? "ไม่มีข้อมูล" : numberFmt(kpi.pendingRequests)} detail="จำนวนคำขอตามสถานะใน API" tone="slate" unavailable={kpi.pendingRequests == null} />
              <SummaryCard icon="deliveryTruck" label="เลือดระหว่างขนส่ง" value={kpi.inTransitBags == null ? "ไม่มีข้อมูล" : numberFmt(kpi.inTransitBags)} detail="ถุง · จำนวนปัจจุบันตาม API" tone="cyan" unavailable={kpi.inTransitBags == null} />
            </div>
          </section>

          <section className="pov-section" aria-labelledby="pov-availability-title">
            <div className="pov-section-heading">
              <div className="pov-heading-label"><span className="pov-heading-icon"><Icon name="bloodDrop" size={18} /></span><div><h3 id="pov-availability-title">ความพร้อมใช้ตามหมู่เลือด</h3><p>แท่งแสดงปริมาณคงคลังปัจจุบันเทียบกันระหว่างหมู่เลือด ไม่มีการรวมกับ BloodUnit Stock</p></div></div>
            </div>
            <div className="pov-info" style={{ marginBottom: 13 }}>
              <Icon name="note" size={16} className="pov-info-icon" />
              <span>“ยอดรวม / ขั้นต่ำรวม” คิดเฉพาะช่อง (รพ. × ผลิตภัณฑ์) ที่ตั้งขั้นต่ำไว้ ยอดรวมทั้งเครือข่ายอาจปกติแม้บาง รพ. ขาด จึงแสดงจำนวน รพ. ที่ต่ำกว่าขั้นต่ำในหมู่นั้นกำกับด้วย</span>
            </div>
            {hasStockByGroup ? <div className="pov-availability-grid">
              {BLOOD_GROUPS.map((group) => {
                const quantity = Number(stockByGroup[group]) || 0;
                const assessment = groupAssessment[group];
                return (
                  <article className="pov-blood-card" key={group}>
                    <div className="pov-blood-top"><span className="pov-blood-type">หมู่ {group}</span><span className="pov-blood-count">{numberFmt(quantity)} ถุง</span></div>
                    <div className="pov-bar-track" role="img" aria-label={`หมู่ ${group} มี ${numberFmt(quantity)} ถุง`}><div className="pov-bar-fill" style={{ width: `${Math.max(0, Math.min(100, quantity / maxGroupStock * 100))}%` }} /></div>
                    <div className="pov-blood-ratio">ยอดรวม {numberFmt(assessment.stockWithMin)} / ขั้นต่ำรวม {numberFmt(assessment.minTotal)} <StockStatusTag status={assessment.status} /></div>
                    <div className="pov-blood-note">{assessment.minTotal > 0 ? `รพ. ที่ต่ำกว่าขั้นต่ำในหมู่นี้ ${numberFmt(assessment.hospitalsBelow)} แห่ง` : "ยังไม่มี รพ. ที่ตั้งขั้นต่ำสำหรับหมู่นี้"}</div>
                  </article>
                );
              })}
            </div> : <EmptyState title="ไม่มีข้อมูลคงคลังแยกตามหมู่เลือด" detail="API ไม่ได้ส่งยอดคงคลังสำหรับการแสดงกราฟ" />}
          </section>

          <section className="pov-section" aria-labelledby="pov-risk-title">
            <div className="pov-section-heading">
              <div className="pov-heading-label"><span className="pov-heading-icon"><Icon name="hospital" size={18} /></span><div><h3 id="pov-risk-title">สถานการณ์และความเสี่ยงรายโรงพยาบาล</h3><p>แสดงยอดคงคลังจริงและสถานะประเมินตามข้อมูลที่ API ส่งมา</p></div></div>
            </div>
            <div className="pov-risk-summary"><span>จำนวนโรงพยาบาลในขอบเขต: <strong>{numberFmt(hospitalSummaries.length)}</strong></span><span className="pov-status-counts">{["red", "yellow", "green", "gray"].map((status) => <span key={status}><StockStatusTag status={status} /> {numberFmt(statusCounts[status])} แห่ง</span>)}</span></div>
            <div className="pov-info" style={{ marginBottom: 13 }}>
              <Icon name="note" size={16} className="pov-info-icon" />
              <span>สถานะของ รพ. = สถานะที่แย่ที่สุดในทุกช่อง (ผลิตภัณฑ์ × หมู่เลือด) ที่ตั้งขั้นต่ำไว้ · ต่ำกว่าขั้นต่ำ = คงคลัง &lt; ขั้นต่ำ · ใกล้ขั้นต่ำ = ไม่เกินขั้นต่ำ × 1.2 · เพียงพอ = มากกว่านั้น · ไม่ได้ตั้งขั้นต่ำ = ขั้นต่ำเป็น 0 · ตารางเรียงตามชื่อ รพ.</span>
            </div>
            {sortedHospitals.length === 0 ? <EmptyState title="ไม่มีข้อมูลโรงพยาบาลในขอบเขตนี้" detail="ลองปรับตัวกรองหรือรีเฟรชรายงาน" /> : (
              <div className="pov-table-wrap">
                <table className="pov-table">
                  <thead><tr><th>โรงพยาบาล</th><th>ประเภท</th><th className="pov-number">คงคลังรวม</th><th>สถานะขั้นต่ำ</th></tr></thead>
                  <tbody>{assessedHospitals.map(({ hospital, assessment }) => (
                    <tr key={hospital.hospitalId}>
                      <td><strong>{hospital.hospitalName}</strong></td><td>{hospital.hospitalType || "—"}</td><td className="pov-number">{numberFmt(hospital.totalStock)} ถุง</td>
                      <td><StockStatusTag status={assessment.status} />{assessment.hasMin && <div className="pov-muted">ต่ำกว่าขั้นต่ำ {numberFmt(assessment.redCells)} ช่อง · ใกล้ขั้นต่ำ {numberFmt(assessment.yellowCells)} ช่อง</div>}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>

          <section className="pov-section" aria-labelledby="pov-traffic-title">
            <div className="pov-section-heading">
              <div className="pov-heading-label"><span className="pov-heading-icon"><Icon name="package" size={18} /></span><div><h3 id="pov-traffic-title">เทียบคงคลังกับขั้นต่ำ ราย รพ. × ผลิตภัณฑ์ × หมู่เลือด</h3><p>คงคลังจาก hospital_blood_stocks เทียบ min_o / min_a / min_b / min_ab ใน hospital_min_stocks</p></div></div>
            </div>
            <div className="pov-inline-total">{["red", "yellow", "green", "gray"].map((status) => <span key={status}><StockStatusTag status={status} /></span>)}</div>
            {assessedHospitals.every(({ assessment }) => assessment.rows.length === 0) ? <EmptyState title="ไม่มีข้อมูลคงคลังหรือขั้นต่ำรายผลิตภัณฑ์" detail="ยังไม่มีแถวใน hospital_blood_stocks หรือ hospital_min_stocks ในขอบเขตนี้" /> : (
              <div className="pov-table-wrap">
                <table className="pov-table pov-traffic-table">
                  <thead><tr><th>โรงพยาบาล</th><th>ผลิตภัณฑ์</th>{BLOOD_GROUPS.map((group) => <th key={group}>หมู่ {group}</th>)}</tr></thead>
                  <tbody>{assessedHospitals.flatMap(({ hospital, assessment }) => assessment.rows.map((row, index) => (
                    <tr key={`${hospital.hospitalId}-${row.productCode}`}>
                      <td>{index === 0 ? <strong>{hospital.hospitalName}</strong> : <span className="pov-visually-hidden">{hospital.hospitalName}</span>}</td>
                      <td>{row.productCode}</td>
                      {row.cells.map((cell) => (
                        <td key={cell.group} className={`pov-traffic-cell pov-traffic-${cell.status}`}>
                          <StockStatusTag status={cell.status} />
                          <div className="pov-traffic-numbers">คงคลัง {numberFmt(cell.quantity)}{cell.min > 0 ? ` / ขั้นต่ำ ${numberFmt(cell.min)}` : ""}</div>
                        </td>
                      ))}
                    </tr>
                  )))}</tbody>
                </table>
              </div>
            )}
          </section>

          <section className="pov-section" aria-labelledby="pov-kpi-title">
            <div className="pov-section-heading">
              <div className="pov-heading-label"><span className="pov-heading-icon"><Icon name="family" size={18} /></span><div><h3 id="pov-kpi-title">ตัวชี้วัดปี 2569</h3><p>แสดงเฉพาะตัวชี้วัดที่วัดได้จากระบบ · การลงทะเบียนญาตินับตามช่วงวันที่สร้างคำขอที่เลือก</p></div></div>
            </div>
            <div className="pov-kpi-grid">
              <article className="pov-kpi-card">
                <span className="pov-kpi-number">ข้อ 1</span>
                <h4>รับบริจาคและส่งต่อเลือดญาติจาก รพช. อย่างน้อย 2 ใน 5 รพ.</h4>
                <small>วัดจาก: รพช. และ รพ.Node ที่มีญาติบริจาคแล้ว (มีเลขถุงหรือวันที่บริจาค) อย่างน้อย 1 คน</small>
                {kpi2569?.scope === "network" ? (
                  <>
                    {/* อ่านต่อกันเป็น "รพ.ในเครือข่ายที่มีญาติบริจาค X แห่ง จาก Y แห่ง (รพช. และ รพ.Node) · เป้า: อย่างน้อย 2 ใน 5 รพ." */}
                    <small>รพ.ในเครือข่ายที่มีญาติบริจาค</small>
                    <strong className="pov-summary-value">{numberFmt(kpi2569.networkHospitalsWithDonation)} แห่ง จาก {numberFmt(kpi2569.networkHospitalCount)} แห่ง (รพช. และ รพ.Node)</strong>
                    <small>เป้า: อย่างน้อย 2 ใน 5 รพ. · {kpi2569.passed ? "✓ ผ่านเป้า" : "✕ ยังไม่ผ่านเป้า"}</small>
                    <small>{kpi2569.countedHospitals?.length ? `นับแล้ว: ${kpi2569.countedHospitals.map((hospital) => `${hospital.hospitalName} (${({ NODE: "รพ.Node", COMMUNITY: "รพช." })[String(hospital.hospitalType || "").toUpperCase()] || hospital.hospitalType})`).join(", ")}` : "ยังไม่มี รพ. ที่มีญาติบริจาคในช่วงวันที่เลือก"}</small>
                  </>
                ) : kpi2569?.scope === "hospital" ? (
                  <>
                    <strong className="pov-summary-value">{kpi2569.hasDonation ? `รพ. ของท่านมีญาติบริจาคทดแทน ${numberFmt(kpi2569.donatedRelatives)} คน จาก ${numberFmt(kpi2569.requestsWithDonation)} คำขอ` : "ยังไม่มีข้อมูลญาติบริจาคในช่วงวันที่เลือก"}</strong>
                    <small>{kpi2569.isNetworkHospital ? "" : "รพ. ของท่านไม่ใช่ รพช. หรือ รพ.Node จึงไม่อยู่ในตัวหารของตัวชี้วัดนี้ · "}ภาพรวมเครือข่ายดูได้เฉพาะ HUB</small>
                  </>
                ) : <small>ไม่มีข้อมูลตัวชี้วัดจาก API</small>}
              </article>
              <article className="pov-kpi-card pov-kpi-unmeasurable">
                <span className="pov-kpi-number">ข้อ 2</span>
                <h4>เพิ่มจำนวนเลือดบริจาคมากกว่า 30% จากปีก่อน และคงผู้บริจาครายเดิมมากกว่า 30%</h4>
                <strong className="pov-unavailable-value">ยังวัดจากระบบไม่ได้</strong>
                <small>ไม่มีข้อมูลฐานปีก่อนและไม่มีตัวระบุผู้บริจาค</small>
              </article>
              <article className="pov-kpi-card pov-kpi-unmeasurable">
                <span className="pov-kpi-number">ข้อ 3</span>
                <h4>แนวปฏิบัติให้เลือดสมเหตุที่ รพช. 100% และทิ้งเลือดน้อยกว่า 5% ของถุงที่ขอไป รพช.</h4>
                <strong className="pov-unavailable-value">ยังวัดจากระบบไม่ได้</strong>
                <small>ไม่มีบันทึกข้อบ่งชี้ตามแนวปฏิบัติและไม่มีบันทึกการทิ้งเลือด</small>
                <small>ข้อมูลประกอบ:{" "}
                  {onOpenReport ? <button type="button" className="pov-link" onClick={() => onOpenReport("rational-use")}>รายงานข้อมูลประกอบการใช้เลือดอย่างสมเหตุผล</button> : "รายงานข้อมูลประกอบการใช้เลือดอย่างสมเหตุผล"}
                  {" และ "}
                  {onOpenReport ? <button type="button" className="pov-link" onClick={() => onOpenReport("issued-unused")}>รายงานถุงที่จ่ายแล้วยังไม่มีบันทึกการใช้</button> : "รายงานถุงที่จ่ายแล้วยังไม่มีบันทึกการใช้"}
                </small>
              </article>
            </div>
          </section>

          <section className="pov-section" aria-labelledby="pov-operations-title">
            <div className="pov-section-heading">
              <div className="pov-heading-label"><span className="pov-heading-icon"><Icon name="clipboard" size={18} /></span><div><h3 id="pov-operations-title">ติดตามการปฏิบัติงาน</h3><p>รายละเอียดคลัง คำขอ และจำนวนถุงระหว่างขนส่ง แยกตามความหมายของ API</p></div></div>
            </div>
            <div className="pov-tab-list" role="tablist" aria-label="รายละเอียดการปฏิบัติงาน">
              {tabs.map((tab) => <button key={tab.id} type="button" role="tab" id={`pov-tab-${tab.id}`} aria-selected={activeTab === tab.id} aria-controls={`pov-panel-${tab.id}`} className="pov-tab" onClick={() => setActiveTab(tab.id)}><Icon name={tab.icon} size={16} />{tab.label}</button>)}
            </div>

            <div role="tabpanel" id={`pov-panel-${activeTab}`} aria-labelledby={`pov-tab-${activeTab}`}>
              {activeTab === "inventory" && (sortedHospitals.length === 0 ? <EmptyState title="ไม่มีข้อมูลคลังรายโรงพยาบาล" /> : (
                <div className="pov-table-wrap"><table className="pov-table">
                  <thead><tr><th>โรงพยาบาล</th><th className="pov-number">รวม</th>{BLOOD_GROUPS.map((group) => <th key={group} className="pov-number">{group}</th>)}<th>Minimum Stock</th><th className="pov-number">คำขอ</th><th className="pov-number">รอดำเนินการ</th><th className="pov-number">ค้างจ่าย</th></tr></thead>
                  <tbody>{sortedHospitals.map((hospital) => <tr key={hospital.hospitalId}>
                    <td><strong>{hospital.hospitalName}</strong><div className="pov-muted">{hospital.hospitalType || "—"}</div></td>
                    <td className="pov-number">{numberFmt(hospital.totalStock)}</td>
                    {BLOOD_GROUPS.map((group) => <td key={group} className="pov-number">{numberFmt(hospital.stockByGroup?.[group])}</td>)}
                    <td><StockStatusTag status={assessmentById.get(hospital.hospitalId)?.status || "gray"} /></td><td className="pov-number">{numberFmt(hospital.totalRequests)}</td><td className="pov-number">{numberFmt(hospital.pendingRequests)}</td><td className="pov-number">{numberFmt(hospital.outstandingRequests)}</td>
                  </tr>)}</tbody>
                </table></div>
              ))}

              {activeTab === "requests" && (requests.length === 0 ? <EmptyState title="ไม่พบคำขอเลือดในช่วงวันที่เลือก" detail="ยอดคลังยังเป็น snapshot ปัจจุบัน ไม่ได้ถูกกรองด้วยช่วงวันนี้" /> : (
                <div className="pov-table-wrap"><table className="pov-table">
                  <thead><tr><th>วันที่ยื่น</th><th>โรงพยาบาล</th><th>ประเภท</th><th>ผู้ป่วย</th><th>ผลิตภัณฑ์</th><th>หมู่เลือด</th><th className="pov-number">ขอ</th><th className="pov-number">อนุมัติ</th><th className="pov-number">ค้างจ่าย</th><th>สถานะ</th></tr></thead>
                  <tbody>{requests.map((request) => <tr key={request.id}>
                    <td>{formatDate(request.createdAt, true)}</td><td>{request.hospitalName || "—"}</td><td>{request.requestType === "Patient" ? "ผู้ป่วย" : request.requestType === "Stock" ? "สำรองคลัง" : request.requestType || "—"}</td><td>{request.patientName || "—"}</td><td>{request.productCode || "—"}</td><td>{request.bloodType || "—"}</td><td className="pov-number">{numberFmt(request.amount)}</td><td className="pov-number">{request.approvedQuantity == null ? "—" : numberFmt(request.approvedQuantity)}</td><td className="pov-number">{request.outstandingQuantity == null ? "—" : numberFmt(request.outstandingQuantity)}</td><td><StatusBadge status={request.status} /></td>
                  </tr>)}</tbody>
                </table></div>
              ))}

              {activeTab === "transit" && (
                <>
                  <div className="pov-inline-total">{BLOOD_GROUPS.map((group) => <span key={group}>หมู่ {group}: <strong>{numberFmt(transitByGroup[group])}</strong> ถุง</span>)}</div>
                  {sortedHospitals.filter((hospital) => Number(hospital.inTransitBags) > 0).length === 0 ? <EmptyState title="ไม่มีข้อมูลเลือดระหว่างขนส่งในขอบเขตนี้" /> : (
                    <div className="pov-table-wrap"><table className="pov-table">
                      <thead><tr><th>โรงพยาบาล</th><th className="pov-number">จำนวนถุงระหว่างขนส่ง</th><th className="pov-number">คำขอที่กำลังส่ง</th><th>รายละเอียดถุง</th></tr></thead>
                      <tbody>{sortedHospitals.filter((hospital) => Number(hospital.inTransitBags) > 0).map((hospital) => <tr key={hospital.hospitalId}>
                        <td><strong>{hospital.hospitalName}</strong></td><td className="pov-number">{numberFmt(hospital.inTransitBags)} ถุง</td><td className="pov-number">{numberFmt(hospital.inTransitRequests)}</td><td className="pov-muted">API ส่งเฉพาะยอดรวม ไม่มีรายละเอียดรายถุง</td>
                      </tr>)}</tbody>
                    </table></div>
                  )}
                </>
              )}
            </div>
          </section>

          <section className="pov-section pov-limitations" aria-labelledby="pov-limit-title">
            <div className="pov-section-heading">
              <div className="pov-heading-label"><span className="pov-heading-icon"><Icon name="warning" size={18} /></span><div><h3 id="pov-limit-title">ข้อจำกัดของข้อมูล</h3></div></div>
            </div>
            <ul>
              <li>ยอดคงคลังเป็นยอดนับ ไม่มีวันหมดอายุ อาจรวมเลือดหมดอายุ</li>
              <li>ค่าขั้นต่ำมาจากที่ รพ. ตั้งเอง</li>
              <li>ช่วงวันที่ใช้กรองเฉพาะคำขอเลือดและการลงทะเบียนญาติ ส่วนยอดคงคลังและขั้นต่ำเป็นค่าปัจจุบัน ณ เวลาที่ดึงข้อมูล</li>
              <li>ช่องที่ขั้นต่ำเป็น 0 ถือว่า “ไม่ได้ตั้งขั้นต่ำ” และ รพ. ที่ไม่ได้ตั้งขั้นต่ำเลยไม่ถูกนับเป็น “มีเลือดเพียงพอ”</li>
              <li>ถ้าตั้งขั้นต่ำของผลิตภัณฑ์เดียวกันซ้ำหลายแถว ระบบใช้แถวที่บันทึกล่าสุด</li>
              <li>ตัวชี้วัดข้อ 1 นับการลงทะเบียนญาติในคำขอ Patient ที่สถานะไม่ใช่ Rejected/Cancelled ไม่ใช่การบริจาคจริง</li>
            </ul>
          </section>
        </>
      )}

      {!loading && !error && !reportData && <EmptyState title="ไม่มีข้อมูลรายงาน" detail="กดรีเฟรชเพื่อลองโหลดข้อมูลอีกครั้ง" />}
    </section>
  );
}
