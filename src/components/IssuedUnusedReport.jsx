import { useState } from "react";
import * as XLSX from "xlsx";
import Icon from "./Icon";
import { apiFetch } from "../api/apiClient";
import "./IssuedUnusedReport.css";

const BLOOD_GROUPS = ["O", "A", "B", "AB"];
const DESCRIPTION = "รายงานนี้นับเฉพาะถุงที่ HUB จ่ายออก เพื่อดูว่าถูกใช้กับผู้ป่วยหรือไม่ ต่างจากรายงานติดตามวันหมดอายุซึ่งเฝ้าระวังเลือดในคลังทุกถุง";
const CATEGORY_META = {
  transfused: { label: "ให้ผู้ป่วยแล้ว", icon: "syringe" },
  expiredUnused: { label: "เลยวันหมดอายุ ยังไม่มีบันทึกใช้", icon: "hourglass" },
  inDateUnused: { label: "ยังอยู่ในอายุ ยังไม่ใช้", icon: "package" },
  other: { label: "สถานะอื่น", icon: "note" },
};

const numberFmt = (value) => (Number(value) || 0).toLocaleString("th-TH");
const percentFmt = (value) => (value == null ? "—" : `${Number(value).toLocaleString("th-TH", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);
// แปลงเฉพาะส่วนวันที่ (YYYY-MM-DD) เป็นเวลาท้องถิ่น ไม่ให้เลื่อนวันจาก UTC; th-TH แสดง พ.ศ. ให้แล้ว ห้ามบวก 543 ซ้ำ
const toLocalDate = (value) => {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
};
const formatDate = (value) => {
  const date = toLocalDate(value);
  return date ? date.toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" }) : "—";
};
const formatDateTime = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : `${date.toLocaleString("th-TH", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })} น.`;
};
const formatLongDate = (value) => {
  const date = toLocalDate(value);
  return date ? date.toLocaleDateString("th-TH", { day: "numeric", month: "long", year: "numeric" }) : "ไม่กำหนด";
};
const todayInput = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};
const categoryLabel = (row) => (row.category === "other" ? `สถานะอื่น (${row.status || "ไม่ระบุ"})` : CATEGORY_META[row.category]?.label || row.category);

function EmptyState({ children }) {
  return <div className="iur-empty" role="status"><Icon name="emptyInbox" size={30} /><span>{children}</span></div>;
}

function CategoryTag({ row }) {
  return <span className={`iur-tag iur-tag-${row.category}`}>{categoryLabel(row)}</span>;
}

export default function IssuedUnusedReport({ apiBaseUrl, currentUser, hospitals = [] }) {
  const isHubAdmin = String(currentUser?.role || currentUser?.Role || "").toUpperCase() === "HUB_ADMIN";
  const [filters, setFilters] = useState({ startDate: "", endDate: "", hospitalId: "", productCode: "", bloodType: "" });
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const updateFilter = (key) => (event) => setFilters((current) => ({ ...current, [key]: event.target.value }));

  const loadReport = async (event) => {
    event?.preventDefault();
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ limit: "2000" });
      if (filters.startDate) params.set("startDate", filters.startDate);
      if (filters.endDate) params.set("endDate", filters.endDate);
      if (isHubAdmin && filters.hospitalId) params.set("hospitalId", filters.hospitalId);
      if (filters.productCode) params.set("productCode", filters.productCode);
      if (filters.bloodType) params.set("bloodType", filters.bloodType);
      const response = await apiFetch(`${apiBaseUrl}/api/reports/issued-unused?${params.toString()}`);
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

  const totals = report?.totals;
  const issued = Number(totals?.issued) || 0;
  const byCategory = totals?.byCategory || [];
  const byHospital = report?.byHospital || [];
  const productRows = report?.byProductAndBloodType || [];
  const products = [...new Set(productRows.map((row) => row.productCode))];
  const items = report?.items || [];
  const limitations = report?.limitations || [];
  const productOptions = report?.productOptions || [];
  const periodText = report ? `${formatLongDate(report.filters?.startDate)} ถึง ${formatLongDate(report.filters?.endDate)}` : "";

  const exportExcel = () => {
    if (!report) return;
    const summarySheet = [
      { "รายการ": "ถุงที่จ่ายทั้งหมด (ตัวหาร)", "จำนวนถุง": issued, "ร้อยละ": issued ? 100 : "" },
      ...byCategory.map((row) => ({ "รายการ": CATEGORY_META[row.category]?.label || row.category, "จำนวนถุง": row.count, "ร้อยละ": row.percent ?? "" })),
      ...(totals?.otherStatuses || []).map((row) => ({ "รายการ": `  สถานะอื่น: ${row.status || "ไม่ระบุ"}`, "จำนวนถุง": row.count, "ร้อยละ": "" })),
      { "รายการ": "ถุงที่วันหมดอายุเป็นค่าประมาณ", "จำนวนถุง": totals?.estimatedExpiryCount ?? 0, "ร้อยละ": "" },
      { "รายการ": `ช่วงวันที่รับ: ${periodText}`, "จำนวนถุง": "", "ร้อยละ": "" },
    ];
    const hospitalSheet = byHospital.map((row) => ({
      "รพ.ปลายทาง": row.hospitalName,
      "ถุงที่รับ": row.breakdown.issued,
      "ให้ผู้ป่วยแล้ว": row.breakdown.transfused,
      "เลยวันหมดอายุ ยังไม่มีบันทึกใช้": row.breakdown.expiredUnused,
      "ยังอยู่ในอายุ": row.breakdown.inDateUnused,
      "สถานะอื่น": row.breakdown.other,
      "ร้อยละที่ให้ผู้ป่วยแล้ว": row.breakdown.transfusedPercent ?? "",
    }));
    const productSheet = productRows.map((row) => ({
      "ผลิตภัณฑ์": row.productCode,
      "หมู่เลือด": row.bloodType,
      "ถุงที่จ่าย": row.breakdown.issued,
      "ให้ผู้ป่วยแล้ว": row.breakdown.transfused,
      "เลยวันหมดอายุ ยังไม่มีบันทึกใช้": row.breakdown.expiredUnused,
      "ยังอยู่ในอายุ": row.breakdown.inDateUnused,
      "สถานะอื่น": row.breakdown.other,
      "ร้อยละที่ให้ผู้ป่วยแล้ว": row.breakdown.transfusedPercent ?? "",
    }));
    const itemSheet = items.map((row) => ({
      "เลขถุง": row.bagNumber,
      "ผลิตภัณฑ์": row.productName ? `${row.productCode} – ${row.productName}` : row.productCode || "—",
      "หมู่เลือด": row.bloodType || "—",
      "รพ.ปลายทาง": row.hospitalName,
      "วันที่รับ": formatDateTime(row.receivedAt),
      "วันหมดอายุ": formatDate(row.expiryDate),
      "วันหมดอายุประมาณการ": row.isEstimatedExpiry ? "ใช่" : "",
      "จำนวนวันตั้งแต่รับ": row.daysSinceReceived,
      "สถานะ": categoryLabel(row),
    }));
    if (report.isTruncated) itemSheet.push({ "เลขถุง": `แสดง ${numberFmt(items.length)} จาก ${numberFmt(report.totalMatched)} ถุง (จำกัด ${numberFmt(report.limit)} แถว) ยอดสรุปในชีตอื่นคำนวณจากข้อมูลทั้งหมด` });
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(summarySheet), "สรุป");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(hospitalSheet.length ? hospitalSheet : [{ "หมายเหตุ": "ไม่มีข้อมูล" }]), "ราย รพ.ปลายทาง");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(productSheet.length ? productSheet : [{ "หมายเหตุ": "ไม่มีข้อมูล" }]), "ผลิตภัณฑ์ x หมู่เลือด");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(itemSheet.length ? itemSheet : [{ "หมายเหตุ": "ไม่มีข้อมูล" }]), "รายถุง");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(limitations.map((line) => ({ "ข้อจำกัดของข้อมูล": line }))), "ข้อจำกัดของข้อมูล");
    XLSX.writeFile(workbook, `issued-unused-${todayInput()}.xlsx`);
  };

  return (
    <section className="iur-root" aria-label="ถุงที่จ่ายแล้วยังไม่มีบันทึกการใช้">
      <div className="iur-heading">
        <h2><Icon name="package" size={22} />ถุงที่จ่ายแล้วยังไม่มีบันทึกการใช้</h2>
        <p>{DESCRIPTION}</p>
      </div>

      <form className="iur-filters" onSubmit={loadReport}>
        <label><span>วันที่รับ ตั้งแต่</span><input type="date" value={filters.startDate} max={filters.endDate || undefined} onChange={updateFilter("startDate")} /></label>
        <label><span>ถึง</span><input type="date" value={filters.endDate} min={filters.startDate || undefined} onChange={updateFilter("endDate")} /></label>
        {isHubAdmin && (
          <label><span>รพ.ปลายทาง</span>
            <select value={filters.hospitalId} onChange={updateFilter("hospitalId")}>
              <option value="">ทุกโรงพยาบาล</option>
              {hospitals.filter((hospital) => String(hospital.type || "").toUpperCase() !== "HUB").map((hospital) => <option key={hospital.id} value={hospital.id}>{hospital.name}</option>)}
            </select>
          </label>
        )}
        <label><span>ผลิตภัณฑ์</span>
          <select value={filters.productCode} onChange={updateFilter("productCode")}>
            <option value="">ทุกผลิตภัณฑ์</option>
            {productOptions.map((product) => <option key={product.productCode} value={product.productCode}>{product.productName ? `${product.productCode} – ${product.productName}` : product.productCode}</option>)}
          </select>
        </label>
        <label><span>หมู่เลือด</span>
          <select value={filters.bloodType} onChange={updateFilter("bloodType")}>
            <option value="">ทุกหมู่</option>
            {BLOOD_GROUPS.map((group) => <option key={group} value={group}>{group}</option>)}
          </select>
        </label>
        <button type="submit" disabled={loading}><Icon name="search" size={16} />{loading ? "กำลังโหลด…" : "แสดงรายงาน"}</button>
        <button type="button" className="iur-secondary" onClick={exportExcel} disabled={!report || loading}><Icon name="document" size={16} />ส่งออก Excel</button>
      </form>

      {error && <div className="iur-error" role="alert"><Icon name="error" size={18} /><span>{error}</span></div>}
      {!report && !loading && !error && <EmptyState>เลือกช่วงวันที่รับและตัวกรอง แล้วกด “แสดงรายงาน” (ไม่เลือกวันที่ = ข้อมูลทั้งหมด)</EmptyState>}
      {loading && !report && <div className="iur-loading" role="status">กำลังโหลดรายงาน…</div>}

      {report && (
        <>
          <p className="iur-scope">ช่วงวันที่รับ: {periodText} · สถานะหมดอายุเทียบกับวันที่ {formatLongDate(report.today)}</p>

          <div className="iur-cards">
            <article className="iur-card iur-card-total">
              <span>ถุงที่จ่ายทั้งหมด (ตัวหาร)</span>
              <strong>{numberFmt(issued)} ถุง</strong>
              <small>100% · ถุงที่ HUB จ่ายและ รพ.ปลายทางบันทึกรับ</small>
            </article>
            {byCategory.map((row) => (
              <article key={row.category} className={`iur-card iur-card-${row.category}`}>
                <span><Icon name={CATEGORY_META[row.category]?.icon || "note"} size={16} />{CATEGORY_META[row.category]?.label || row.category}</span>
                <strong>{numberFmt(row.count)} ถุง</strong>
                <small>{issued ? `${percentFmt(row.percent)} ของถุงที่จ่าย` : "—"}</small>
                {row.category === "other" && (totals?.otherStatuses || []).length > 0 && (
                  <ul className="iur-other-list">{totals.otherStatuses.map((item) => <li key={item.status || "none"}>{item.status || "ไม่ระบุ"}: {numberFmt(item.count)} ถุง</li>)}</ul>
                )}
              </article>
            ))}
          </div>

          {issued === 0 ? <EmptyState>ไม่พบถุงที่ HUB จ่ายและมีการบันทึกรับ ตามตัวกรองที่เลือก</EmptyState> : (
            <>
              <section className="iur-panel" aria-labelledby="iur-hospital-title">
                <h3 id="iur-hospital-title"><Icon name="hospital" size={18} />สรุปราย รพ.ปลายทาง</h3>
                <div className="iur-table-scroll">
                  <table className="iur-table">
                    <thead><tr><th>รพ.ปลายทาง</th><th className="iur-number">ถุงที่รับ</th><th className="iur-number">ให้ผู้ป่วยแล้ว</th><th className="iur-number">เลยวันหมดอายุ ยังไม่มีบันทึกใช้</th><th className="iur-number">ยังอยู่ในอายุ</th><th className="iur-number">สถานะอื่น</th><th className="iur-number">ร้อยละที่ให้ผู้ป่วยแล้ว</th></tr></thead>
                    <tbody>{byHospital.map((row) => (
                      <tr key={row.hospitalId}>
                        <td>{row.hospitalName}</td>
                        <td className="iur-number">{numberFmt(row.breakdown.issued)}</td>
                        <td className="iur-number">{numberFmt(row.breakdown.transfused)}</td>
                        <td className="iur-number">{numberFmt(row.breakdown.expiredUnused)}</td>
                        <td className="iur-number">{numberFmt(row.breakdown.inDateUnused)}</td>
                        <td className="iur-number">{numberFmt(row.breakdown.other)}</td>
                        <td className="iur-number">{percentFmt(row.breakdown.transfusedPercent)}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </section>

              <section className="iur-panel" aria-labelledby="iur-product-title">
                <h3 id="iur-product-title"><Icon name="bloodDrop" size={18} />แยกผลิตภัณฑ์ × หมู่เลือด</h3>
                <p className="iur-help">แต่ละช่อง: ถุงที่จ่าย · ให้ผู้ป่วยแล้ว (ร้อยละ)</p>
                <div className="iur-table-scroll">
                  <table className="iur-table">
                    <thead><tr><th>ผลิตภัณฑ์</th>{BLOOD_GROUPS.map((group) => <th key={group} className="iur-number">{group}</th>)}<th className="iur-number">หมู่อื่น/ไม่ระบุ</th></tr></thead>
                    <tbody>{products.map((productCode) => {
                      const otherGroups = productRows.filter((row) => row.productCode === productCode && !BLOOD_GROUPS.includes(row.bloodType));
                      const otherIssued = otherGroups.reduce((sum, row) => sum + row.breakdown.issued, 0);
                      return (
                        <tr key={productCode}>
                          <td>{productCode}</td>
                          {BLOOD_GROUPS.map((group) => {
                            const cell = productRows.find((row) => row.productCode === productCode && row.bloodType === group);
                            return <td key={group} className="iur-number">{cell ? <><b>{numberFmt(cell.breakdown.issued)}</b><span className="iur-sub">ให้ผู้ป่วย {numberFmt(cell.breakdown.transfused)} ({percentFmt(cell.breakdown.transfusedPercent)})</span></> : "—"}</td>;
                          })}
                          <td className="iur-number">{otherIssued ? numberFmt(otherIssued) : "—"}</td>
                        </tr>
                      );
                    })}</tbody>
                  </table>
                </div>
              </section>

              <section className="iur-panel" aria-labelledby="iur-items-title">
                <h3 id="iur-items-title"><Icon name="clipboard" size={18} />รายถุง</h3>
                {report.isTruncated && <div className="iur-warning" role="status">แสดง {numberFmt(items.length)} จาก {numberFmt(report.totalMatched)} ถุง (จำกัด {numberFmt(report.limit)} แถว) ยอดสรุปด้านบนคำนวณจากข้อมูลทั้งหมด กรุณาจำกัดช่วงวันที่เพื่อดูรายถุงครบ</div>}
                <div className="iur-table-scroll">
                  <table className="iur-table">
                    <thead><tr><th>เลขถุง</th><th>ผลิตภัณฑ์</th><th>หมู่เลือด</th><th>รพ.ปลายทาง</th><th>วันที่รับ</th><th>วันหมดอายุ</th><th className="iur-number">จำนวนวันตั้งแต่รับ</th><th>สถานะ</th></tr></thead>
                    <tbody>{items.map((row) => (
                      <tr key={row.bloodUnitId}>
                        <td>{row.bagNumber || "—"}</td>
                        <td>{row.productName ? `${row.productCode} – ${row.productName}` : row.productCode || "—"}</td>
                        <td>{row.bloodType || "—"}</td>
                        <td>{row.hospitalName}</td>
                        <td>{formatDateTime(row.receivedAt)}</td>
                        <td>{formatDate(row.expiryDate)}{row.isEstimatedExpiry && <span className="iur-estimated">วันหมดอายุประมาณการ</span>}</td>
                        <td className="iur-number">{numberFmt(row.daysSinceReceived)}</td>
                        <td><CategoryTag row={row} /></td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          <section className="iur-limitations" aria-labelledby="iur-limit-title">
            <h3 id="iur-limit-title"><Icon name="warning" size={18} />ข้อจำกัดของข้อมูล</h3>
            <ul>{limitations.map((line) => <li key={line}>{line}</li>)}</ul>
          </section>
        </>
      )}
    </section>
  );
}
