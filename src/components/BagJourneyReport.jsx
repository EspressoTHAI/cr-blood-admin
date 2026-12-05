import React, { useState } from "react";
import { apiFetch } from "../api/apiClient";
import Icon from "./Icon";
import "./BagJourneyReport.css";

const formatDate = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" });
};

const eventLabels = {
  Receive: "รับเลือดเข้าคลัง",
  Import: "นำเลือดเข้าระบบ",
  ApproveAllocation: "อนุมัติการจัดสรร",
  ApproveOutstandingAllocation: "อนุมัติรายการค้างจัดสรร",
  Shipping: "เริ่มจัดส่ง",
  Transfuse: "จ่ายเลือดให้ผู้ป่วย",
  CancelExpiredReturn: "ยกเลิกรายการคืนเลือดหมดอายุ",
  ExchangePosted: "ประกาศแลกเปลี่ยนเลือด",
  ExchangeMatched: "จับคู่แลกเปลี่ยนเลือด",
  ExchangePostCancelled: "ยกเลิกประกาศแลกเปลี่ยน",
  ExchangePostEdited: "แก้ไขรายการแลกเปลี่ยน",
  ExchangePostEdit: "แก้ไขประกาศแลกเปลี่ยน",
  ShippingUndo: "ยกเลิกการส่งขนส่ง",
  BagReplaceOut: "เปลี่ยนถุงออกจากใบคำขอ",
  BagRemove: "เอาถุงออกจากใบคำขอ",
  IntakeCorrection: "แก้ไขข้อมูลรับเข้าคลัง",
  TransfuseCorrection: "แก้ไขบันทึกการใช้เลือด",
  TransfuseUndo: "ยกเลิกการบันทึกใช้เลือด",
  TransfuseUndone: "บันทึกใช้เลือด (ถูกยกเลิก)",
};

function Value({ label, value }) {
  return <div className="bj-value"><span>{label}</span><strong>{value || "—"}</strong></div>;
}

export default function BagJourneyReport({ apiBaseUrl, currentUser, hospitals = [] }) {
  const isHubAdmin = String(currentUser?.role || currentUser?.Role || "").toUpperCase() === "HUB_ADMIN";
  const [filters, setFilters] = useState({ barcode: "", bloodGroup: "", productCode: "", hospitalId: "", status: "", startDate: "", endDate: "" });
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState("");
  const [searched, setSearched] = useState(false);
  const [isTruncated, setIsTruncated] = useState(false);
  const [historyTruncated, setHistoryTruncated] = useState(false);

  const updateFilter = (field) => (event) => setFilters((current) => ({ ...current, [field]: event.target.value }));

  const search = async (event) => {
    event?.preventDefault();
    setLoading(true);
    setError("");
    setSearched(true);
    setSelected(null);
    try {
      const params = new URLSearchParams();
      Object.entries(filters).forEach(([key, value]) => {
        if (value && (key !== "hospitalId" || isHubAdmin)) params.set(key, value);
      });
      params.set("limit", "100");
      const response = await apiFetch(`${apiBaseUrl}/api/reports/bag-journey/search?${params.toString()}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) throw new Error(body?.message || `ค้นหาไม่สำเร็จ (HTTP ${response.status})`);
      setItems(body.items || []);
      setIsTruncated(Boolean(body.isTruncated));
    } catch (loadError) {
      setItems([]);
      setError(loadError?.message || "ไม่สามารถค้นหาถุงเลือดได้");
    } finally {
      setLoading(false);
    }
  };

  const openJourney = async (bloodUnitId) => {
    setDetailLoading(true);
    setError("");
    try {
      const response = await apiFetch(`${apiBaseUrl}/api/reports/bag-journey/${encodeURIComponent(bloodUnitId)}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok || !body?.success) throw new Error(body?.message || `โหลดประวัติไม่สำเร็จ (HTTP ${response.status})`);
      setSelected(body);
      setHistoryTruncated(Boolean(body.historyTruncated));
    } catch (loadError) {
      setSelected(null);
      setError(loadError?.message || "ไม่สามารถโหลดประวัติการเคลื่อนไหวได้");
    } finally {
      setDetailLoading(false);
    }
  };

  const unit = selected?.bloodUnit;
  const timeline = selected?.timeline || [];

  return (
    <section className="bag-journey">
      <header className="bj-heading">
        <div><h2>ติดตามเส้นทางเลือดรายถุง</h2><p>แสดงสถานะปัจจุบันและเหตุการณ์จาก BloodUnitHistory ที่บันทึกจริง</p></div>
        <Icon name="deliveryTruck" size={30} />
      </header>

      <form className="bj-filters" onSubmit={search}>
        <label className="bj-barcode"><span>Barcode / หมายเลขถุง</span><input autoComplete="off" value={filters.barcode} onChange={updateFilter("barcode")} placeholder="กรอกหมายเลขถุงเพื่อค้นหาโดยตรง" /></label>
        <label><span>หมู่เลือด</span><input value={filters.bloodGroup} onChange={updateFilter("bloodGroup")} placeholder="เช่นค่าที่ใช้ในระบบ" /></label>
        <label><span>รหัสผลิตภัณฑ์</span><input value={filters.productCode} onChange={updateFilter("productCode")} placeholder="Product Code" /></label>
        <label><span>สถานะปัจจุบัน</span><input value={filters.status} onChange={updateFilter("status")} placeholder="ระบุสถานะตามระบบ" /></label>
        {isHubAdmin && <label><span>โรงพยาบาลปัจจุบัน</span><select value={filters.hospitalId} onChange={updateFilter("hospitalId")}><option value="">ทุกโรงพยาบาล</option>{hospitals.map((hospital) => <option key={hospital.id} value={hospital.id}>{hospital.name}</option>)}</select></label>}
        <label><span>วันที่เหตุการณ์เริ่มต้น</span><input type="date" value={filters.startDate} onChange={updateFilter("startDate")} /></label>
        <label><span>วันที่เหตุการณ์สิ้นสุด</span><input type="date" value={filters.endDate} onChange={updateFilter("endDate")} /></label>
        <button type="submit" disabled={loading}><Icon name="search" size={17} />{loading ? "กำลังค้นหา…" : "ค้นหา"}</button>
      </form>
      <p className="bj-note">ตัวกรองวันที่อ้างอิงเวลา BloodUnitHistory.CreatedAt ส่วนสถานะและโรงพยาบาลในผลค้นหาเป็นค่าปัจจุบัน ระบบไม่สร้างเหตุการณ์จากสถานะปัจจุบันย้อนหลัง</p>

      {error && <div className="bj-state bj-error" role="alert">{error}</div>}
      {loading && <div className="bj-state">กำลังค้นหาข้อมูลถุงเลือด…</div>}
      {!loading && searched && !error && items.length === 0 && <div className="bj-state bj-empty"><Icon name="search" size={22} />ไม่พบถุงเลือดตามเงื่อนไข</div>}
      {isTruncated && <div className="bj-warning">แสดงผลสูงสุด 100 รายการ โปรดเพิ่มตัวกรองเพื่อค้นหาให้แคบลง</div>}

      {items.length > 0 && <section className="bj-panel">
        <h3>ผลการค้นหา <small>({items.length})</small></h3>
        <div className="bj-table-wrap"><table><thead><tr><th>หมายเลขถุง</th><th>หมู่เลือด</th><th>ผลิตภัณฑ์</th><th>สถานะปัจจุบัน</th><th>โรงพยาบาลปัจจุบัน</th><th>ประวัติล่าสุด</th><th></th></tr></thead>
          <tbody>{items.map((item) => <tr key={item.bloodUnitId} className={selected?.bloodUnit?.bloodUnitId === item.bloodUnitId ? "bj-selected" : ""}>
            <td><strong>{item.bagNumber || "—"}</strong></td><td>{item.bloodGroup || "—"}</td><td>{item.productName || item.productCode || "—"}</td><td><span className="bj-status">{item.currentStatus || "—"}</span></td><td>{item.currentHospitalName || "—"}</td><td>{formatDate(item.lastHistoryAt)}</td>
            <td><button className="bj-open" type="button" onClick={() => openJourney(item.bloodUnitId)} disabled={detailLoading}>ดูเส้นทาง</button></td>
          </tr>)}</tbody></table></div>
      </section>}

      {detailLoading && <div className="bj-state">กำลังโหลดประวัติถุงเลือด…</div>}
      {unit && <>
        <section className="bj-panel">
          <div className="bj-panel-title"><div><h3>ข้อมูลถุงเลือด</h3><p>สถานะปัจจุบันเป็น Snapshot ณ เวลาที่เรียก API</p></div><span className="bj-status bj-status-current">{unit.currentStatus || "ไม่ระบุสถานะ"}</span></div>
          <div className="bj-values">
            <Value label="หมายเลขถุง / Barcode" value={unit.bagNumber} /><Value label="หมู่เลือด" value={unit.bloodGroup} />
            <Value label="ผลิตภัณฑ์" value={unit.productName || unit.ProductCode} /><Value label="วันเก็บเลือด" value={unit.collectionDate ? formatDate(unit.collectionDate) : "ไม่มีข้อมูลใน Model"} />
            <Value label="วันหมดอายุ" value={formatDate(unit.expiryDate)} /><Value label="โรงพยาบาลปัจจุบัน" value={unit.currentHospitalName} />
            <Value label="ประวัติล่าสุด" value={formatDate(unit.lastUpdated)} />
          </div>
        </section>

        <section className="bj-panel">
          <div className="bj-panel-title"><div><h3>Timeline การเคลื่อนไหว</h3><p>เรียงตาม CreatedAt จากเก่าไปใหม่; แสดงเฉพาะ event ที่มีบันทึก</p></div><span>{timeline.length} เหตุการณ์</span></div>
          {timeline.length === 0 ? <div className="bj-state bj-empty">ยังไม่มีประวัติการเคลื่อนไหวสำหรับถุงนี้</div> : <ol className="bj-timeline">
            {timeline.map((event) => <li key={event.id}>
              <span className="bj-timeline-dot" aria-hidden="true" />
              <div className="bj-event-head"><strong>{eventLabels[event.actionType] || event.actionType || "เหตุการณ์ไม่ระบุประเภท"}</strong><time>{formatDate(event.createdAt)}</time></div>
              <div className="bj-event-meta">สถานะ: {event.previousStatus || "—"} → {event.newStatus || "—"} <span>โรงพยาบาล: {event.hospitalName || "—"}</span></div>
              <div className="bj-event-meta">ผู้ดำเนินการ: {event.actorName || "—"}</div>
              {event.remarks && <p className="bj-remarks">{event.remarks}</p>}
            </li>)}
          </ol>}
          {historyTruncated && <div className="bj-warning">ประวัติถูกจำกัดไว้ที่ 2,000 เหตุการณ์ล่าสุด</div>}
        </section>

        <section className="bj-panel">
          <h3>ตารางประวัติการเคลื่อนไหว</h3>
          {timeline.length === 0 ? <div className="bj-state bj-empty">ไม่มีรายการประวัติ</div> : <div className="bj-table-wrap"><table><thead><tr><th>วันและเวลา</th><th>เหตุการณ์</th><th>สถานะก่อนหน้า</th><th>สถานะใหม่</th><th>โรงพยาบาล</th><th>ผู้ดำเนินการ</th><th>หมายเหตุ</th></tr></thead>
            <tbody>{timeline.map((event) => <tr key={event.id}><td>{formatDate(event.createdAt)}</td><td>{eventLabels[event.actionType] || event.actionType || "—"}</td><td>{event.previousStatus || "—"}</td><td>{event.newStatus || "—"}</td><td>{event.hospitalName || "—"}</td><td>{event.actorName || "—"}</td><td>{event.remarks || "—"}</td></tr>)}</tbody></table></div>}
        </section>
        <p className="bj-note">ข้อจำกัด: ไม่มี Collection Date ใน BloodUnit Model; ประวัติที่ไม่มีอยู่จริงไม่สามารถแสดงย้อนหลังได้; ไม่แสดง PatientId หรือข้อมูลผู้ป่วย</p>
      </>}
    </section>
  );
}
