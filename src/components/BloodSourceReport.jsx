import { useState } from "react";
import * as XLSX from "xlsx";
import Icon from "./Icon";
import { apiFetch } from "../api/apiClient";
import "./BloodSourceReport.css";

const BLOOD_GROUPS = ["O", "A", "B", "AB"];
const DESCRIPTION =
  "รายงานนี้แสดงว่าโรงพยาบาลในจังหวัดรับโลหิตเข้าคลังจากแหล่งใดบ้าง ทั้งแบบสแกนรายถุงและแบบกรอกจำนวน (ไม่มีเลขถุง) " +
  "เพื่อดูการพึ่งพาแหล่งอื่นนอกจากโรงพยาบาลศูนย์และสภากาชาดไทย ประกอบการประเมินความเพียงพอของโลหิตในจังหวัด";

const numberFmt = (value) => (Number(value) || 0).toLocaleString("th-TH");
const percentFmt = (value) =>
  value == null
    ? "—"
    : `${Number(value).toLocaleString("th-TH", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
const toLocalDate = (value) => {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
};
const formatLongDate = (value) => {
  const date = toLocalDate(value);
  return date ? date.toLocaleDateString("th-TH", { day: "numeric", month: "long", year: "numeric" }) : "ไม่กำหนด";
};
const formatDateTime = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : `${date.toLocaleString("th-TH", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })} น.`;
};
const todayInput = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};
const hospitalTypeLabel = (type) => {
  const key = String(type || "").toUpperCase();
  if (key === "HUB") return "รพ.ศูนย์";
  if (key === "NODE") return "Node";
  if (key === "COMMUNITY") return "รพ.ชุมชน";
  return key || "—";
};

function EmptyState({ children }) {
  return (
    <div className="bsr-empty" role="status">
      <Icon name="emptyInbox" size={30} />
      <span>{children}</span>
    </div>
  );
}

function SourceTag({ code, type, name }) {
  return (
    <span className={`bsr-tag bsr-tag-${type}`} title={code}>
      {name || code}
    </span>
  );
}

export default function BloodSourceReport({ apiBaseUrl, currentUser, hospitals = [] }) {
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
      const response = await apiFetch(`${apiBaseUrl}/api/reports/blood-sources?${params.toString()}`);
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

  const totals = report?.totals || {};
  const totalIntake = Number(totals.totalIntake) || 0;
  const bySourceType = report?.bySourceType || [];
  const bySource = report?.bySource || [];
  const byHospital = report?.byHospital || [];
  const items = report?.items || [];
  const limitations = report?.limitations || [];
  const productOptions = report?.productOptions || [];
  const periodText = report
    ? `${formatLongDate(report.filters?.startDate)} ถึง ${formatLongDate(report.filters?.endDate)}`
    : "";
  const hasAnyData = bySource.length > 0;

  const typeMeasures = (type) => bySourceType.find((row) => row.sourceType === type)?.measures;
  const hubMeasures = typeMeasures("HUB");
  const redCrossMeasures = typeMeasures("RED_CROSS");
  const otherTypes = bySourceType.filter((row) => row.sourceType !== "HUB" && row.sourceType !== "RED_CROSS");
  const otherIntake = otherTypes.reduce((sum, row) => sum + (Number(row.measures?.totalIntake) || 0), 0);
  const otherSources = bySource.filter((row) => row.sourceType !== "HUB" && row.sourceType !== "RED_CROSS");
  const matrixSources = bySource.map((row) => row.code);

  const exportExcel = () => {
    if (!report) return;
    const summarySheet = [
      { "รายการ": "รับเข้ารวม (รายถุง + เพิ่มยอดด่วน)", "จำนวน": totalIntake },
      { "รายการ": "  สแกนรับเข้ารายถุง", "จำนวน": totals.scannedBags ?? 0 },
      { "รายการ": "  เพิ่มยอดด่วน (ไม่มีเลขถุง)", "จำนวน": totals.quickAddUnits ?? 0 },
      { "รายการ": "ปรับยอดเพิ่ม (ไม่รวมในรับเข้า)", "จำนวน": totals.adjustUp ?? 0 },
      { "รายการ": "ปรับยอดลด", "จำนวน": totals.adjustDown ?? 0 },
      { "รายการ": "ยอดคงคลังปัจจุบัน", "จำนวน": totals.currentStock ?? 0 },
      { "รายการ": `ช่วงวันที่: ${periodText}`, "จำนวน": "" },
    ];
    const typeSheet = bySourceType.map((row) => ({
      "ประเภทแหล่ง": row.label,
      "จำนวนแหล่ง": row.sourceCount,
      "รหัสแหล่ง": (row.sources || []).join(", "),
      "รับเข้ารวม": row.measures.totalIntake,
      "ร้อยละของรับเข้า": row.measures.intakePercent ?? "",
      "คงคลังปัจจุบัน": row.measures.currentStock,
    }));
    const sourceSheet = bySource.map((row) => ({
      "รหัส": row.code,
      "ชื่อแหล่ง": row.nameTh,
      "ประเภท": row.sourceType,
      "สแกนรายถุง": row.measures.scannedBags,
      "เพิ่มยอดด่วน": row.measures.quickAddUnits,
      "รับเข้ารวม": row.measures.totalIntake,
      "ร้อยละ": row.measures.intakePercent ?? "",
      "ปรับเพิ่ม": row.measures.adjustUp,
      "ปรับลด": row.measures.adjustDown,
      "คงคลังปัจจุบัน": row.measures.currentStock,
      "จำนวน รพ.ที่รับ": row.hospitalsWithIntake,
      "จำนวน รพ.ที่มีคงคลัง": row.hospitalsWithStock,
    }));
    const hospitalSheet = byHospital.flatMap((hospital) =>
      hospital.sources.map((src) => ({
        "โรงพยาบาล": hospital.hospitalName,
        "ประเภท รพ.": hospitalTypeLabel(hospital.hospitalType),
        "แหล่ง": `${src.nameTh} (${src.code})`,
        "รับเข้ารวม": src.measures.totalIntake,
        "ร้อยละของ รพ.": src.measures.intakePercent ?? "",
        "ปรับเพิ่ม": src.measures.adjustUp,
        "ปรับลด": src.measures.adjustDown,
        "คงคลังปัจจุบัน": src.measures.currentStock,
      })),
    );
    const itemSheet = items.map((row) => ({
      "วันเวลา": formatDateTime(row.occurredAt),
      "ประเภท": row.eventLabel,
      "โรงพยาบาล": row.hospitalName,
      "แหล่ง": `${row.sourceName} (${row.source})`,
      "ผลิตภัณฑ์": row.productCode,
      "หมู่เลือด": row.bloodType,
      "เลขถุง": row.bagNumber || "",
      "จำนวน": row.quantity,
      "ยอดก่อน": row.qtyBefore ?? "",
      "ยอดหลัง": row.qtyAfter ?? "",
    }));
    if (report.isTruncated)
      itemSheet.push({ "วันเวลา": `แสดง ${numberFmt(items.length)} จาก ${numberFmt(report.totalMatched)} รายการ (จำกัด ${numberFmt(report.limit)} แถว) ยอดสรุปในชีตอื่นคำนวณจากข้อมูลทั้งหมด` });
    const sheet = (rows) => XLSX.utils.json_to_sheet(rows.length ? rows : [{ "หมายเหตุ": "ไม่มีข้อมูล" }]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet(summarySheet), "สรุป");
    XLSX.utils.book_append_sheet(workbook, sheet(typeSheet), "ประเภทแหล่ง");
    XLSX.utils.book_append_sheet(workbook, sheet(sourceSheet), "รายแหล่ง");
    XLSX.utils.book_append_sheet(workbook, sheet(hospitalSheet), "ราย รพ. x แหล่ง");
    XLSX.utils.book_append_sheet(workbook, sheet(itemSheet), "รายการ");
    XLSX.utils.book_append_sheet(workbook, sheet(limitations.map((line) => ({ "ข้อจำกัดของข้อมูล": line }))), "ข้อจำกัดของข้อมูล");
    XLSX.writeFile(workbook, `blood-sources-${todayInput()}.xlsx`);
  };

  return (
    <section className="bsr-root" aria-label="รายงานแหล่งที่มาของโลหิตจังหวัด">
      <p className="bsr-intro">{DESCRIPTION}</p>

      <form className="bsr-filters" onSubmit={loadReport}>
        <label><span>วันที่รับเข้า ตั้งแต่</span><input type="date" value={filters.startDate} max={filters.endDate || undefined} onChange={updateFilter("startDate")} /></label>
        <label><span>ถึง</span><input type="date" value={filters.endDate} min={filters.startDate || undefined} onChange={updateFilter("endDate")} /></label>
        {isHubAdmin && (
          <label><span>โรงพยาบาล</span>
            <select value={filters.hospitalId} onChange={updateFilter("hospitalId")}>
              <option value="">ทุกโรงพยาบาล</option>
              {hospitals.map((hospital) => <option key={hospital.id} value={hospital.id}>{hospital.name}</option>)}
            </select>
          </label>
        )}
        <label><span>ผลิตภัณฑ์</span>
          <select value={filters.productCode} onChange={updateFilter("productCode")}>
            <option value="">ทุกผลิตภัณฑ์</option>
            {productOptions.map((product) => (
              <option key={product.productCode} value={product.productCode}>
                {product.productName ? `${product.productCode} – ${product.productName}` : product.productCode}
              </option>
            ))}
          </select>
        </label>
        <label><span>หมู่เลือด</span>
          <select value={filters.bloodType} onChange={updateFilter("bloodType")}>
            <option value="">ทุกหมู่</option>
            {BLOOD_GROUPS.map((group) => <option key={group} value={group}>{group}</option>)}
          </select>
        </label>
        <button type="submit" disabled={loading}><Icon name="search" size={16} />{loading ? "กำลังโหลด…" : "แสดงรายงาน"}</button>
        <button type="button" className="bsr-secondary" onClick={exportExcel} disabled={!report || loading}><Icon name="document" size={16} />ส่งออก Excel</button>
      </form>

      {error && <div className="bsr-error" role="alert"><Icon name="error" size={18} /><span>{error}</span></div>}
      {!report && !loading && !error && <EmptyState>เลือกช่วงวันที่และตัวกรอง แล้วกด “แสดงรายงาน” (ไม่เลือกวันที่ = ข้อมูลทั้งหมด)</EmptyState>}
      {loading && !report && <div className="bsr-loading" role="status">กำลังโหลดรายงาน…</div>}

      {report && (
        <>
          <p className="bsr-scope">
            ช่วงวันที่รับเข้า: {periodText} · ยอดคงคลัง ณ {formatDateTime(report.evaluatedAt)}
            {!isHubAdmin && " · แสดงเฉพาะโรงพยาบาลของท่าน"}
          </p>

          {(!report.movementsAvailable || !report.catalogAvailable) && (
            <div className="bsr-warning" role="status">
              ยังไม่ได้ติดตั้งตารางแหล่งที่มาของโลหิต/ประวัติยอดคลังครบ — รายงานแสดงได้บางส่วน (ดู “ข้อจำกัดของข้อมูล”)
            </div>
          )}

          <div className="bsr-cards">
            <article className="bsr-card bsr-card-total">
              <span>รับเข้ารวม</span>
              <strong>{numberFmt(totalIntake)} ถุง</strong>
              <small>สแกน {numberFmt(totals.scannedBags)} · เพิ่มยอดด่วน {numberFmt(totals.quickAddUnits)}</small>
            </article>
            <article className="bsr-card bsr-card-hub">
              <span>จากโรงพยาบาลศูนย์</span>
              <strong>{numberFmt(hubMeasures?.totalIntake)} ถุง</strong>
              <small>{percentFmt(hubMeasures?.intakePercent)} ของรับเข้ารวม</small>
            </article>
            <article className="bsr-card bsr-card-redcross">
              <span>จากสภากาชาดไทย</span>
              <strong>{numberFmt(redCrossMeasures?.totalIntake)} ถุง</strong>
              <small>{percentFmt(redCrossMeasures?.intakePercent)} ของรับเข้ารวม</small>
            </article>
            <article className="bsr-card bsr-card-other">
              <span>จากแหล่งอื่น ({numberFmt(otherSources.length)} แหล่ง)</span>
              <strong>{numberFmt(otherIntake)} ถุง</strong>
              <small>{totalIntake ? `${percentFmt((otherIntake / totalIntake) * 100)} ของรับเข้ารวม` : "—"}</small>
            </article>
            <article className="bsr-card bsr-card-stock">
              <span>คงคลังปัจจุบัน (ทุกแหล่ง)</span>
              <strong>{numberFmt(totals.currentStock)} ถุง</strong>
              <small>ปรับยอดเพิ่ม {numberFmt(totals.adjustUp)} · ลด {numberFmt(totals.adjustDown)}</small>
            </article>
          </div>

          {!hasAnyData ? (
            <EmptyState>ไม่พบข้อมูลการรับเข้าหรือยอดคงคลังตามตัวกรองที่เลือก</EmptyState>
          ) : (
            <>
              <section className="bsr-panel" aria-labelledby="bsr-type-title">
                <h3 id="bsr-type-title"><Icon name="chart" size={18} />สัดส่วนการรับเข้าตามประเภทแหล่ง</h3>
                <p className="bsr-help">แถบ = ร้อยละของรับเข้ารวมในช่วงวันที่ที่เลือก</p>
                <div className="bsr-type-list">
                  {bySourceType.map((row) => (
                    <div key={row.sourceType} className="bsr-type-row">
                      <div>
                        <b>{row.label}</b>
                        <span className="bsr-sub">{(row.sources || []).join(", ")}</span>
                      </div>
                      <div className={`bsr-bar bsr-bar-${row.sourceType}`} aria-hidden="true">
                        <span style={{ width: `${Math.min(100, Number(row.measures?.intakePercent) || 0)}%` }} />
                      </div>
                      <div className="bsr-number">
                        {numberFmt(row.measures?.totalIntake)}
                        <span className="bsr-sub">{percentFmt(row.measures?.intakePercent)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <section className="bsr-panel" aria-labelledby="bsr-source-title">
                <h3 id="bsr-source-title"><Icon name="bloodDrop" size={18} />สรุปรายแหล่งที่มา</h3>
                <div className="bsr-table-scroll">
                  <table className="bsr-table">
                    <thead>
                      <tr>
                        <th>แหล่ง</th>
                        <th className="bsr-number">สแกนรายถุง</th>
                        <th className="bsr-number">เพิ่มยอดด่วน</th>
                        <th className="bsr-number">รับเข้ารวม</th>
                        <th className="bsr-number">ร้อยละ</th>
                        <th className="bsr-number">ปรับเพิ่ม / ลด</th>
                        <th className="bsr-number">คงคลังปัจจุบัน</th>
                        <th className="bsr-number">รพ.ที่รับ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bySource.map((row) => (
                        <tr key={row.code}>
                          <td>
                            <SourceTag code={row.code} type={row.sourceType} name={row.nameTh} />
                            <span className="bsr-sub">
                              {row.code}
                              {!row.inCatalog && report.catalogAvailable && " · ไม่อยู่ในทะเบียน"}
                            </span>
                          </td>
                          <td className="bsr-number">{numberFmt(row.measures.scannedBags)}</td>
                          <td className="bsr-number">{numberFmt(row.measures.quickAddUnits)}</td>
                          <td className="bsr-number"><b>{numberFmt(row.measures.totalIntake)}</b></td>
                          <td className="bsr-number">{percentFmt(row.measures.intakePercent)}</td>
                          <td className="bsr-number">
                            +{numberFmt(row.measures.adjustUp)} / <span className="bsr-negative">-{numberFmt(row.measures.adjustDown)}</span>
                          </td>
                          <td className="bsr-number">{numberFmt(row.measures.currentStock)}</td>
                          <td className="bsr-number">{numberFmt(row.hospitalsWithIntake)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <td>รวม</td>
                        <td className="bsr-number">{numberFmt(totals.scannedBags)}</td>
                        <td className="bsr-number">{numberFmt(totals.quickAddUnits)}</td>
                        <td className="bsr-number">{numberFmt(totalIntake)}</td>
                        <td className="bsr-number">{totalIntake ? "100%" : "—"}</td>
                        <td className="bsr-number">+{numberFmt(totals.adjustUp)} / -{numberFmt(totals.adjustDown)}</td>
                        <td className="bsr-number">{numberFmt(totals.currentStock)}</td>
                        <td className="bsr-number">—</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </section>

              <section className="bsr-panel" aria-labelledby="bsr-hospital-title">
                <h3 id="bsr-hospital-title"><Icon name="hospital" size={18} />รายโรงพยาบาล × แหล่งที่มา</h3>
                <p className="bsr-help">แต่ละช่อง: รับเข้ารวม (ตัวหนา) · คงคลังปัจจุบัน</p>
                <div className="bsr-table-scroll">
                  <table className="bsr-table">
                    <thead>
                      <tr>
                        <th>โรงพยาบาล</th>
                        {matrixSources.map((code) => {
                          const src = bySource.find((row) => row.code === code);
                          return <th key={code} className="bsr-number">{src?.nameTh || code}</th>;
                        })}
                        <th className="bsr-number">รวม</th>
                      </tr>
                    </thead>
                    <tbody>
                      {byHospital.map((hospital) => (
                        <tr key={hospital.hospitalId}>
                          <td>
                            {hospital.hospitalName}
                            <span className="bsr-sub">{hospitalTypeLabel(hospital.hospitalType)}</span>
                          </td>
                          {matrixSources.map((code) => {
                            const cell = hospital.sources.find((src) => src.code === code);
                            return (
                              <td key={code} className="bsr-number">
                                {cell ? (
                                  <>
                                    <b>{numberFmt(cell.measures.totalIntake)}</b>
                                    <span className="bsr-sub">คงคลัง {numberFmt(cell.measures.currentStock)}</span>
                                  </>
                                ) : "—"}
                              </td>
                            );
                          })}
                          <td className="bsr-number">
                            <b>{numberFmt(hospital.measures.totalIntake)}</b>
                            <span className="bsr-sub">คงคลัง {numberFmt(hospital.measures.currentStock)}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="bsr-panel" aria-labelledby="bsr-items-title">
                <h3 id="bsr-items-title"><Icon name="clipboard" size={18} />รายการรับเข้า / ปรับยอด</h3>
                {report.isTruncated && (
                  <div className="bsr-warning" role="status">
                    แสดง {numberFmt(items.length)} จาก {numberFmt(report.totalMatched)} รายการ (จำกัด {numberFmt(report.limit)} แถว)
                    ยอดสรุปด้านบนคำนวณจากข้อมูลทั้งหมด กรุณาจำกัดช่วงวันที่เพื่อดูรายการครบ
                  </div>
                )}
                {items.length === 0 ? (
                  <EmptyState>ไม่มีรายการรับเข้าหรือปรับยอดในช่วงวันที่ที่เลือก</EmptyState>
                ) : (
                  <div className="bsr-table-scroll">
                    <table className="bsr-table">
                      <thead>
                        <tr>
                          <th>วันเวลา</th>
                          <th>ประเภท</th>
                          <th>โรงพยาบาล</th>
                          <th>แหล่ง</th>
                          <th>ผลิตภัณฑ์</th>
                          <th>หมู่</th>
                          <th>เลขถุง</th>
                          <th className="bsr-number">จำนวน</th>
                          <th className="bsr-number">ยอดก่อน → หลัง</th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((row, idx) => (
                          <tr key={`${row.eventType}-${row.occurredAt}-${idx}`}>
                            <td>{formatDateTime(row.occurredAt)}</td>
                            <td>
                              <span className={`bsr-tag${row.eventType === "ADJUST" ? " bsr-tag-warn" : ""}`}>{row.eventLabel}</span>
                            </td>
                            <td>{row.hospitalName}</td>
                            <td>{row.sourceName}<span className="bsr-sub">{row.source}</span></td>
                            <td>{row.productCode}</td>
                            <td>{row.bloodType}</td>
                            <td>{row.bagNumber || "—"}</td>
                            <td className={`bsr-number${row.quantity < 0 ? " bsr-negative" : ""}`}>
                              {row.quantity > 0 ? "+" : ""}{numberFmt(row.quantity)}
                            </td>
                            <td className="bsr-number">
                              {row.qtyBefore == null ? "—" : `${numberFmt(row.qtyBefore)} → ${numberFmt(row.qtyAfter)}`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </>
          )}

          <section className="bsr-limitations" aria-labelledby="bsr-limit-title">
            <h3 id="bsr-limit-title"><Icon name="warning" size={18} />ข้อจำกัดของข้อมูล</h3>
            <ul>{limitations.map((line) => <li key={line}>{line}</li>)}</ul>
          </section>
        </>
      )}
    </section>
  );
}
