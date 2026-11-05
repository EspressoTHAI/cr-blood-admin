import { useState } from "react";
import * as XLSX from "xlsx";
import Icon from "./Icon";
import { apiFetch } from "../api/apiClient";
import "./RationalUseReport.css";

const DEFAULT_MIN_SAMPLE = 5;
const CLINICAL_NOTE = "เกณฑ์การให้เลือดที่เหมาะสมขึ้นกับแนวปฏิบัติและดุลยพินิจทางคลินิก รายงานนี้แสดงการกระจายของข้อมูลเท่านั้น";
const ISSUED_UNUSED_HINT = "ดูอัตราการใช้ถุงที่ได้รับได้ที่รายงานถุงที่จ่ายแล้วยังไม่มีบันทึกการใช้";

const numberFmt = (value) => (Number(value) || 0).toLocaleString("th-TH");
const percentFmt = (value) => (value == null ? "—" : `${Number(value).toLocaleString("th-TH", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);
// วันที่แบบ YYYY-MM-DD แปลงเป็นเวลาท้องถิ่นเอง เพื่อไม่ให้เลื่อนวันจาก UTC; th-TH แสดง พ.ศ. ให้อยู่แล้ว ไม่ต้องบวก 543
const formatDateOnly = (value) => {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return "ไม่กำหนด";
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString("th-TH", { day: "numeric", month: "long", year: "numeric" });
};
const todayInput = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};
const hospitalTypeLabel = (type) => ({ HUB: "รพ.แม่ข่าย (HUB)", NODE: "รพ.ลูกข่าย (NODE)", COMMUNITY: "รพช. (COMMUNITY)" }[String(type || "").toUpperCase()] || type || "—");

function EmptyState({ children }) {
  return <div className="rur-empty" role="status"><Icon name="emptyInbox" size={30} /><span>{children}</span></div>;
}

function LowSampleBadge() {
  return <span className="rur-low-sample">ข้อมูลน้อย</span>;
}

function HbDistributionTable({ caption, buckets, groups, labelHeader, minimumSample }) {
  return (
    <div className="rur-table-scroll">
      <table className="rur-table rur-hb-table">
        <caption className="rur-visually-hidden">{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{labelHeader}</th>
            <th scope="col" className="rur-number">n</th>
            {buckets.map((bucket) => <th scope="col" key={bucket.key} className="rur-number">{bucket.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => (
            <tr key={group.key} className={group.lowSample ? "rur-row-low" : undefined}>
              <th scope="row">
                <span className="rur-row-label">{group.label}</span>
                {group.hospitalType && <small>{hospitalTypeLabel(group.hospitalType)}</small>}
              </th>
              <td className="rur-number">
                {numberFmt(group.n)}
                {group.lowSample && <><br /><LowSampleBadge /></>}
              </td>
              {buckets.map((bucket) => {
                const cell = group.buckets?.find((item) => item.key === bucket.key) || { count: 0, percent: null };
                return (
                  <td key={bucket.key} className="rur-number">
                    <span className="rur-count">{numberFmt(cell.count)}</span>
                    <span className="rur-percent">{group.n > 0 ? percentFmt(cell.percent) : "—"}</span>
                    {group.n > 0 && <span className="rur-bar" aria-hidden="true"><i style={{ width: `${Math.max(0, Math.min(100, Number(cell.percent) || 0))}%` }} /></span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="rur-help">ตัวเลขบน = จำนวนคำขอ ตัวเลขล่าง = ร้อยละของ n ในแถวนั้น · แถวที่ n น้อยกว่า {numberFmt(minimumSample)} ขึ้นป้าย “ข้อมูลน้อย” และร้อยละอาจคลาดเคลื่อนสูง</p>
    </div>
  );
}

export default function RationalUseReport({ apiBaseUrl, currentUser, hospitals = [] }) {
  const isHubAdmin = String(currentUser?.role || currentUser?.Role || "").toUpperCase() === "HUB_ADMIN";
  const [filters, setFilters] = useState({ startDate: "", endDate: "", hospitalId: "", productCode: "" });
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
      if (filters.productCode) params.set("productCode", filters.productCode);
      const response = await apiFetch(`${apiBaseUrl}/api/reports/rational-use?${params.toString()}`);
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

  const mix = report?.requestTypeMix;
  const network = mix?.network;
  const mixRows = mix?.byHospital || [];
  const hb = report?.hbDistribution;
  const buckets = hb?.buckets || [];
  const minimumSample = hb?.minimumSample ?? DEFAULT_MIN_SAMPLE;
  const hbOverallGroups = hb ? [hb.overall, ...(hb.byUrgency || [])].filter(Boolean) : [];
  const hbHospitalGroups = (hb?.byHospital || []).map((row) => ({ ...row.distribution, key: `h-${row.hospitalId}`, label: row.hospitalName, hospitalType: row.hospitalType }));
  const productOptions = report?.productOptions || [];
  const limitations = report?.limitations || [];
  const periodText = report ? `${formatDateOnly(report.filters?.startDate)} ถึง ${formatDateOnly(report.filters?.endDate)}` : "";

  const exportExcel = () => {
    if (!report) return;
    const mixToRow = (name, type, value) => ({
      "โรงพยาบาล": name,
      "ประเภท รพ.": type,
      "คำขอสำรองคลัง (ใบ)": value.stockRequests,
      "ถุงที่ขอ สำรองคลัง": value.stockBags,
      "คำขอรายผู้ป่วย (ใบ)": value.patientRequests,
      "ถุงที่ขอ รายผู้ป่วย": value.patientBags,
      "คำขอทั้งหมด (ใบ)": value.totalRequests,
      "ถุงที่ขอทั้งหมด": value.totalBags,
      "ร้อยละใบคำขอ สำรองคลัง": value.stockRequestPercent ?? "",
      "ร้อยละใบคำขอ รายผู้ป่วย": value.patientRequestPercent ?? "",
      "ร้อยละถุง สำรองคลัง": value.stockBagPercent ?? "",
      "ร้อยละถุง รายผู้ป่วย": value.patientBagPercent ?? "",
    });
    const mixSheet = [
      ...mixRows.map((row) => mixToRow(row.hospitalName, hospitalTypeLabel(row.hospitalType), row.mix)),
      ...(network ? [mixToRow("รวมทั้งเครือข่าย", "", network)] : []),
    ];
    const hbToRow = (group, header) => {
      const row = { [header]: group.label, n: group.n, "หมายเหตุ": group.lowSample ? "ข้อมูลน้อย" : "" };
      buckets.forEach((bucket) => {
        const cell = group.buckets?.find((item) => item.key === bucket.key) || {};
        row[`${bucket.label} (จำนวน)`] = cell.count ?? 0;
        row[`${bucket.label} (ร้อยละ)`] = cell.percent ?? "";
      });
      return row;
    };
    const infoSheet = [
      { "หัวข้อ": "ช่วงวันที่ (วันสร้างคำขอ)", "รายละเอียด": periodText },
      { "หัวข้อ": "ตัวกรองผลิตภัณฑ์ (ส่วนที่ 1)", "รายละเอียด": report.filters?.productCode || "ทุกผลิตภัณฑ์" },
      { "หัวข้อ": "ส่วนที่ 2", "รายละเอียด": "ส่วนนี้แสดงเฉพาะ PRC เสมอ (คำขอ Patient)" },
      { "หัวข้อ": "คำขอที่ไม่ระบุผลิตภัณฑ์", "รายละเอียด": `${numberFmt(hb?.patientRequestsWithoutProduct)} รายการ (ไม่นับเป็น PRC)` },
      { "หัวข้อ": "หมายเหตุทางคลินิก", "รายละเอียด": CLINICAL_NOTE },
      ...limitations.map((line) => ({ "หัวข้อ": "ข้อจำกัดของข้อมูล", "รายละเอียด": line })),
    ];
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(mixSheet.length ? mixSheet : [{ "หมายเหตุ": "ไม่มีข้อมูล" }]), "สัดส่วนประเภทคำขอ");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(hbOverallGroups.length ? hbOverallGroups.map((group) => hbToRow(group, "กลุ่ม")) : [{ "หมายเหตุ": "ไม่มีข้อมูล" }]), "Hb ตามความเร่งด่วน");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(hbHospitalGroups.length ? hbHospitalGroups.map((group) => hbToRow(group, "โรงพยาบาล")) : [{ "หมายเหตุ": "ไม่มีข้อมูล" }]), "Hb ราย รพ.");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(infoSheet), "ข้อจำกัดของข้อมูล");
    XLSX.writeFile(workbook, `rational-use-${todayInput()}.xlsx`);
  };

  return (
    <section className="rur-root" aria-label="ข้อมูลประกอบการใช้เลือดอย่างสมเหตุผล">
      <div className="rur-heading">
        <div>
          <h2><Icon name="syringe" size={22} />ข้อมูลประกอบการใช้เลือดอย่างสมเหตุผล</h2>
          <p>สัดส่วนคำขอสำรองคลังกับรายผู้ป่วย และการกระจายระดับ Hb ก่อนขอเลือด PRC · นับเฉพาะคำขอที่สถานะไม่ใช่ Rejected หรือ Cancelled</p>
        </div>
      </div>

      <form className="rur-filters" onSubmit={loadReport}>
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
        <label><span>ผลิตภัณฑ์ (ส่วนที่ 1)</span>
          <select value={filters.productCode} onChange={updateFilter("productCode")}>
            <option value="">ทุกผลิตภัณฑ์</option>
            {productOptions.map((product) => <option key={product.productCode} value={product.productCode}>{product.productName ? `${product.productCode} – ${product.productName}` : product.productCode}</option>)}
          </select>
        </label>
        <button type="submit" disabled={loading}><Icon name="search" size={16} />{loading ? "กำลังโหลด…" : "แสดงรายงาน"}</button>
        <button type="button" className="rur-secondary" onClick={exportExcel} disabled={!report || loading}><Icon name="document" size={16} />ส่งออก Excel</button>
      </form>

      {error && <div className="rur-error" role="alert"><Icon name="error" size={18} /><span>{error}</span></div>}
      {!report && !loading && !error && <EmptyState>เลือกช่วงวันที่และตัวกรอง แล้วกด “แสดงรายงาน” (ไม่เลือกวันที่ = ข้อมูลทั้งหมด)</EmptyState>}
      {loading && !report && <div className="rur-loading" role="status">กำลังโหลดรายงาน…</div>}

      {report && (
        <>
          <p className="rur-scope">ช่วงวันที่สร้างคำขอ: {periodText} · ประเมินข้อมูล ณ {new Date(report.evaluatedAt).toLocaleString("th-TH", { dateStyle: "long", timeStyle: "short" })}</p>

          <section className="rur-panel" aria-labelledby="rur-mix-title">
            <h3 id="rur-mix-title"><Icon name="chart" size={18} />ส่วนที่ 1: สัดส่วนคำขอ “สำรองคลัง (Stock)” กับ “รายผู้ป่วย (Patient)”</h3>
            <p className="rur-help">ใช้คอลัมน์ request_type · {mix?.productFilterApplied ? `เฉพาะผลิตภัณฑ์ ${report.filters?.productCode}` : "ทุกผลิตภัณฑ์"}</p>
            {!network || network.totalRequests === 0 ? <EmptyState>ไม่พบคำขอตามตัวกรองที่เลือก</EmptyState> : (
              <div className="rur-table-scroll">
                <table className="rur-table">
                  <thead>
                    <tr>
                      <th scope="col" rowSpan="2">โรงพยาบาล</th>
                      <th scope="colgroup" colSpan="3" className="rur-center">สำรองคลัง (Stock)</th>
                      <th scope="colgroup" colSpan="3" className="rur-center">รายผู้ป่วย (Patient)</th>
                      <th scope="colgroup" colSpan="2" className="rur-center">รวม</th>
                    </tr>
                    <tr>
                      <th scope="col" className="rur-number">ใบคำขอ</th><th scope="col" className="rur-number">ถุงที่ขอ</th><th scope="col" className="rur-number">ร้อยละ (ใบ / ถุง)</th>
                      <th scope="col" className="rur-number">ใบคำขอ</th><th scope="col" className="rur-number">ถุงที่ขอ</th><th scope="col" className="rur-number">ร้อยละ (ใบ / ถุง)</th>
                      <th scope="col" className="rur-number">ใบคำขอ</th><th scope="col" className="rur-number">ถุงที่ขอ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {mixRows.map((row) => (
                      <tr key={row.hospitalId}>
                        <th scope="row"><span className="rur-row-label">{row.hospitalName}</span><small>{hospitalTypeLabel(row.hospitalType)}</small></th>
                        <td className="rur-number">{numberFmt(row.mix.stockRequests)}</td><td className="rur-number">{numberFmt(row.mix.stockBags)}</td><td className="rur-number">{percentFmt(row.mix.stockRequestPercent)} / {percentFmt(row.mix.stockBagPercent)}</td>
                        <td className="rur-number">{numberFmt(row.mix.patientRequests)}</td><td className="rur-number">{numberFmt(row.mix.patientBags)}</td><td className="rur-number">{percentFmt(row.mix.patientRequestPercent)} / {percentFmt(row.mix.patientBagPercent)}</td>
                        <td className="rur-number">{numberFmt(row.mix.totalRequests)}</td><td className="rur-number">{numberFmt(row.mix.totalBags)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row">รวมทั้งเครือข่าย{report.scope?.filteredHospitalId ? " (ตามขอบเขตที่เลือก)" : ""}</th>
                      <td className="rur-number">{numberFmt(network.stockRequests)}</td><td className="rur-number">{numberFmt(network.stockBags)}</td><td className="rur-number">{percentFmt(network.stockRequestPercent)} / {percentFmt(network.stockBagPercent)}</td>
                      <td className="rur-number">{numberFmt(network.patientRequests)}</td><td className="rur-number">{numberFmt(network.patientBags)}</td><td className="rur-number">{percentFmt(network.patientRequestPercent)} / {percentFmt(network.patientBagPercent)}</td>
                      <td className="rur-number">{numberFmt(network.totalRequests)}</td><td className="rur-number">{numberFmt(network.totalBags)}</td>
                    </tr>
                  </tfoot>
                </table>
                {network.otherRequests > 0 && <p className="rur-help">มีคำขอ {numberFmt(network.otherRequests)} ใบที่ request_type ไม่ใช่ Stock หรือ Patient รวมอยู่ในคอลัมน์ “รวม” เท่านั้น</p>}
              </div>
            )}
          </section>

          <section className="rur-panel" aria-labelledby="rur-hb-title">
            <h3 id="rur-hb-title"><Icon name="bloodDrop" size={18} />ส่วนที่ 2: ระดับ Hb ก่อนขอเลือด PRC</h3>
            <div className="rur-note" role="note"><Icon name="note" size={16} /><span>{CLINICAL_NOTE}</span></div>
            <p className="rur-help"><b>ส่วนนี้แสดงเฉพาะ PRC เสมอ</b> (คำขอ Patient ที่ product_code = PRC ไม่ใช้ตัวกรองผลิตภัณฑ์) · ใช้ค่า hb_level ที่กรอกตอนขอเลือด</p>
            {Number(hb?.patientRequestsWithoutProduct) > 0 && <p className="rur-help">หมายเหตุ: คำขอที่ไม่ระบุผลิตภัณฑ์ {numberFmt(hb.patientRequestsWithoutProduct)} รายการ ไม่ได้นับรวมในส่วนนี้</p>}
            {!hb || hb.overall?.n === 0 ? <EmptyState>ไม่พบคำขอ Patient ที่ขอ PRC ในช่วงที่เลือก</EmptyState> : (
              <>
                <h4>แยกตามความเร่งด่วน</h4>
                <HbDistributionTable caption="การกระจายระดับ Hb แยกตามความเร่งด่วน" buckets={buckets} groups={hbOverallGroups} labelHeader="กลุ่ม" minimumSample={minimumSample} />
                <h4>แยกรายโรงพยาบาล</h4>
                <HbDistributionTable caption="การกระจายระดับ Hb แยกรายโรงพยาบาล" buckets={buckets} groups={hbHospitalGroups} labelHeader="โรงพยาบาล" minimumSample={minimumSample} />
              </>
            )}
          </section>

          <section className="rur-limitations" aria-labelledby="rur-limit-title">
            <h3 id="rur-limit-title"><Icon name="warning" size={18} />ข้อจำกัดของข้อมูล</h3>
            <ul>{limitations.map((line) => <li key={line}>{line}</li>)}</ul>
          </section>

          <p className="rur-hint"><Icon name="lightbulb" size={16} />{ISSUED_UNUSED_HINT}</p>
        </>
      )}
    </section>
  );
}
