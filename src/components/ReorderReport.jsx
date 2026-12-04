import { useState } from "react";
import * as XLSX from "xlsx";
import Icon from "./Icon";
import { apiFetch } from "../api/apiClient";
import "./ReorderReport.css";

const DESCRIPTION =
  "ติดตามการกด Re-order ต่อเวลารับเลือดของใบที่เลยกำหนดรับ (Pickup Deadline) ว่ามาจากโรงพยาบาลใด เลยกำหนดรับครั้งแรกไปนานเท่าไรก่อนกด และหลัง Re-order มารับเลือดจริงหรือไม่ ใช้ประกอบการพิจารณาระยะเวลารับเลือดที่เหมาะสมของแต่ละโรงพยาบาล";

const OUTCOME_META = {
  pickedUp: { label: "มารับแล้ว", icon: "deliveryTruck" },
  waiting: { label: "รอรับ (ยังไม่เลยกำหนด)", icon: "hourglass" },
  expiredAgain: { label: "เลยกำหนดรับอีกครั้ง", icon: "alarmClock" },
  cancelled: { label: "ถูกยกเลิก/คืนสต๊อก", icon: "error" },
  other: { label: "สถานะอื่น", icon: "note" },
};

const numberFmt = (value) => (Number(value) || 0).toLocaleString("th-TH");
const formatGap = (minutes) => {
  if (minutes == null || Number.isNaN(Number(minutes))) return "—";
  const total = Math.max(0, Math.round(Number(minutes)));
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const mins = total % 60;
  const parts = [];
  if (days) parts.push(`${days} วัน`);
  if (hours) parts.push(`${hours} ชม.`);
  if (mins || parts.length === 0) parts.push(`${mins} นาที`);
  return parts.join(" ");
};
const gapHours = (minutes) =>
  minutes == null ? "" : Math.round((Number(minutes) / 60) * 10) / 10;
// แปลงเฉพาะส่วนวันที่ (YYYY-MM-DD) เป็นเวลาท้องถิ่น; th-TH แสดง พ.ศ. ให้แล้ว ห้ามบวก 543 ซ้ำ
const toLocalDate = (value) => {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : null;
};
const formatLongDate = (value) => {
  const date = toLocalDate(value);
  return date
    ? date.toLocaleDateString("th-TH", { day: "numeric", month: "long", year: "numeric" })
    : "ไม่กำหนด";
};
// เวลาใน log เป็นเวลาเครื่องเซิร์ฟเวอร์ ("yyyy-MM-dd HH:mm:ss" หรือ ISO ไม่มีโซน) แสดงตามค่าที่บันทึก
const parseServerDateTime = (value) => {
  const match = String(value || "").match(
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/,
  );
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match;
  return new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s || 0));
};
const formatDateTime = (value) => {
  const date = parseServerDateTime(value);
  return date
    ? `${date.toLocaleString("th-TH", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })} น.`
    : "—";
};
const todayInput = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};
const actorLabel = (row) =>
  row.actorIsHub ? "โรงพยาบาลศูนย์ (HUB)" : `${row.actorHospitalName} (เจ้าของใบ)`;

function EmptyState({ children }) {
  return (
    <div className="ror-empty" role="status">
      <Icon name="emptyInbox" size={30} />
      <span>{children}</span>
    </div>
  );
}

function OutcomeTag({ outcome }) {
  return (
    <span className={`ror-tag ror-tag-${outcome}`}>
      {OUTCOME_META[outcome]?.label || outcome}
    </span>
  );
}

export default function ReorderReport({ apiBaseUrl, currentUser, hospitals = [] }) {
  const isHubAdmin =
    String(currentUser?.role || currentUser?.Role || "").toUpperCase() === "HUB_ADMIN";
  const [filters, setFilters] = useState({ startDate: "", endDate: "", hospitalId: "" });
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const updateFilter = (key) => (event) =>
    setFilters((current) => ({ ...current, [key]: event.target.value }));

  const loadReport = async (event) => {
    event?.preventDefault();
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ limit: "2000" });
      if (filters.startDate) params.set("startDate", filters.startDate);
      if (filters.endDate) params.set("endDate", filters.endDate);
      if (isHubAdmin && filters.hospitalId) params.set("hospitalId", filters.hospitalId);
      const response = await apiFetch(`${apiBaseUrl}/api/reports/reorders?${params.toString()}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success)
        throw new Error(body?.message || `โหลดรายงานไม่สำเร็จ (HTTP ${response.status})`);
      setReport(body);
    } catch (loadError) {
      setReport(null);
      setError(loadError?.message || "เกิดข้อผิดพลาดในการโหลดรายงาน");
    } finally {
      setLoading(false);
    }
  };

  const totals = report?.totals;
  const reorders = Number(totals?.reorders) || 0;
  const requests = Number(totals?.requests) || 0;
  const maxPerRequest = report?.maxReorderPerRequest || 3;
  const byOutcome = report?.byOutcome || [];
  const byGapBucket = report?.byGapBucket || [];
  const byReorderNo = report?.byReorderNo || [];
  const byHospital = report?.byHospital || [];
  const items = report?.items || [];
  const limitations = report?.limitations || [];
  const periodText = report
    ? `${formatLongDate(report.filters?.startDate)} ถึง ${formatLongDate(report.filters?.endDate)}`
    : "";
  const pickedUpPercent = requests
    ? Math.round(((Number(totals?.pickedUpRequests) || 0) / requests) * 1000) / 10
    : null;

  const exportExcel = () => {
    if (!report) return;
    const summarySheet = [
      { "รายการ": "จำนวนครั้งที่ Re-order", "ค่า": reorders },
      { "รายการ": "จำนวนใบคำขอที่ Re-order", "ค่า": requests },
      { "รายการ": "กดโดยโรงพยาบาลเจ้าของใบ (ครั้ง)", "ค่า": totals?.byOwnHospital ?? 0 },
      { "รายการ": "กดโดยโรงพยาบาลศูนย์ (ครั้ง)", "ค่า": totals?.byHub ?? 0 },
      { "รายการ": `ใบที่ Re-order ครบ ${maxPerRequest} ครั้ง`, "ค่า": totals?.requestsAtMax ?? 0 },
      { "รายการ": "ระยะห่างเฉลี่ยจากกำหนดรับครั้งแรก (ชม.)", "ค่า": gapHours(totals?.avgGapFromOriginalMinutes) },
      { "รายการ": "ระยะห่างสูงสุดจากกำหนดรับครั้งแรก (ชม.)", "ค่า": gapHours(totals?.maxGapFromOriginalMinutes) },
      { "รายการ": "ชั่วโมงที่ต่อรวม", "ค่า": totals?.totalExtendHours ?? 0 },
      ...byOutcome.map((row) => ({ "รายการ": `ผลลัพธ์: ${OUTCOME_META[row.outcome]?.label || row.outcome} (ใบ)`, "ค่า": row.requests })),
      { "รายการ": `ช่วงวันที่กด Re-order: ${periodText}`, "ค่า": "" },
    ];
    const hospitalSheet = byHospital.map((row) => ({
      "โรงพยาบาลเจ้าของใบ": row.hospitalName,
      "Re-order (ครั้ง)": row.reorders,
      "ใบคำขอ": row.requests,
      "กดเอง (ครั้ง)": row.byOwnHospital,
      "HUB กดให้ (ครั้ง)": row.byHub,
      [`ใบที่ครบ ${maxPerRequest} ครั้ง`]: row.requestsAtMax,
      "ใบที่มารับแล้ว": row.pickedUpRequests,
      "ระยะห่างเฉลี่ย (ชม.)": gapHours(row.avgGapFromOriginalMinutes),
      "ระยะห่างสูงสุด (ชม.)": gapHours(row.maxGapFromOriginalMinutes),
      "ชั่วโมงที่ต่อรวม": row.totalExtendHours,
    }));
    const itemSheet = items.map((row) => ({
      "เวลาที่กด": formatDateTime(row.reorderedAt),
      "ใบคำขอ": `#${row.requestId}`,
      "โรงพยาบาลเจ้าของใบ": row.requestingHospitalName,
      "ผู้กด": actorLabel(row),
      "ครั้งที่": row.reorderNo ?? "",
      "กำหนดรับครั้งแรก": formatDateTime(row.originalDeadline),
      "กำหนดรับก่อนกด": formatDateTime(row.previousDeadline),
      "กำหนดรับใหม่": formatDateTime(row.newDeadline),
      "ต่อ (ชม.)": row.extendHours ?? "",
      "ระยะห่างจากกำหนดรับครั้งแรก (นาที)": row.gapFromOriginalMinutes ?? "",
      "ระยะห่างจากกำหนดรับครั้งแรก": formatGap(row.gapFromOriginalMinutes),
      "ผลิตภัณฑ์": row.productCode || "—",
      "หมู่เลือด": row.bloodType || "—",
      "จำนวนอนุมัติ": row.approvedQuantity ?? "",
      "สถานะปัจจุบัน": row.currentStatus || "—",
      "ผลลัพธ์": OUTCOME_META[row.outcome]?.label || row.outcome,
    }));
    if (report.isTruncated)
      itemSheet.push({
        "เวลาที่กด": `แสดง ${numberFmt(items.length)} จาก ${numberFmt(report.totalMatched)} รายการ (จำกัด ${numberFmt(report.limit)} แถว) ยอดสรุปในชีตอื่นคำนวณจากข้อมูลทั้งหมด`,
      });
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(summarySheet), "สรุป");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(hospitalSheet.length ? hospitalSheet : [{ "หมายเหตุ": "ไม่มีข้อมูล" }]), "ราย รพ.");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(itemSheet.length ? itemSheet : [{ "หมายเหตุ": "ไม่มีข้อมูล" }]), "รายการ Re-order");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(limitations.map((line) => ({ "ข้อจำกัดของข้อมูล": line }))), "ข้อจำกัดของข้อมูล");
    XLSX.writeFile(workbook, `reorder-report-${todayInput()}.xlsx`);
  };

  return (
    <section className="ror-root" aria-label="รายงาน Re-order ต่อเวลารับเลือด">
      <div className="ror-heading">
        <p>{DESCRIPTION}</p>
      </div>

      <form className="ror-filters" onSubmit={loadReport}>
        <label>
          <span>วันที่กด Re-order ตั้งแต่</span>
          <input type="date" value={filters.startDate} max={filters.endDate || undefined} onChange={updateFilter("startDate")} />
        </label>
        <label>
          <span>ถึง</span>
          <input type="date" value={filters.endDate} min={filters.startDate || undefined} onChange={updateFilter("endDate")} />
        </label>
        {isHubAdmin && (
          <label>
            <span>โรงพยาบาลเจ้าของใบ</span>
            <select value={filters.hospitalId} onChange={updateFilter("hospitalId")}>
              <option value="">ทุกโรงพยาบาล</option>
              {hospitals
                .filter((hospital) => String(hospital.type || "").toUpperCase() !== "HUB")
                .map((hospital) => (
                  <option key={hospital.id} value={hospital.id}>{hospital.name}</option>
                ))}
            </select>
          </label>
        )}
        <button type="submit" disabled={loading}>
          <Icon name="search" size={16} />
          {loading ? "กำลังโหลด…" : "แสดงรายงาน"}
        </button>
        <button type="button" className="ror-secondary" onClick={exportExcel} disabled={!report || loading}>
          <Icon name="document" size={16} />
          ส่งออก Excel
        </button>
      </form>

      {error && (
        <div className="ror-error" role="alert">
          <Icon name="error" size={18} />
          <span>{error}</span>
        </div>
      )}
      {!report && !loading && !error && (
        <EmptyState>เลือกช่วงวันที่กด Re-order แล้วกด “แสดงรายงาน” (ไม่เลือกวันที่ = ข้อมูลทั้งหมด)</EmptyState>
      )}
      {loading && !report && <div className="ror-loading" role="status">กำลังโหลดรายงาน…</div>}

      {report && (
        <>
          <p className="ror-scope">ช่วงวันที่กด Re-order: {periodText}</p>

          <div className="ror-cards">
            <article className="ror-card ror-card-total">
              <span><Icon name="clipboard" size={16} />Re-order ทั้งหมด</span>
              <strong>{numberFmt(reorders)} ครั้ง</strong>
              <small>{numberFmt(requests)} ใบคำขอ · {numberFmt(totals?.hospitals)} โรงพยาบาล</small>
            </article>
            <article className="ror-card ror-card-actor">
              <span><Icon name="hospital" size={16} />ผู้กด Re-order</span>
              <strong>{numberFmt(totals?.byOwnHospital)} / {numberFmt(totals?.byHub)}</strong>
              <small>โรงพยาบาลเจ้าของใบกดเอง / HUB กดให้ (ครั้ง)</small>
            </article>
            <article className="ror-card ror-card-gap">
              <span><Icon name="stopwatch" size={16} />เลยกำหนดรับครั้งแรกเฉลี่ย</span>
              <strong>{formatGap(totals?.avgGapFromOriginalMinutes)}</strong>
              <small>สูงสุด {formatGap(totals?.maxGapFromOriginalMinutes)} ก่อนกด Re-order</small>
            </article>
            <article className="ror-card ror-card-picked">
              <span><Icon name="deliveryTruck" size={16} />มารับเลือดหลัง Re-order</span>
              <strong>{numberFmt(totals?.pickedUpRequests)} ใบ</strong>
              <small>{pickedUpPercent == null ? "—" : `${pickedUpPercent.toLocaleString("th-TH")}% ของใบที่ Re-order`}</small>
            </article>
            <article className="ror-card ror-card-max">
              <span><Icon name="warning" size={16} />Re-order ครบ {maxPerRequest} ครั้ง</span>
              <strong>{numberFmt(totals?.requestsAtMax)} ใบ</strong>
              <small>ต่อเวลารวม {numberFmt(totals?.totalExtendHours)} ชม.</small>
            </article>
          </div>

          {reorders === 0 ? (
            <EmptyState>ไม่พบการ Re-order ตามตัวกรองที่เลือก</EmptyState>
          ) : (
            <>
              <section className="ror-panel" aria-labelledby="ror-hospital-title">
                <h3 id="ror-hospital-title"><Icon name="hospital" size={18} />สรุปรายโรงพยาบาลเจ้าของใบคำขอ</h3>
                <div className="ror-table-scroll">
                  <table className="ror-table">
                    <thead>
                      <tr>
                        <th>โรงพยาบาล</th>
                        <th className="ror-number">Re-order (ครั้ง)</th>
                        <th className="ror-number">ใบคำขอ</th>
                        <th className="ror-number">กดเอง</th>
                        <th className="ror-number">HUB กดให้</th>
                        <th className="ror-number">ครบ {maxPerRequest} ครั้ง</th>
                        <th className="ror-number">มารับแล้ว (ใบ)</th>
                        <th className="ror-number">เลยกำหนดครั้งแรกเฉลี่ย</th>
                        <th className="ror-number">สูงสุด</th>
                      </tr>
                    </thead>
                    <tbody>
                      {byHospital.map((row) => (
                        <tr key={row.hospitalId}>
                          <td>{row.hospitalName}</td>
                          <td className="ror-number">{numberFmt(row.reorders)}</td>
                          <td className="ror-number">{numberFmt(row.requests)}</td>
                          <td className="ror-number">{numberFmt(row.byOwnHospital)}</td>
                          <td className="ror-number">{numberFmt(row.byHub)}</td>
                          <td className="ror-number">{numberFmt(row.requestsAtMax)}</td>
                          <td className="ror-number">{numberFmt(row.pickedUpRequests)}</td>
                          <td className="ror-number">{formatGap(row.avgGapFromOriginalMinutes)}</td>
                          <td className="ror-number">{formatGap(row.maxGapFromOriginalMinutes)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <div className="ror-split">
                <section className="ror-panel" aria-labelledby="ror-gap-title">
                  <h3 id="ror-gap-title"><Icon name="stopwatch" size={18} />ระยะห่างจากกำหนดรับครั้งแรกถึงวันที่กด</h3>
                  <table className="ror-table ror-table-compact">
                    <thead><tr><th>ช่วงเวลา</th><th className="ror-number">ครั้ง</th></tr></thead>
                    <tbody>
                      {byGapBucket.map((row) => (
                        <tr key={row.key}><td>{row.label}</td><td className="ror-number">{numberFmt(row.count)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </section>
                <section className="ror-panel" aria-labelledby="ror-no-title">
                  <h3 id="ror-no-title"><Icon name="clipboard" size={18} />ครั้งที่ Re-order</h3>
                  <table className="ror-table ror-table-compact">
                    <thead><tr><th>ครั้งที่</th><th className="ror-number">ครั้ง</th></tr></thead>
                    <tbody>
                      {byReorderNo.map((row) => (
                        <tr key={row.reorderNo}><td>ครั้งที่ {row.reorderNo}</td><td className="ror-number">{numberFmt(row.count)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </section>
                <section className="ror-panel" aria-labelledby="ror-outcome-title">
                  <h3 id="ror-outcome-title"><Icon name="deliveryTruck" size={18} />ผลลัพธ์หลัง Re-order (ใบ)</h3>
                  <table className="ror-table ror-table-compact">
                    <thead><tr><th>ผลลัพธ์</th><th className="ror-number">ใบ</th></tr></thead>
                    <tbody>
                      {byOutcome.map((row) => (
                        <tr key={row.outcome}><td><OutcomeTag outcome={row.outcome} /></td><td className="ror-number">{numberFmt(row.requests)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              </div>

              <section className="ror-panel" aria-labelledby="ror-items-title">
                <h3 id="ror-items-title"><Icon name="clipboard" size={18} />รายการ Re-order</h3>
                {report.isTruncated && (
                  <div className="ror-warning" role="status">
                    แสดง {numberFmt(items.length)} จาก {numberFmt(report.totalMatched)} รายการ (จำกัด {numberFmt(report.limit)} แถว) ยอดสรุปด้านบนคำนวณจากข้อมูลทั้งหมด กรุณาจำกัดช่วงวันที่เพื่อดูรายการครบ
                  </div>
                )}
                <div className="ror-table-scroll">
                  <table className="ror-table">
                    <thead>
                      <tr>
                        <th>เวลาที่กด</th>
                        <th>ใบคำขอ</th>
                        <th>โรงพยาบาลเจ้าของใบ</th>
                        <th>ผู้กด</th>
                        <th className="ror-number">ครั้งที่</th>
                        <th>กำหนดรับครั้งแรก</th>
                        <th>กำหนดรับใหม่</th>
                        <th className="ror-number">ต่อ</th>
                        <th className="ror-number">เลยกำหนดครั้งแรก</th>
                        <th>ผลิตภัณฑ์ / หมู่</th>
                        <th>ผลลัพธ์</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((row) => (
                        <tr key={row.logId}>
                          <td>{formatDateTime(row.reorderedAt)}</td>
                          <td>#{row.requestId}</td>
                          <td>{row.requestingHospitalName}</td>
                          <td>{actorLabel(row)}</td>
                          <td className="ror-number">{row.reorderNo ? `${row.reorderNo}/${maxPerRequest}` : "—"}</td>
                          <td>{formatDateTime(row.originalDeadline)}</td>
                          <td>{formatDateTime(row.newDeadline)}</td>
                          <td className="ror-number">{row.extendHours != null ? `${row.extendHours} ชม.` : "—"}</td>
                          <td className="ror-number">{formatGap(row.gapFromOriginalMinutes)}</td>
                          <td>{row.productCode || "—"} / {row.bloodType || "—"}{row.approvedQuantity != null && <span className="ror-sub">{numberFmt(row.approvedQuantity)} ถุง</span>}</td>
                          <td><OutcomeTag outcome={row.outcome} /><span className="ror-sub">{row.currentStatus || "—"}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          <section className="ror-limitations" aria-labelledby="ror-limit-title">
            <h3 id="ror-limit-title"><Icon name="warning" size={18} />ข้อจำกัดของข้อมูล</h3>
            <ul>
              {limitations.map((line) => <li key={line}>{line}</li>)}
              {Number(totals?.unparsedLogs) > 0 && (
                <li>มี {numberFmt(totals.unparsedLogs)} รายการที่อ่านรายละเอียดไม่ได้ จึงไม่ถูกนำไปคำนวณระยะห่าง</li>
              )}
            </ul>
          </section>
        </>
      )}
    </section>
  );
}
