import { useState } from "react";
import { apiFetch } from "../api/apiClient";
import "./IntakeCorrectionModal.css";

// หน้าต่างแก้ไขข้อมูลถุงที่สแกนรับเข้าคลังผิด
// หลังบ้านตรวจสิทธิ์/เงื่อนไขซ้ำ ย้ายยอดคลังเมื่อเปลี่ยนผลิตภัณฑ์/หมู่เลือด/แหล่งที่มา และบันทึกประวัติทุกครั้ง
// props: unit (ถุงจากรายการ), productOptions / sourceOptions: [{ value, label }]

const BLOOD_TYPES = ["O", "A", "B", "AB"];

const pick = (unit, camel, pascal, fallback = "") => unit?.[camel] ?? unit?.[pascal] ?? fallback;
const toInputDate = (value) => {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : "";
};
const withCurrent = (options, current) =>
  current && !options.some((o) => o.value === current) ? [{ value: current, label: current }, ...options] : options;

export default function IntakeCorrectionModal({ apiBaseUrl, unit, productOptions = [], sourceOptions = [], onClose, onChanged, showToast }) {
  const original = {
    bagNumber: String(pick(unit, "bagNumber", "BagNumber")).trim().toUpperCase(),
    productCode: String(pick(unit, "productCode", "ProductCode", "PRC")).trim().toUpperCase(),
    bloodType: String(pick(unit, "bloodType", "BloodType")).trim().toUpperCase(),
    source: String(pick(unit, "source", "Source", "CENTER")).trim().toUpperCase(),
    expiryDate: toInputDate(pick(unit, "expiryDate", "ExpiryDate")),
  };
  const [form, setForm] = useState(original);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const update = (field) => (event) => setForm((prev) => ({ ...prev, [field]: event.target.value }));
  const changed = (field) => String(form[field]).trim().toUpperCase() !== String(original[field]).trim().toUpperCase();
  const stockWillMove = changed("productCode") || changed("bloodType") || changed("source");
  const today = new Date().toISOString().slice(0, 10);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    const bagNumber = form.bagNumber.trim().toUpperCase();
    if (!bagNumber) return setError("กรุณาระบุหมายเลขถุงเลือด");
    if (!form.expiryDate) return setError("กรุณาระบุวันหมดอายุ");
    if (!["bagNumber", "productCode", "bloodType", "source", "expiryDate"].some(changed))
      return setError("ยังไม่ได้แก้ไขข้อมูลใด");
    if (!reason.trim()) return setError("กรุณากรอกเหตุผลการแก้ไข");
    if (form.expiryDate < today && changed("expiryDate") &&
        !window.confirm("วันหมดอายุที่ระบุผ่านมาแล้ว ถุงนี้จะถือว่าหมดอายุ ยืนยันบันทึกหรือไม่?"))
      return;

    setBusy(true);
    try {
      const res = await apiFetch(`${apiBaseUrl}/api/BloodBank/inventory/units/${pick(unit, "id", "Id")}/correct`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bagNumber,
          productCode: form.productCode,
          bloodType: form.bloodType,
          source: form.source,
          expiryDate: form.expiryDate,
          reason: reason.trim(),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body?.success === false) throw new Error(body?.message || "บันทึกการแก้ไขไม่สำเร็จ");
      if (typeof showToast === "function") showToast(body?.message || "✅ แก้ไขข้อมูลถุงแล้ว");
      if (typeof onChanged === "function") onChanged();
      onClose();
    } catch (err) {
      setError(err?.message || "บันทึกการแก้ไขไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  const fieldClass = (field) => `icm-field${changed(field) ? " icm-changed" : ""}`;

  return (
    <div className="icm-overlay" role="dialog" aria-modal="true" aria-labelledby="icm-title">
      <form className="icm-root" onSubmit={handleSubmit}>
        <div className="icm-header">
          <div>
            <h3 id="icm-title">แก้ไขข้อมูลถุงที่รับเข้าคลัง</h3>
            <p>ถุงเดิม: {original.bagNumber}</p>
          </div>
          <button type="button" className="icm-close" onClick={onClose} disabled={busy} aria-label="ปิด">✕</button>
        </div>

        <div className="icm-grid">
          <label className={`${fieldClass("bagNumber")} icm-span-2`}>
            <span>หมายเลขถุง</span>
            <input value={form.bagNumber} onChange={update("bagNumber")} disabled={busy} maxLength={100} autoFocus />
          </label>
          <label className={fieldClass("productCode")}>
            <span>ผลิตภัณฑ์</span>
            <select value={form.productCode} onChange={update("productCode")} disabled={busy}>
              {withCurrent(productOptions, original.productCode).map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </label>
          <label className={fieldClass("bloodType")}>
            <span>หมู่เลือด</span>
            <select value={form.bloodType} onChange={update("bloodType")} disabled={busy}>
              {(BLOOD_TYPES.includes(original.bloodType) ? BLOOD_TYPES : [original.bloodType, ...BLOOD_TYPES]).map((t) => (
                <option key={t} value={t}>หมู่ {t}</option>
              ))}
            </select>
          </label>
          <label className={fieldClass("source")}>
            <span>แหล่งที่มา</span>
            <select value={form.source} onChange={update("source")} disabled={busy}>
              {withCurrent(sourceOptions, original.source).map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </label>
          <label className={fieldClass("expiryDate")}>
            <span>วันหมดอายุ</span>
            <input type="date" value={form.expiryDate} onChange={update("expiryDate")} disabled={busy} />
          </label>
        </div>

        {stockWillMove && (
          <div className="icm-note">
            ระบบจะย้ายยอดคลัง 1 ถุง จาก {original.productCode} หมู่ {original.bloodType} ({original.source}) ไปเป็น{" "}
            {form.productCode} หมู่ {form.bloodType} ({form.source}) และบันทึกประวัติการเปลี่ยนยอด
          </div>
        )}

        <label className="icm-reason">
          <span>เหตุผลการแก้ไข <b>*</b></span>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
            rows={2}
            placeholder="เช่น สแกนเลขถุงผิด / เลือกหมู่เลือดผิด"
            disabled={busy}
          />
        </label>

        {error && <div className="icm-error" role="alert">{error}</div>}

        <div className="icm-footer">
          <button type="button" className="icm-secondary" onClick={onClose} disabled={busy}>ยกเลิก</button>
          <button type="submit" className="icm-primary" disabled={busy}>{busy ? "กำลังบันทึก…" : "บันทึกการแก้ไข"}</button>
        </div>
      </form>
    </div>
  );
}
