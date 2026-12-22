import { useEffect, useEffectEvent, useRef, useState } from "react";
import { apiFetch } from "../api/apiClient";
import "./ReceiveShipmentPanel.css";

// หน้าจอรับเลือดจากใบจ่ายของ รพ.ศูนย์ — ใช้ร่วมกันทั้ง Dashboard (แท็บรอตรวจรับ) และ Inventory
// วิธีหลัก: สแกนเลขถุง (ติ๊กถุงในรายการให้อัตโนมัติ)
// วิธีเสริม: ติ๊กเลือกจากรายการถุงที่ รพ.ศูนย์ สแกนไว้ตอนอนุมัติจ่าย
// ถุงที่วันหมดอายุยังไม่เคยยืนยัน (ป้ายเหลือง) ต้องกรอกวันหมดอายุตามฉลากจริงก่อนบันทึก
// บันทึกผ่าน POST api/BloodBank/requests/{id}/receive ซึ่งตรวจทุกถุงซ้ำที่หลังบ้าน

const normBag = (value) => String(value || "").trim().toUpperCase();
const datePart = (value) => {
  const match = String(value || "").match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : "";
};
const todayStr = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};
const thaiDate = (value) => {
  const d = datePart(value);
  if (!d) return "—";
  const [y, m, day] = d.split("-").map(Number);
  return new Date(y, m - 1, day).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" });
};
const unitBag = (unit) => normBag(unit?.bagNumber ?? unit?.BagNumber);
const requestIdOf = (item) => item?.requestId ?? item?.id ?? item?.Id;

export default function ReceiveShipmentPanel({
  apiBaseUrl,
  showToast,
  onReceived,
  onCountChange,
  refreshKey,
  initialBagNumber,
  onInitialBagHandled,
}) {
  const [pending, setPending] = useState([]);
  // manualLoading = กดรีเฟรช/หลังยืนยันรับ, settledKey = ชุด (apiBaseUrl + refreshKey) ที่โหลดอัตโนมัติเสร็จแล้ว
  const [manualLoading, setLoading] = useState(false);
  const loadKey = `${apiBaseUrl || ""}|${refreshKey ?? ""}`;
  const [settledKey, setSettledKey] = useState(null);
  const loading = manualLoading || (Boolean(apiBaseUrl) && settledKey !== loadKey);
  const [selectedId, setSelectedId] = useState(null);
  const [checked, setChecked] = useState(() => new Set());
  const [expiry, setExpiry] = useState({});
  const [scanInput, setScanInput] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const scanRef = useRef(null);
  const toast = (message) => (typeof showToast === "function" ? showToast(message) : undefined);

  const selected = pending.find((item) => String(requestIdOf(item)) === String(selectedId)) || null;
  const units = selected?.units || [];

  const openRequest = (item, preCheckBag) => {
    const nextExpiry = {};
    (item?.units || []).forEach((unit) => {
      // ถุงป้ายเหลือง: เริ่มต้นว่างไว้ ให้กรอกตามฉลากจริง / ถุงอื่น: เติมวันหมดอายุจากข้อมูล รพ.ศูนย์
      nextExpiry[unitBag(unit)] = unit.expiryDateVerified ? datePart(unit.expiryDate) : "";
    });
    setSelectedId(requestIdOf(item));
    setExpiry(nextExpiry);
    setChecked(preCheckBag ? new Set([preCheckBag]) : new Set());
    setScanInput("");
    setConfirmOpen(false);
    setAcknowledged(false);
  };

  const loadPending = async () => {
    if (!apiBaseUrl) return [];
    setLoading(true);
    try {
      return await fetchPending();
    } finally {
      setLoading(false);
    }
  };

  // ดึงรายการ (setState หลัง await เท่านั้น) — ใช้ตรงจาก effect เมื่อ apiBaseUrl / refreshKey เปลี่ยน
  const fetchPending = async () => {
    if (!apiBaseUrl) return [];
    try {
      const res = await apiFetch(`${apiBaseUrl}/api/BloodBank/requests/receive-pending`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "ไม่สามารถโหลดรายการรอตรวจรับได้");
      const rows = Array.isArray(data) ? data : [];
      setPending(rows);
      if (typeof onCountChange === "function") onCountChange(rows.length);
      // ใบจ่ายที่เปิดอยู่ถูกรับครบแล้ว หรือหายไปจากรายการ
      if (selectedId && !rows.some((row) => String(requestIdOf(row)) === String(selectedId))) {
        setSelectedId(null);
      }
      return rows;
    } catch (err) {
      toast(`❌ ${err.message}`);
      return [];
    }
  };

  // useEffectEvent: โหลดใหม่เฉพาะเมื่อ apiBaseUrl / refreshKey เปลี่ยน (เหมือนเดิม)
  const onAutoLoad = useEffectEvent((key, isActive) => {
    fetchPending().finally(() => {
      if (isActive()) setSettledKey(key);
    });
  });

  useEffect(() => {
    if (!apiBaseUrl) return;
    let active = true;
    onAutoLoad(loadKey, () => active);
    return () => {
      active = false;
    };
  }, [apiBaseUrl, loadKey]);

  // เปิดจากหน้า Inventory พร้อมเลขถุงที่สแกน: เลือกใบจ่ายที่มีถุงนั้นและติ๊กให้
  // เลือกใบจ่ายระหว่าง render เมื่อเลขถุงหรือรายการเปลี่ยน (แทน setState ใน useEffect)
  const [prevInitialBag, setPrevInitialBag] = useState({ value: initialBagNumber, pending });
  if (prevInitialBag.value !== initialBagNumber || prevInitialBag.pending !== pending) {
    setPrevInitialBag({ value: initialBagNumber, pending });
    const bag = normBag(initialBagNumber);
    if (bag && pending.length > 0) {
      const owner = pending.find((item) => (item.units || []).some((unit) => unitBag(unit) === bag));
      if (owner) openRequest(owner, bag);
    }
  }

  // แจ้งหน้า Inventory ว่าจัดการเลขถุงที่ส่งมาแล้ว (เรียก callback ของ parent ต้องอยู่ใน effect)
  const onInitialBagDone = useEffectEvent(() => {
    if (typeof onInitialBagHandled === "function") onInitialBagHandled();
  });

  useEffect(() => {
    const bag = normBag(initialBagNumber);
    if (!bag || pending.length === 0) return;
    onInitialBagDone();
  }, [initialBagNumber, pending]);

  useEffect(() => {
    if (selected && scanRef.current) scanRef.current.focus();
  }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleBag = (bag) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(bag)) next.delete(bag);
      else next.add(bag);
      return next;
    });
  };

  const handleScan = (event) => {
    event.preventDefault();
    const bag = normBag(scanInput);
    setScanInput("");
    if (!bag) return;
    if (selected && units.some((unit) => unitBag(unit) === bag)) {
      if (checked.has(bag)) {
        toast(`⚠️ ถุง ${bag} ถูกเลือกไว้แล้ว`);
        return;
      }
      setChecked((prev) => new Set(prev).add(bag));
      return;
    }
    // ไม่อยู่ในใบจ่ายที่เปิด: ค้นหาในใบจ่ายอื่นที่รอตรวจรับ
    const owner = pending.find((item) => (item.units || []).some((unit) => unitBag(unit) === bag));
    if (owner) {
      openRequest(owner, bag);
      toast(`ℹ️ ถุง ${bag} อยู่ในใบจ่าย #${requestIdOf(owner)} — เปิดใบจ่ายนั้นให้แล้ว`);
      return;
    }
    toast(`⚠️ ไม่พบถุง ${bag} ในรายการรอตรวจรับ หรือถุงนี้รับเข้าคลังแล้ว`);
  };

  const allChecked = units.length > 0 && units.every((unit) => checked.has(unitBag(unit)));
  const toggleAll = () => {
    setChecked(allChecked ? new Set() : new Set(units.map(unitBag)));
  };

  const today = todayStr();
  const rowError = (unit) => {
    const bag = unitBag(unit);
    const value = expiry[bag] || "";
    if (!value) return unit.expiryDateVerified ? "กรุณาระบุวันหมดอายุ" : "ต้องกรอกวันหมดอายุตามฉลาก";
    if (value < today) return "วันหมดอายุผ่านมาแล้ว รับเข้าคลังไม่ได้";
    return "";
  };
  const checkedUnits = units.filter((unit) => checked.has(unitBag(unit)));
  const invalidChecked = checkedUnits.filter((unit) => rowError(unit));
  const uncheckedUnits = units.filter((unit) => !checked.has(unitBag(unit)));

  const openConfirm = () => {
    if (checkedUnits.length === 0) {
      toast("⚠️ กรุณาสแกนหรือเลือกถุงที่ได้รับจริงอย่างน้อย 1 ถุง");
      return;
    }
    if (invalidChecked.length > 0) {
      toast(`⚠️ ถุง ${unitBag(invalidChecked[0])}: ${rowError(invalidChecked[0])}`);
      return;
    }
    setAcknowledged(false);
    setConfirmOpen(true);
  };

  const groupSummary = Object.entries(
    checkedUnits.reduce((acc, unit) => {
      const key = `${unit.productCode || unit.ProductCode || "-"} หมู่ ${unit.bloodType || unit.BloodType || "-"}`;
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {}),
  );

  const submit = async () => {
    if (!selected || submitting || !acknowledged) return;
    const expiryPayload = {};
    checkedUnits.forEach((unit) => {
      const bag = unitBag(unit);
      const value = expiry[bag];
      // ส่งวันหมดอายุเมื่อเป็นถุงป้ายเหลือง หรือผู้ใช้แก้ไขจากค่าที่ รพ.ศูนย์ บันทึกไว้
      if (!unit.expiryDateVerified || value !== datePart(unit.expiryDate)) expiryPayload[bag] = value;
    });
    setSubmitting(true);
    try {
      const requestId = requestIdOf(selected);
      const res = await apiFetch(`${apiBaseUrl}/api/BloodBank/requests/${requestId}/receive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ BagNumbers: checkedUnits.map(unitBag), ExpiryDates: expiryPayload }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "ยืนยันรับเลือดไม่สำเร็จ");
      toast(data.message || `✅ ยืนยันรับเลือด ${checkedUnits.length} ถุงเรียบร้อย`);
      setConfirmOpen(false);
      setChecked(new Set());
      await loadPending();
      if (typeof onReceived === "function") onReceived();
    } catch (err) {
      // คงหน้าต่างและข้อมูลที่กรอกไว้ เพื่อให้แก้ไขแล้วกดยืนยันซ้ำได้
      toast(`❌ ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="rsp-root">
      <div className="rsp-head">
        <div>
          <h4>รับเลือดจากใบจ่ายของโรงพยาบาลศูนย์</h4>
          <p>สแกนเลขถุง (วิธีหลัก) หรือติ๊กเลือกจากรายการถุงที่โรงพยาบาลศูนย์สแกนไว้ตอนจ่าย แล้วตรวจวันหมดอายุก่อนบันทึก</p>
        </div>
        <button type="button" className="rsp-btn" onClick={loadPending} disabled={loading}>
          {loading ? "กำลังโหลด..." : "รีเฟรชรายการ"}
        </button>
      </div>

      {loading && pending.length === 0 ? (
        <div className="rsp-empty">กำลังโหลดรายการรอตรวจรับ...</div>
      ) : pending.length === 0 ? (
        <div className="rsp-empty">ไม่มีรายการรอตรวจรับเลือด</div>
      ) : (
        <div className="rsp-list">
          {pending.map((item) => {
            const id = requestIdOf(item);
            const isActive = String(id) === String(selectedId);
            const yellowCount = (item.units || []).filter((unit) => !unit.expiryDateVerified).length;
            return (
              <div key={id} className={`rsp-card${isActive ? " rsp-active" : ""}`}>
                <div className="rsp-card-title">
                  <strong>ใบจ่าย #{id}</strong>
                  <span className="rsp-pill">รอตรวจรับ</span>
                </div>
                <div>ต้นทาง: {item.sourceHospitalName || `รพ. #${item.sourceHospitalId || 1}`}</div>
                <div>ชนิดเลือด: {item.bloodType || "-"} / {item.productCode || "-"}</div>
                <div>
                  ถุงที่รอตรวจรับ: <strong>{(item.units || []).length}</strong> ถุง
                  {yellowCount > 0 && <span className="rsp-warn-tag" style={{ marginLeft: 6 }}>ต้องกรอกวันหมดอายุ {yellowCount} ถุง</span>}
                </div>
                <button
                  type="button"
                  className={`rsp-btn ${isActive ? "rsp-btn-primary" : ""}`}
                  style={{ marginTop: 6 }}
                  onClick={() => openRequest(item)}
                >
                  {isActive ? "กำลังตรวจรับใบนี้" : "เปิดตรวจรับ"}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {selected && (
        <div className="rsp-panel">
          <div className="rsp-toolbar">
            <strong>ตรวจรับใบจ่าย #{requestIdOf(selected)}</strong>
            <span className="rsp-pill rsp-pill-green">เลือกแล้ว {checkedUnits.length} / {units.length} ถุง</span>
          </div>

          <form className="rsp-scan" onSubmit={handleScan}>
            <input
              ref={scanRef}
              value={scanInput}
              onChange={(e) => setScanInput(e.target.value)}
              placeholder="สแกนบาร์โค้ดถุงเลือดแล้วกด Enter (วิธีหลัก)"
            />
            <button type="submit" className="rsp-btn rsp-btn-blue">เพิ่ม</button>
          </form>

          <div className="rsp-hint">
            ไม่มีเครื่องสแกน? ติ๊กเลือกถุงที่ได้รับจริงในตารางด้านล่างได้เลย · ถุงที่มีป้าย
            <span className="rsp-warn-tag" style={{ margin: "0 4px" }}>ต้องกรอกตามฉลาก</span>
            ต้องกรอกวันหมดอายุตามฉลากจริงก่อนบันทึก · ถุงอื่นแก้วันหมดอายุได้หากไม่ตรงฉลาก
          </div>

          <div className="rsp-toolbar">
            <button type="button" className="rsp-btn" onClick={toggleAll} disabled={units.length === 0}>
              {allChecked ? "ยกเลิกเลือกทั้งหมด" : "เลือกทั้งหมด (ใช้รายการจาก รพ.ศูนย์)"}
            </button>
          </div>

          <div className="rsp-table-scroll">
            <table className="rsp-table">
              <thead>
                <tr>
                  <th>รับ</th>
                  <th>หมายเลขถุง</th>
                  <th>ผลิตภัณฑ์</th>
                  <th>หมู่เลือด</th>
                  <th>วันหมดอายุ (ตามฉลาก)</th>
                </tr>
              </thead>
              <tbody>
                {units.map((unit) => {
                  const bag = unitBag(unit);
                  const isChecked = checked.has(bag);
                  const error = isChecked ? rowError(unit) : "";
                  return (
                    <tr key={bag} className={isChecked ? "rsp-checked" : undefined}>
                      <td>
                        <input type="checkbox" checked={isChecked} onChange={() => toggleBag(bag)} aria-label={`เลือกถุง ${bag}`} />
                      </td>
                      <td><strong>{bag}</strong></td>
                      <td>{unit.productCode || unit.ProductCode || "-"}</td>
                      <td>{unit.bloodType || unit.BloodType || "-"}</td>
                      <td>
                        <input
                          type="date"
                          min={today}
                          value={expiry[bag] || ""}
                          className={error ? "rsp-invalid" : undefined}
                          onChange={(e) => setExpiry((prev) => ({ ...prev, [bag]: e.target.value }))}
                          aria-label={`วันหมดอายุถุง ${bag}`}
                        />
                        {!unit.expiryDateVerified && (
                          <div><span className="rsp-warn-tag">ต้องกรอกตามฉลาก</span></div>
                        )}
                        {error && <div className="rsp-err">{error}</div>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="rsp-footer">
            <button type="button" className="rsp-btn" onClick={() => setSelectedId(null)}>ปิด</button>
            <button type="button" className="rsp-btn rsp-btn-primary" onClick={openConfirm} disabled={checkedUnits.length === 0}>
              ตรวจสอบและยืนยันรับ {checkedUnits.length} ถุง
            </button>
          </div>
        </div>
      )}

      {confirmOpen && selected && (
        <div className="rsp-overlay" role="dialog" aria-modal="true">
          <div className="rsp-modal">
            <h4>ยืนยันรับเลือดเข้าคลัง — ใบจ่าย #{requestIdOf(selected)}</h4>
            <div className="rsp-danger">⚠️ เมื่อยืนยันแล้ว ถุงจะเข้าคลังและแก้ไขไม่ได้ กรุณาตรวจสอบกับถุงจริงให้ครบก่อน</div>
            <div>
              <strong>รับเข้าคลัง {checkedUnits.length} ถุง</strong>
              <ul className="rsp-summary">
                {groupSummary.map(([label, count]) => <li key={label}>{label}: {count} ถุง</li>)}
              </ul>
            </div>
            <div>
              <strong>วันหมดอายุที่จะบันทึก</strong>
              <ul className="rsp-summary">
                {checkedUnits.map((unit) => {
                  const bag = unitBag(unit);
                  const changed = unit.expiryDateVerified && expiry[bag] !== datePart(unit.expiryDate);
                  return (
                    <li key={bag}>
                      {bag}: {thaiDate(expiry[bag])}
                      {!unit.expiryDateVerified && " (กรอกตามฉลาก)"}
                      {changed && ` (แก้จาก ${thaiDate(unit.expiryDate)})`}
                    </li>
                  );
                })}
              </ul>
            </div>
            {uncheckedUnits.length > 0 && (
              <div className="rsp-hint">
                ถุงที่ไม่ได้เลือก {uncheckedUnits.length} ถุง จะยังค้างอยู่ในรายการรอตรวจรับ: {uncheckedUnits.map(unitBag).join(", ")}
              </div>
            )}
            <label className="rsp-ack">
              <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} />
              <span>ข้าพเจ้าตรวจสอบเลขถุง ชนิด หมู่เลือด และวันหมดอายุกับถุงจริงครบถ้วนแล้ว</span>
            </label>
            <div className="rsp-footer">
              <button type="button" className="rsp-btn" onClick={() => setConfirmOpen(false)} disabled={submitting}>กลับไปแก้ไข</button>
              <button type="button" className="rsp-btn rsp-btn-primary" onClick={submit} disabled={!acknowledged || submitting}>
                {submitting ? "กำลังบันทึก..." : "ยืนยันรับเข้าคลัง"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
