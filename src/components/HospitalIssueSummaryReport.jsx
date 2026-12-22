import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { apiFetch } from "../api/apiClient";
import Icon from "./Icon";
import "./HospitalIssueSummaryReport.css";

// ใช้ glob เพื่อไม่ให้ build ล้มหากยังไม่ได้วางไฟล์ src/assets/garuda.png
const garudaSrc = Object.values(import.meta.glob("../assets/garuda.png", { eager: true, import: "default" }))[0] || "";

const PAGE_LIMIT = 2000;
const DOTS = "...............";
const MEMO_STORAGE_KEY = "his-memo-fields-v1";
const MEMO_SUBJECT = "สรุปปริมาณการจ่ายเลือด ประกอบหนังสือเรียกเก็บเงิน";
const EMPTY_MEMO = { departmentSuffix: "", documentNumber: "", preparerName: "", preparerPosition: "", reviewerName: "", reviewerPosition: "", recipients: {} };
const loadMemoFields = () => {
  try {
    const stored = JSON.parse(window.localStorage.getItem(MEMO_STORAGE_KEY) || "null");
    if (!stored || typeof stored !== "object") return EMPTY_MEMO;
    const memo = { ...EMPTY_MEMO };
    Object.keys(EMPTY_MEMO).forEach((key) => {
      if (key !== "recipients" && typeof stored[key] === "string") memo[key] = stored[key];
    });
    if (stored.recipients && typeof stored.recipients === "object") {
      memo.recipients = Object.fromEntries(Object.entries(stored.recipients).filter(([, value]) => typeof value === "string"));
    }
    return memo;
  } catch {
    return EMPTY_MEMO;
  }
};
const orDots = (value) => String(value || "").trim() || DOTS;
const isoDate = (value) => String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/)?.slice(1, 4);
const formatThaiDate = (value) => {
  if (!value) return "ไม่กำหนด";
  const parts = isoDate(value);
  const date = parts ? new Date(`${parts[0]}-${parts[1]}-${parts[2]}T00:00:00`) : new Date(value);
  return Number.isNaN(date.getTime()) ? "ไม่กำหนด" : date.toLocaleDateString("th-TH-u-ca-buddhist", { day: "numeric", month: "long", year: "numeric" });
};
const formatThaiDateTime = (value) => {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return `${new Intl.DateTimeFormat("th-TH-u-ca-buddhist", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date)} น.`;
};
const formatThaiDateShort = (value) => {
  if (!value) return "-";
  const parts = isoDate(value);
  const date = parts ? new Date(`${parts[0]}-${parts[1]}-${parts[2]}T00:00:00`) : new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("th-TH-u-ca-buddhist", { day: "numeric", month: "short", year: "numeric" }).format(date);
};
const formatThaiDateTimeShort = (value) => {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return `${new Intl.DateTimeFormat("th-TH-u-ca-buddhist", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date)} น.`;
};
const refDate = (value, fallback) => {
  const parts = isoDate(value);
  return parts ? parts.join("") : fallback;
};
const number = (value) => Number(value || 0).toLocaleString("th-TH");

function SummaryMatrix({ title, data }) {
  const rows = data?.byProductAndBloodType || [];
  const bloodTypes = [...new Set(rows.map((row) => row.bloodType || "ไม่ระบุ"))];
  const canonicalTypes = ["O", "A", "B", "AB"];
  const groups = [...canonicalTypes, ...bloodTypes.filter((group) => !canonicalTypes.includes(group)).sort()];
  const products = [...new Map(rows.map((row) => [row.productCode || "", row])).values()];
  const otherColumnWidth = 60 / (groups.length + 1);
  return (
    <section className="his-matrix-section">
      <h3>{title}</h3>
      <table className="his-matrix-table">
        <colgroup><col className="his-summary-product-column"/>{groups.map((group) => <col key={group} style={{ width: `${otherColumnWidth}%` }}/>)}<col style={{ width: `${otherColumnWidth}%` }}/></colgroup>
        <thead><tr><th>ผลิตภัณฑ์</th>{groups.map((group) => <th key={group}>{group}</th>)}<th>รวม</th></tr></thead>
        <tbody>
          {products.length ? products.map((product) => {
            const related = rows.filter((row) => row.productCode === product.productCode);
            const rowTotal = related.reduce((sum, row) => sum + row.count, 0);
            return <tr key={product.productCode || "unknown"}>
              <td>{product.productName || product.productCode || "ไม่ระบุผลิตภัณฑ์"}</td>
              {groups.map((group) => <td className="his-center" key={group}>{number(related.find((row) => (row.bloodType || "ไม่ระบุ") === group)?.count)}</td>)}
              <td className="his-center">{number(rowTotal)}</td>
            </tr>;
          }) : <tr><td colSpan={groups.length + 2} className="his-center">ไม่มีรายการ</td></tr>}
          <tr className="his-total-row"><td>รวม</td>{groups.map((group) => <td className="his-center" key={group}>{number(rows.filter((row) => (row.bloodType || "ไม่ระบุ") === group).reduce((sum, row) => sum + row.count, 0))}</td>)}<td className="his-center">{number(data?.total)}</td></tr>
        </tbody>
      </table>
    </section>
  );
}

function AnnexTable({ title, items, startIndex, hospitalName, period, reportReference }) {
  return (
    <section className="his-annex-group">
      <h2>{title}</h2>
      <table className="his-detail-table">
        <colgroup><col className="his-col-number"/><col className="his-col-request"/><col className="his-col-bag"/><col className="his-col-product"/><col className="his-col-type"/><col className="his-col-expiry"/><col className="his-col-shipping"/><col className="his-col-received"/></colgroup>
        <thead>
          <tr className="his-identification-row"><td colSpan="8">โรงพยาบาลปลายทาง: {hospitalName} | ช่วงวันที่: {period} | เลขอ้างอิงรายงาน: {reportReference}</td></tr>
          <tr><th>ลำดับ</th><th>เลขที่คำขอ</th><th>เลขถุง</th><th>ผลิตภัณฑ์</th><th>หมู่เลือด</th><th>วันหมดอายุ</th><th>วันที่ส่ง</th><th>วันที่ รพ.ปลายทางบันทึกรับ</th></tr>
        </thead>
        <tbody>
          {items.length ? items.map((item, index) => <tr key={item.bloodUnitId}>
            <td className="his-center">{number(startIndex + index)}</td>
            <td className="his-center">{item.requestNumber ?? "-"}</td>
            <td>{item.bagNumber || "-"}</td>
            <td>{item.productName || item.productCode || "-"}</td>
            <td className="his-center">{item.bloodType || "-"}</td>
            <td className="his-center">{formatThaiDateShort(item.expiryDate)}</td>
            <td className="his-center">{formatThaiDateTimeShort(item.shippingDate)}</td>
            <td className="his-center">{formatThaiDateTimeShort(item.receivedDate)}</td>
          </tr>) : <tr><td colSpan="8" className="his-center">ไม่มีรายการ</td></tr>}
          <tr className="his-group-total-row"><td colSpan="8">รวม {number(items.length)} ถุง</td></tr>
        </tbody>
      </table>
    </section>
  );
}

function MemoField({ label, children, className = "", dotted = true }) {
  return (
    <div className={`his-memo-field ${className}`.trim()}>
      <span className="his-memo-label">{label}</span>
      <span className={dotted ? "his-memo-value his-memo-dotted" : "his-memo-value"}>{children}</span>
    </div>
  );
}

function SignatureBox({ role, name, position }) {
  return (
    <div className="his-signature-box">
      <div className="his-signature-line"><span>ลงชื่อ</span><i aria-hidden="true"/><span>{role}</span></div>
      <div className="his-signature-name">({orDots(name)})</div>
      <div className="his-signature-position">ตำแหน่ง {orDots(position)}</div>
    </div>
  );
}

function OfficialReportDocument({ report, filters, memo, recipient, reportReference, period, printedBy, printedAt, receivedItems, sentItems }) {
  const preparedAt = printedAt || new Date();
  const issuerName = report.issuerHospitalName || DOTS;
  const department = `${issuerName} ${orDots(memo.departmentSuffix)}`;
  return (
    <article className="his-document" lang="th">
      <section className="his-cover-page">
        <header className="his-memo-header">
          {garudaSrc ? <img className="his-garuda" src={garudaSrc} alt="ตราครุฑ"/> : <span className="his-garuda" aria-hidden="true"/>}
          <h1>บันทึกข้อความ</h1>
        </header>

        <div className="his-memo-fields">
          <MemoField label="ส่วนราชการ">{department}</MemoField>
          <div className="his-memo-row">
            <MemoField label="ที่" className="his-memo-half">{orDots(memo.documentNumber)}</MemoField>
            <MemoField label="วันที่" className="his-memo-half">{formatThaiDate(preparedAt)}</MemoField>
          </div>
          <MemoField label="เรื่อง">{MEMO_SUBJECT}</MemoField>
          <MemoField label="เรียน" className="his-memo-recipient" dotted={false}>{recipient}</MemoField>
        </div>

        <p className="his-memo-paragraph">
          ตามหนังสือเรียกเก็บเงิน เลขที่ {orDots(filters.letterReference)} {issuerName} ขอสรุปปริมาณการจ่ายเลือดให้แก่ {report.hospitalName || DOTS} ช่วงวันที่ข้อมูล {period} เพื่อประกอบการตรวจสอบหนังสือเรียกเก็บเงินดังกล่าว รายละเอียดดังนี้
        </p>

        <SummaryMatrix title="ส่วนที่ 1 ถุงเลือดที่โรงพยาบาลปลายทางบันทึกรับแล้ว" data={report.totals?.received}/>
        <SummaryMatrix title="ส่วนที่ 2 ถุงเลือดที่ส่งแล้ว ยังไม่พบบันทึกรับ" data={report.totals?.sentNotReceived}/>
        <div className="his-grand-total">รวมทั้งสิ้น {number(report.totals?.grandTotal)} ถุง</div>

        <section className="his-notes">
          <h2>หมายเหตุ</h2>
          <ol>
            <li>ข้อมูลจัดทำจากบันทึกในระบบ CRHRBU ณ วันที่พิมพ์</li>
            <li>“วันที่ รพ.ปลายทางบันทึกรับ” คือวันที่โรงพยาบาลปลายทางบันทึกการรับเข้าระบบ ไม่ใช่วันที่เลือดถึงจริง</li>
            <li>ถุงในส่วนที่ 2 ยังไม่พบบันทึกรับ จึงแสดงแยกและไม่รวมในส่วนที่ 1</li>
            <li>เอกสารนี้ไม่มีราคา ใช้ประกอบการตรวจสอบเท่านั้น ไม่ใช่ใบแจ้งหนี้</li>
          </ol>
        </section>

        <p className="his-memo-paragraph his-memo-closing">จึงเรียนมาเพื่อโปรดทราบ</p>

        <section className="his-signature-block" aria-label="ช่องลงนาม">
          <SignatureBox role="ผู้จัดทำ" name={memo.preparerName} position={memo.preparerPosition}/>
          <SignatureBox role="ผู้ตรวจสอบ" name={memo.reviewerName} position={memo.reviewerPosition}/>
        </section>
        <footer className="his-print-meta">
          <span>พิมพ์โดย {printedBy}</span>
          <span>วันที่พิมพ์ {formatThaiDateTime(preparedAt)}</span>
        </footer>
      </section>

      <section className="his-annex-page">
        <h1 className="his-annex-title">รายละเอียดรายถุง แนบท้ายใบสรุปปริมาณการจ่ายเลือด</h1>
        <AnnexTable title="ส่วนที่ 1 ถุงเลือดที่โรงพยาบาลปลายทางบันทึกรับแล้ว" items={receivedItems} startIndex={1} hospitalName={report.hospitalName} period={period} reportReference={reportReference}/>
        <AnnexTable title="ส่วนที่ 2 ถุงเลือดที่ส่งแล้ว ยังไม่พบบันทึกรับ" items={sentItems} startIndex={receivedItems.length + 1} hospitalName={report.hospitalName} period={period} reportReference={reportReference}/>
      </section>
    </article>
  );
}

function DynamicPageReferences({ reportReference }) {
  const safeReference = String(reportReference || "").replace(/[^A-Za-z0-9-]/g, "");
  const font = `font-family: "TH Sarabun New", "TH Sarabun PSK", Tahoma, "Leelawadee UI", sans-serif;`;
  const pageNumber = `@top-center { content: "- " counter(page) " -"; ${font} font-size: 16pt; vertical-align: bottom; }`;
  const noPageNumber = `@top-center { content: none; }`;
  const reference = `@bottom-left { content: "${safeReference}"; ${font} font-size: 14pt; }`;
  return (
    <style>{`
      @page { ${pageNumber} ${reference} }
      @page :first { ${noPageNumber} }
      @page hisCover { size: A4 portrait; margin: 15mm 20mm 20mm 30mm; ${pageNumber} ${reference} }
      @page hisCover:first { ${noPageNumber} }
      @page hisAnnex { size: A4 landscape; margin: 15mm 20mm 15mm 30mm; ${pageNumber} ${reference} }
    `}</style>
  );
}

export default function HospitalIssueSummaryReport({ apiBaseUrl, currentUser, hospitals = [] }) {
  const isHubAdmin = String(currentUser?.role || currentUser?.Role || "").toUpperCase() === "HUB_ADMIN";
  const ownHospitalId = currentUser?.hospitalId ?? currentUser?.HospitalId ?? currentUser?.hospital_id;
  const [filters, setFilters] = useState({ startDate: "", endDate: "", hospitalId: "", letterReference: "" });
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [printedAt, setPrintedAt] = useState(null);
  const [memo, setMemo] = useState(loadMemoFields);
  const selectedHospitalId = isHubAdmin ? filters.hospitalId : ownHospitalId;
  const destinationOptions = hospitals.filter((hospital) => String(hospital.type || "").toUpperCase() !== "HUB");
  const recipientKey = String(report?.hospitalId ?? selectedHospitalId ?? "");
  const recipientHospitalName = report?.hospitalName || hospitals.find((hospital) => String(hospital.id) === recipientKey)?.name || "";
  const defaultRecipient = recipientHospitalName ? `ผู้อำนวยการ${recipientHospitalName}` : "";
  const recipientInput = memo.recipients[recipientKey] ?? "";
  const recipient = recipientInput.trim() || defaultRecipient || DOTS;

  useEffect(() => {
    try {
      window.localStorage.setItem(MEMO_STORAGE_KEY, JSON.stringify(memo));
    } catch {
      // localStorage อาจใช้ไม่ได้ (private mode / ถูกบล็อก) — ข้ามไปโดยไม่กระทบการพิมพ์
    }
  }, [memo]);
  const items = useMemo(() => report?.items || [], [report]);
  const receivedItems = useMemo(() => items.filter((item) => item.groupFlag === "received"), [items]);
  const sentItems = useMemo(() => items.filter((item) => item.groupFlag === "sent-not-received"), [items]);
  const detailIds = items.map((item) => item.bloodUnitId);
  const hasDuplicateUnits = new Set(detailIds).size !== detailIds.length;
  const detailTotalsMismatch = Boolean(report && !report.isTruncated && (
    items.length !== Number(report.totalMatched || 0)
    || receivedItems.length + sentItems.length !== items.length
    || receivedItems.length !== Number(report.totals?.received?.total || 0)
    || sentItems.length !== Number(report.totals?.sentNotReceived?.total || 0)
    || Number(report.totals?.received?.total || 0) + Number(report.totals?.sentNotReceived?.total || 0) !== Number(report.totals?.grandTotal || 0)
  ));
  const reportReference = report?.hospitalId
    ? `RPT-${report.hospitalId}-${refDate(report.startDate, "00000000")}-${refDate(report.endDate, "99991231")}`
    : "";
  const period = report ? `${formatThaiDate(report.startDate)} ถึง ${formatThaiDate(report.endDate)}` : "";
  const printedBy = [currentUser?.firstName || currentUser?.FirstName || currentUser?.firstname, currentUser?.lastName || currentUser?.LastName || currentUser?.lastname].filter(Boolean).join(" ") || currentUser?.username || currentUser?.Username || "ไม่ระบุชื่อ";

  const loadReport = async (event) => {
    event.preventDefault();
    if (!selectedHospitalId) {
      setError("กรุณาเลือกโรงพยาบาลปลายทาง");
      return;
    }
    setLoading(true);
    setError("");
    setReport(null);
    try {
      const params = new URLSearchParams({ hospitalId: String(selectedHospitalId), limit: String(PAGE_LIMIT) });
      if (filters.startDate) params.set("startDate", filters.startDate);
      if (filters.endDate) params.set("endDate", filters.endDate);
      const response = await apiFetch(`${apiBaseUrl}/api/reports/hospital-issue-summary?${params}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) throw new Error(body?.message || `โหลดรายงานไม่สำเร็จ (HTTP ${response.status})`);
      setReport(body);
    } catch (loadError) {
      setError(loadError?.message || "ไม่สามารถโหลดข้อมูลรายงานได้");
    } finally {
      setLoading(false);
    }
  };

  const printReport = async () => {
    if (!report) return;
    setPrintedAt(new Date());
    try {
      await document.fonts.load('16pt "TH Sarabun New"');
      await document.fonts.load('700 16pt "TH Sarabun New"');
      await document.fonts.ready;
    } catch {
      await document.fonts.ready;
    }
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

    const body = document.body;
    const media = window.matchMedia("print");
    const cleanup = () => {
      body.classList.remove("his-print-mode");
      window.removeEventListener("afterprint", cleanup);
      if (media.removeEventListener) media.removeEventListener("change", onMediaChange);
      else media.removeListener?.(onMediaChange);
    };
    const onMediaChange = (event) => {
      if (!event.matches) cleanup();
    };
    body.classList.add("his-print-mode");
    window.addEventListener("afterprint", cleanup, { once: true });
    if (media.addEventListener) media.addEventListener("change", onMediaChange);
    else media.addListener?.(onMediaChange);
    window.print();
  };
  const updateFilter = (key) => (event) => setFilters((current) => ({ ...current, [key]: event.target.value }));
  const updateMemo = (key) => (event) => setMemo((current) => ({ ...current, [key]: event.target.value }));
  const updateRecipient = (event) => {
    const value = event.target.value;
    setMemo((current) => ({ ...current, recipients: { ...current.recipients, [recipientKey]: value } }));
  };
  const documentProps = { report, filters, memo, recipient, reportReference, period, printedBy, printedAt, receivedItems, sentItems };

  return (
    <>
      <section className="hospital-issue-report">
        <div className="his-controls">
          <div className="his-screen-heading"><div><h2>สรุปปริมาณการจ่ายเลือดแยกรายโรงพยาบาล</h2><p>เอกสารประกอบการตรวจสอบหนังสือเรียกเก็บ ไม่มีราคาและไม่ใช่ใบแจ้งหนี้</p></div><Icon name="documentScroll" size={30}/></div>
          <form className="his-filter-form" onSubmit={loadReport}>
            <label><span>วันที่เริ่มต้น</span><input type="date" value={filters.startDate} onChange={updateFilter("startDate")}/></label>
            <label><span>วันที่สิ้นสุด</span><input type="date" value={filters.endDate} onChange={updateFilter("endDate")}/></label>
            {isHubAdmin && <label><span>โรงพยาบาลปลายทาง <b aria-hidden="true">*</b></span><select required value={filters.hospitalId} onChange={updateFilter("hospitalId")}><option value="">เลือกโรงพยาบาล</option>{destinationOptions.map((hospital) => <option key={hospital.id} value={hospital.id}>{hospital.name}</option>)}</select></label>}
            <label className="his-letter-reference"><span>อ้างอิงหนังสือเรียกเก็บเลขที่</span><input type="text" maxLength="120" value={filters.letterReference} onChange={updateFilter("letterReference")} placeholder="กรอกเลขที่หนังสือ (ถ้ามี)"/></label>
            <button type="submit" disabled={loading || !selectedHospitalId}>{loading ? "กำลังโหลด…" : "แสดงรายงาน"}</button>
            <button type="button" className="his-print-button" onClick={printReport} disabled={!report || report.isTruncated || detailTotalsMismatch || hasDuplicateUnits || !selectedHospitalId || loading}>พิมพ์ / บันทึก PDF</button>
          </form>
          <fieldset className="his-memo-form">
            <legend>ข้อมูลบันทึกข้อความ (ระบบจำค่าที่กรอกไว้ในเครื่องนี้)</legend>
            <label className="his-memo-form-wide"><span>ส่วนราชการ (ต่อท้าย {report?.issuerHospitalName || "ชื่อโรงพยาบาล"})</span><input type="text" maxLength="160" value={memo.departmentSuffix} onChange={updateMemo("departmentSuffix")} placeholder="เช่น กลุ่มงานเทคนิคการแพทย์ โทร. ........"/></label>
            <label><span>ที่</span><input type="text" maxLength="80" value={memo.documentNumber} onChange={updateMemo("documentNumber")} placeholder="เช่น ชร 0000/000"/></label>
            <label className="his-memo-form-wide"><span>เรียน</span><input type="text" maxLength="160" value={recipientInput} onChange={updateRecipient} disabled={!recipientKey} placeholder={defaultRecipient || "เลือกโรงพยาบาลปลายทางก่อน"}/></label>
            <label><span>ชื่อ-สกุล ผู้จัดทำ</span><input type="text" maxLength="120" value={memo.preparerName} onChange={updateMemo("preparerName")}/></label>
            <label><span>ตำแหน่ง ผู้จัดทำ</span><input type="text" maxLength="120" value={memo.preparerPosition} onChange={updateMemo("preparerPosition")}/></label>
            <label><span>ชื่อ-สกุล ผู้ตรวจสอบ</span><input type="text" maxLength="120" value={memo.reviewerName} onChange={updateMemo("reviewerName")}/></label>
            <label><span>ตำแหน่ง ผู้ตรวจสอบ</span><input type="text" maxLength="120" value={memo.reviewerPosition} onChange={updateMemo("reviewerPosition")}/></label>
          </fieldset>
          {!garudaSrc && <div className="his-state his-warning">ไม่พบไฟล์ตราครุฑ (src/assets/garuda.png) เอกสารจะพิมพ์โดยไม่มีตราครุฑ</div>}
          <p className="his-screen-note">รับแล้วนับจาก Receive รายการแรกที่เกิดตั้งแต่เวลาอนุมัติจ่ายครั้งแรกของถุง ส่วนส่งแล้วไม่พบรับนับถุงที่มี Shipping ตั้งแต่เวลาอนุมัติแรก แต่ยังไม่มี Receive ตั้งแต่เวลานั้น (Receive ที่ HUB ก่อนอนุมัติไม่นับ) รายละเอียดจำกัด 2,000 ถุง ยอดสรุปคำนวณจากข้อมูลทั้งหมด การพิมพ์ปิดเมื่อข้อมูลรายละเอียดถูกจำกัด</p>
          {error && <div className="his-error" role="alert">{error}</div>}
          {report?.isTruncated && <div className="his-state his-warning">พบ {number(report.totalMatched)} ถุง แต่แสดงรายละเอียดได้ {number(report.limit)} ถุง กรุณาจำกัดช่วงวันที่ก่อนพิมพ์</div>}
          {detailTotalsMismatch && <div className="his-error" role="alert">จำนวนรายละเอียดไม่ตรงกับยอดสรุป ระบบปิดการพิมพ์เพื่อป้องกันเอกสารคลาดเคลื่อน กรุณาโหลดรายงานใหม่</div>}
          {hasDuplicateUnits && <div className="his-error" role="alert">พบเลขถุงซ้ำในรายละเอียด ระบบปิดการพิมพ์เพื่อป้องกันการนับซ้ำ</div>}
          {report && items.length === 0 && <div className="his-state">ไม่พบถุงที่เข้าเงื่อนไข ระบบยังแสดงเอกสารสรุปยอดเป็นศูนย์ได้</div>}
          {!report && !loading && !error && <div className="his-state">เลือกช่วงวันที่และโรงพยาบาลปลายทาง แล้วกด “แสดงรายงาน”</div>}
        </div>

        {report && <OfficialReportDocument {...documentProps}/>}
      </section>
      {report && createPortal(
        <div id="his-print-root">
          <DynamicPageReferences reportReference={reportReference}/>
          <OfficialReportDocument {...documentProps}/>
        </div>,
        document.body
      )}
    </>
  );
}
