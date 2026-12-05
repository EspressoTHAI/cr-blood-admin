import { useState } from "react";
import * as XLSX from "xlsx";
import Icon from "./Icon";
import { apiFetch } from "../api/apiClient";
import "./EditHistoryReport.css";

const DESCRIPTION =
  "รวมประวัติการแก้ไขข้อมูลทุกจุดที่ระบบบันทึกไว้ ว่าใครแก้อะไร เมื่อไร และด้วยเหตุผลใด ทั้งใบคำขอ ถุงเลือด การส่งขนส่ง การรับเข้าคลัง การใช้เลือด การแลกเปลี่ยน และการปรับยอดคลัง ใช้ตรวจสอบย้อนหลังและติดตามการแก้ไขที่เกิดบ่อย";

const MASKED_TEXT = "มีการแก้ไข (ไม่แสดงข้อมูลผู้ป่วย)";
const numberFmt = (value) => (Number(value) || 0).toLocaleString("th-TH");
// เวลาใน log เป็นเวลาเครื่องเซิร์ฟเวอร์ (ไม่มีโซนเวลา) แสดงตามค่าที่บันทึก
const parseServerDateTime = (value) => {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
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
// ค่าที่เป็นวันที่ (yyyy-MM-dd หรือ yyyy-MM-dd HH:mm:ss) แสดงเป็นวันที่ไทย ค่าอื่นแสดงตามเดิม
const formatValue = (value) => {
  if (value === null || value === undefined || value === "") return "—";
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}([ T]\d{2}:\d{2}(:\d{2})?)?$/.test(text)) {
    const date = parseServerDateTime(text.length === 10 ? `${text} 00:00` : text);
    if (date) {
      return text.length === 10
        ? date.toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" })
        : formatDateTime(text);
    }
  }
  return text;
};
const changeText = (change) => {
  if (change.masked) return change.newValue ? `${change.label}: ${change.newValue}` : `${change.label}: ${MASKED_TEXT}`;
  if (change.oldValue == null) return `${change.label}: ${formatValue(change.newValue)}`;
  return `${change.label}: ${formatValue(change.oldValue)} → ${formatValue(change.newValue)}`;
};

function EmptyState({ children }) {
  return (
    <div className="ehr-empty" role="status">
      <Icon name="emptyInbox" size={30} />
      <span>{children}</span>
    </div>
  );
}

export default function EditHistoryReport({ apiBaseUrl, currentUser, hospitals = [] }) {
  const isHubAdmin = String(currentUser?.role || currentUser?.Role || "").toUpperCase() === "HUB_ADMIN";
  const [filters, setFilters] = useState({ startDate: "", endDate: "", hospitalId: "", category: "" });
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
      if (filters.category) params.set("category", filters.category);
      if (isHubAdmin && filters.hospitalId) params.set("hospitalId", filters.hospitalId);
      const response = await apiFetch(`${apiBaseUrl}/api/reports/edit-history?${params.toString()}`);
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
  const byCategory = report?.byCategory || [];
  const byHospital = report?.byHospital || [];
  const items = report?.items || [];
  const limitations = report?.limitations || [];
  const categories = report?.categories || byCategory.map((c) => ({ key: c.category, label: c.label }));
  const visibleCategories = byCategory.filter((c) => !filters.category || c.category === filters.category || c.count > 0);

  const exportExcel = () => {
    if (!report) return;
    const detailSheet = items.map((row) => ({
      "เวลา": formatDateTime(row.occurredAt),
      "ประเภท": row.categoryLabel,
      "รายการ": row.actionLabel,
      "อ้างอิง": row.reference || "",
      "โรงพยาบาล": row.hospitalName,
      "ผู้แก้ไข": row.actorName,
      "โรงพยาบาลผู้แก้ไข": row.actorHospitalName || "",
      "สิ่งที่เปลี่ยน": (row.changes || []).map(changeText).join("\n"),
      "เหตุผล": row.reason || "",
    }));
    const summarySheet = byCategory.map((c) => ({ "ประเภท": c.label, "จำนวนครั้ง": c.count }));
    const hospitalSheet = byHospital.map((h) => {
      const row = { "โรงพยาบาล": h.hospitalName, "รวม": h.total };
      byCategory.forEach((c) => { row[c.label] = h.byCategory?.[c.category] ?? 0; });
      return row;
    });
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(summarySheet), "สรุปตามประเภท");
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(hospitalSheet), "สรุปรายโรงพยาบาล");
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(detailSheet), "รายการแก้ไข");
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(limitations.map((line) => ({ "ข้อจำกัดของข้อมูล": line }))), "ข้อจำกัด");
    XLSX.writeFile(book, `edit-history-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <section className="ehr-root">
      <div className="ehr-heading"><p>{DESCRIPTION}</p></div>

      <form className="ehr-filters" onSubmit={loadReport}>
        <label>
          <span>ตั้งแต่วันที่</span>
          <input type="date" value={filters.startDate} max={filters.endDate || undefined} onChange={updateFilter("startDate")} />
        </label>
        <label>
          <span>ถึง</span>
          <input type="date" value={filters.endDate} min={filters.startDate || undefined} onChange={updateFilter("endDate")} />
        </label>
        <label>
          <span>ประเภทการแก้ไข</span>
          <select value={filters.category} onChange={updateFilter("category")}>
            <option value="">ทุกประเภท</option>
            {(categories.length ? categories : [
              { key: "request", label: "ใบคำขอ" }, { key: "bag", label: "ถุงในใบคำขอ" }, { key: "shipping", label: "การส่งขนส่ง" },
              { key: "reorder", label: "Re-order" }, { key: "intake", label: "รับเข้าคลัง" }, { key: "transfusion", label: "บันทึกการใช้เลือด" },
              { key: "exchange", label: "แลกเปลี่ยนเลือด" }, { key: "stock", label: "ปรับยอดคลัง" },
            ]).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select>
        </label>
        {isHubAdmin && (
          <label>
            <span>โรงพยาบาล</span>
            <select value={filters.hospitalId} onChange={updateFilter("hospitalId")}>
              <option value="">ทุกโรงพยาบาล</option>
              {hospitals.map((hospital) => <option key={hospital.id} value={hospital.id}>{hospital.name}</option>)}
            </select>
          </label>
        )}
        <button type="submit" disabled={loading}>
          <Icon name="search" size={16} />
          {loading ? "กำลังโหลด…" : "แสดงรายงาน"}
        </button>
        <button type="button" className="ehr-secondary" onClick={exportExcel} disabled={!report || loading}>
          <Icon name="document" size={16} />
          ส่งออก Excel
        </button>
      </form>

      {error && (
        <div className="ehr-error" role="alert">
          <Icon name="error" size={18} />
          <span>{error}</span>
        </div>
      )}
      {!report && !loading && !error && (
        <EmptyState>เลือกช่วงวันที่แล้วกด “แสดงรายงาน” (ไม่เลือกวันที่ = ข้อมูลทั้งหมด)</EmptyState>
      )}
      {loading && !report && <div className="ehr-loading" role="status">กำลังโหลดรายงาน…</div>}

      {report && (
        <>
          <div className="ehr-cards">
            <article className="ehr-card ehr-card-total">
              <span><Icon name="clipboard" size={16} />การแก้ไขทั้งหมด</span>
              <strong>{numberFmt(totals?.edits)} ครั้ง</strong>
              <small>{numberFmt(totals?.hospitals)} โรงพยาบาล</small>
            </article>
            {visibleCategories.map((c) => (
              <article key={c.category} className={`ehr-card ehr-card-${c.category}`}>
                <span>{c.label}</span>
                <strong>{numberFmt(c.count)}</strong>
              </article>
            ))}
          </div>

          {Number(totals?.edits) === 0 ? (
            <EmptyState>ไม่พบประวัติการแก้ไขตามตัวกรองที่เลือก</EmptyState>
          ) : (
            <>
              {byHospital.length > 1 && (
                <section className="ehr-panel" aria-labelledby="ehr-hospital-title">
                  <h3 id="ehr-hospital-title"><Icon name="hospital" size={18} />สรุปรายโรงพยาบาล</h3>
                  <div className="ehr-table-scroll">
                    <table className="ehr-table">
                      <thead>
                        <tr>
                          <th>โรงพยาบาล</th>
                          <th className="ehr-number">รวม</th>
                          {byCategory.map((c) => <th key={c.category} className="ehr-number">{c.label}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {byHospital.map((h) => (
                          <tr key={h.hospitalId}>
                            <td>{h.hospitalName}</td>
                            <td className="ehr-number"><b>{numberFmt(h.total)}</b></td>
                            {byCategory.map((c) => (
                              <td key={c.category} className="ehr-number">{h.byCategory?.[c.category] ? numberFmt(h.byCategory[c.category]) : "—"}</td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              <section className="ehr-panel" aria-labelledby="ehr-items-title">
                <h3 id="ehr-items-title"><Icon name="clipboard" size={18} />รายการแก้ไข</h3>
                {report.isTruncated && (
                  <div className="ehr-warning" role="status">
                    แสดง {numberFmt(items.length)} จาก {numberFmt(report.totalMatched)} รายการ (จำกัด {numberFmt(report.limit)} แถว) ยอดสรุปด้านบนคำนวณจากข้อมูลทั้งหมด กรุณาจำกัดช่วงวันที่เพื่อดูรายการครบ
                  </div>
                )}
                <div className="ehr-table-scroll">
                  <table className="ehr-table ehr-table-items">
                    <thead>
                      <tr>
                        <th>เวลา</th>
                        <th>รายการ</th>
                        <th>โรงพยาบาล</th>
                        <th>ผู้แก้ไข</th>
                        <th>สิ่งที่เปลี่ยน</th>
                        <th>เหตุผล</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((row) => (
                        <tr key={row.id}>
                          <td className="ehr-nowrap">{formatDateTime(row.occurredAt)}</td>
                          <td className="ehr-nowrap">
                            <span className={`ehr-tag ehr-tag-${row.category}`}>{row.categoryLabel}</span>
                            <span className="ehr-action">{row.actionLabel}</span>
                            {row.reference && <span className="ehr-sub">{row.reference}</span>}
                          </td>
                          <td className="ehr-nowrap">{row.hospitalName}</td>
                          <td className="ehr-nowrap">
                            {row.actorName}
                            {row.actorHospitalName && <span className="ehr-sub">{row.actorHospitalName}</span>}
                          </td>
                          <td className="ehr-changes">
                            {(row.changes || []).length === 0 ? "—" : (
                              <ul>
                                {row.changes.map((change, index) => (
                                  <li key={`${row.id}-${index}`} className={change.masked ? "ehr-masked" : undefined}>
                                    <b>{change.label}:</b>{" "}
                                    {change.masked ? (change.newValue || MASKED_TEXT) : change.oldValue == null ? formatValue(change.newValue) : (
                                      <>{formatValue(change.oldValue)} <span className="ehr-arrow">→</span> {formatValue(change.newValue)}</>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </td>
                          <td className="ehr-reason">{row.reason || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          <section className="ehr-limitations" aria-labelledby="ehr-limit-title">
            <h3 id="ehr-limit-title"><Icon name="warning" size={18} />ข้อจำกัดของข้อมูล</h3>
            <ul>{limitations.map((line) => <li key={line}>{line}</li>)}</ul>
          </section>
        </>
      )}
    </section>
  );
}
