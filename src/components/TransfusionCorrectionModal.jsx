import { useState } from "react";
import { apiFetch } from "../api/apiClient";
import "./TransfusionCorrectionModal.css";

// แก้ไข / ยกเลิกบันทึกการใช้เลือด
// mode "edit": แก้ HN ชื่อ วอร์ด Hb Hct (ไม่จำกัดเวลา)
// mode "undo": ยิงผิดถุง → ถุงกลับเข้าคลังและคืนยอด (ภายใน 24 ชม. หลังบ้านตรวจซ้ำ)
// ทั้งสองแบบบังคับกรอกเหตุผล หลังบ้านบันทึกประวัติพร้อมผู้ทำรายการ

const cleanText = (value) => (value === undefined || value === null || value === "-" ? "" : String(value));

export default function TransfusionCorrectionModal({ apiBaseUrl, log, mode, onClose, onChanged, showToast }) {
  const isUndo = mode === "undo";
  const [form, setForm] = useState({
    patientId: cleanText(log?.patientId),
    patientName: cleanText(log?.patientName),
    ward: cleanText(log?.ward),
    hb: log?.hbLevel ?? "",
    hct: log?.hctLevel ?? "",
  });
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const update = (field) => (event) => setForm((prev) => ({ ...prev, [field]: event.target.value }));
  const toNumber = (value) => (String(value ?? "").trim() === "" ? null : Number(value));

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    if (!reason.trim()) return setError(isUndo ? "กรุณากรอกเหตุผลการยกเลิก" : "กรุณากรอกเหตุผลการแก้ไข");

    let body;
    if (isUndo) {
      if (!window.confirm(`ยืนยันยกเลิกการบันทึกใช้ถุง ${log?.bagNumber}? ถุงจะกลับเข้าคลังและคืนยอด 1 ถุง`)) return;
      body = { reason: reason.trim() };
    } else {
      const hn = form.patientId.trim();
      const name = form.patientName.trim();
      if (!hn || !name) return setError("กรุณาระบุ HN และชื่อผู้ป่วย");
      if (/\s/.test(hn)) return setError("HN ห้ามมีช่องว่าง");
      if (/[()]/.test(name)) return setError("ชื่อผู้ป่วยห้ามมีวงเล็บ");
      if (form.ward.includes("|")) return setError("วอร์ดห้ามมีเครื่องหมาย |");
      const hb = toNumber(form.hb);
      const hct = toNumber(form.hct);
      if (hb !== null && !(hb >= 0 && hb <= 25)) return setError("ค่า Hb ต้องอยู่ระหว่าง 0 - 25 g/dL");
      if (hct !== null && !(hct >= 0 && hct <= 80)) return setError("ค่า Hct ต้องอยู่ระหว่าง 0 - 80 %");
      body = { patientId: hn, patientName: name, ward: form.ward.trim(), hbLevel: hb, hctLevel: hct, reason: reason.trim() };
    }

    setBusy(true);
    try {
      const res = await apiFetch(
        `${apiBaseUrl}/api/BloodBank/inventory/transfusion-log/${log?.id}/${isUndo ? "undo" : "correct"}`,
        { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) throw new Error(data?.message || "บันทึกไม่สำเร็จ");
      if (typeof showToast === "function") showToast(data?.message || "✅ บันทึกแล้ว");
      if (typeof onChanged === "function") onChanged();
      onClose();
    } catch (err) {
      setError(err?.message || "บันทึกไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tcm-overlay" role="dialog" aria-modal="true" aria-labelledby="tcm-title">
      <form className="tcm-root" onSubmit={handleSubmit}>
        <div className="tcm-header">
          <div>
            <h3 id="tcm-title">{isUndo ? "ยกเลิกการบันทึกใช้เลือด" : "แก้ไขบันทึกการใช้เลือด"}</h3>
            <p>ถุง {log?.bagNumber}</p>
          </div>
          <button type="button" className="tcm-close" onClick={onClose} disabled={busy} aria-label="ปิด">✕</button>
        </div>

        {isUndo ? (
          <div className="tcm-warn">
            ใช้กรณีสแกนผิดถุง และถุงนี้ยังไม่ได้ให้ผู้ป่วยจริง ถุงจะกลับเป็นสถานะพร้อมใช้ในคลัง
            และคืนยอดคลัง 1 ถุง ยกเลิกได้ภายใน 24 ชั่วโมงหลังบันทึกใช้เท่านั้น
          </div>
        ) : (
          <div className="tcm-grid">
            <label className="tcm-field">
              <span>HN ผู้ป่วย *</span>
              <input value={form.patientId} onChange={update("patientId")} disabled={busy} maxLength={50} />
            </label>
            <label className="tcm-field">
              <span>ชื่อผู้ป่วย *</span>
              <input value={form.patientName} onChange={update("patientName")} disabled={busy} maxLength={150} />
            </label>
            <label className="tcm-field tcm-span-2">
              <span>วอร์ด / หน่วยงาน</span>
              <input value={form.ward} onChange={update("ward")} disabled={busy} maxLength={100} />
            </label>
            <label className="tcm-field">
              <span>Hb ก่อนใช้ (g/dL)</span>
              <input type="number" step="0.1" min="0" max="25" value={form.hb} onChange={update("hb")} disabled={busy} />
            </label>
            <label className="tcm-field">
              <span>Hct ก่อนใช้ (%)</span>
              <input type="number" step="0.1" min="0" max="80" value={form.hct} onChange={update("hct")} disabled={busy} />
            </label>
          </div>
        )}

        <label className="tcm-reason">
          <span>{isUndo ? "เหตุผลการยกเลิก" : "เหตุผลการแก้ไข"} <b>*</b></span>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
            rows={2}
            placeholder={isUndo ? "เช่น สแกนผิดถุง ถุงยังอยู่ในตู้" : "เช่น กรอก HN ผิด"}
            disabled={busy}
          />
        </label>

        {error && <div className="tcm-error" role="alert">{error}</div>}

        <div className="tcm-footer">
          <button type="button" className="tcm-secondary" onClick={onClose} disabled={busy}>ปิด</button>
          <button type="submit" className={isUndo ? "tcm-danger" : "tcm-primary"} disabled={busy}>
            {busy ? "กำลังบันทึก…" : isUndo ? "ยืนยันยกเลิกการบันทึกใช้" : "บันทึกการแก้ไข"}
          </button>
        </div>
      </form>
    </div>
  );
}
