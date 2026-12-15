import { useMemo, useState } from "react";
import { apiFetch } from "../api/apiClient";
import "./ExchangeMatchModal.css";

// หน้าต่างกดรับประกาศแลกเปลี่ยน
// - "รับอย่างเดียว": รับถุงจากผู้ประกาศ (โอนทางเดียว)
// - "แลกกลับ": ระบุถุงของตนที่ส่งกลับให้ผู้ประกาศ (ถุงในระบบ หรือถุงนอกระบบ + ติ๊กนับในยอดคลัง)
// หลังบ้านตรวจซ้ำทุกเงื่อนไข และสร้างรายการส่งกลับที่ผู้ประกาศสแกนรับในแท็บสแกนรับถุง

const BLOOD_TYPES = ["O", "A", "B", "AB"];
const norm = (value) => String(value ?? "").trim().toUpperCase();
const toDateInput = (value) => {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export default function ExchangeMatchModal({
  apiBaseUrl,
  post,
  currentHospitalId,
  myUnits,
  productOptions,
  defaultProductCode,
  sourceHospitalName,
  onClose,
  onMatched,
  showToast,
  // อนุมัติคำขอส่งตรงถึง รพ.ศูนย์: บังคับแลกกลับ (ไม่มีโหมดรับอย่างเดียว)
  requireReturnBag = false,
}) {
  const [mode, setMode] = useState(requireReturnBag ? "swap" : "receive");
  const [form, setForm] = useState({
    bagNumber: "",
    bloodType: norm(post?.bloodType) || "O",
    productCode: defaultProductCode || "PRC",
    expiryDate: "",
    countedInStock: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // ถุงพร้อมใช้ในคลังของโรงพยาบาลนี้ (ใช้เติมข้อมูลอัตโนมัติเมื่อกรอกเลขถุงที่อยู่ในระบบ)
  const availableUnits = useMemo(
    () =>
      (Array.isArray(myUnits) ? myUnits : []).filter(
        (u) =>
          String(u.hospitalId ?? u.HospitalId) === String(currentHospitalId) &&
          norm(u.status ?? u.Status) === "AVAILABLE",
      ),
    [myUnits, currentHospitalId],
  );
  const matchedUnit = availableUnits.find((u) => norm(u.bagNumber ?? u.BagNumber) === norm(form.bagNumber));
  const isInSystem = Boolean(matchedUnit);

  const updateBag = (value) => {
    const unit = availableUnits.find((u) => norm(u.bagNumber ?? u.BagNumber) === norm(value));
    setForm((prev) =>
      unit
        ? {
            ...prev,
            bagNumber: value,
            bloodType: norm(unit.bloodType ?? unit.BloodType) || prev.bloodType,
            productCode: norm(unit.productCode ?? unit.ProductCode) || prev.productCode,
            expiryDate: toDateInput(unit.expiryDate ?? unit.ExpiryDate) || prev.expiryDate,
            countedInStock: false,
          }
        : { ...prev, bagNumber: value },
    );
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    let returnBag = null;
    if (mode === "swap") {
      const bag = norm(form.bagNumber);
      if (!bag) return setError("กรุณาระบุหมายเลขถุงที่ส่งแลกกลับ");
      if (bag === norm(post?.bagNumber)) return setError("ถุงที่ส่งแลกกลับต้องไม่ใช่ถุงเดียวกับในประกาศ");
      if (!form.expiryDate) return setError("กรุณาระบุวันหมดอายุของถุงที่ส่งแลกกลับ");
      if (form.expiryDate < toDateInput(new Date())) return setError("ถุงที่ส่งแลกกลับหมดอายุแล้ว");
      returnBag = {
        bagNumber: bag,
        bloodType: form.bloodType,
        productCode: form.productCode,
        expiryDate: form.expiryDate,
        countedInStock: !isInSystem && Boolean(form.countedInStock),
      };
    }

    const confirmText =
      mode === "swap"
        ? `ยืนยันรับถุง ${post?.bagNumber} และส่งถุง ${norm(form.bagNumber)} แลกกลับให้ ${sourceHospitalName || "ผู้ประกาศ"}?`
        : `ยืนยันรับถุง ${post?.bagNumber} จาก ${sourceHospitalName || "ผู้ประกาศ"} (รับอย่างเดียว ไม่ส่งถุงกลับ)?`;
    if (!window.confirm(confirmText)) return;

    setBusy(true);
    try {
      const res = await apiFetch(`${apiBaseUrl}/api/BloodBank/exchange/match/${post?.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ matchingHospitalId: currentHospitalId, returnBag }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) throw new Error(data?.message || "ไม่สามารถทำรายการจับคู่ได้");
      if (typeof showToast === "function") showToast(`🤝 ${data?.message || "จับคู่สำเร็จ"}`);
      if (typeof onMatched === "function") onMatched();
      onClose();
    } catch (err) {
      setError(err?.message || "ไม่สามารถทำรายการจับคู่ได้");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="emm-overlay" role="dialog" aria-modal="true" aria-labelledby="emm-title">
      <form className="emm-root" onSubmit={handleSubmit}>
        <div className="emm-header">
          <div>
            <h3 id="emm-title">{requireReturnBag ? "อนุมัติคำขอแลกเปลี่ยน" : "กดรับสลับคลังย่อย"}</h3>
            <p>
              ถุง {post?.bagNumber} • หมู่ {post?.bloodType} • จาก {sourceHospitalName || "-"}
            </p>
          </div>
          <button type="button" className="emm-close" onClick={onClose} disabled={busy} aria-label="ปิด">✕</button>
        </div>

        {requireReturnBag && (
          <div className="emm-note">
            การอนุมัติจะตัดยอดคลังของโรงพยาบาลผู้ส่งคำขอทันที และต้องระบุถุงของโรงพยาบาลศูนย์ส่งแลกกลับ 1 ถุง
            หากแลกไม่ได้ให้ปิดหน้าต่างนี้แล้วกดปฏิเสธคำขอ
          </div>
        )}

        {!requireReturnBag && (
        <div className="emm-modes">
          <label className={mode === "receive" ? "emm-mode emm-mode-active" : "emm-mode"}>
            <input type="radio" name="emm-mode" checked={mode === "receive"} onChange={() => setMode("receive")} disabled={busy} />
            <span><b>รับอย่างเดียว</b><small>รับถุงจากผู้ประกาศ ไม่ส่งถุงกลับ</small></span>
          </label>
          <label className={mode === "swap" ? "emm-mode emm-mode-active" : "emm-mode"}>
            <input type="radio" name="emm-mode" checked={mode === "swap"} onChange={() => setMode("swap")} disabled={busy} />
            <span><b>แลกกลับ</b><small>ส่งถุงของเรากลับให้ผู้ประกาศ 1 ถุง</small></span>
          </label>
        </div>
        )}

        {mode === "swap" && (
          <div className="emm-grid">
            <label className="emm-field emm-span-2">
              <span>หมายเลขถุงที่ส่งกลับ *</span>
              <input value={form.bagNumber} onChange={(e) => updateBag(e.target.value)} disabled={busy} maxLength={50} list="emm-bag-list" placeholder="สแกนหรือพิมพ์เลขถุง" />
              <datalist id="emm-bag-list">
                {availableUnits.slice(0, 300).map((u) => (
                  <option key={u.id ?? u.Id ?? u.bagNumber} value={u.bagNumber ?? u.BagNumber}>
                    {`${u.productCode ?? u.ProductCode ?? ""} หมู่ ${u.bloodType ?? u.BloodType ?? ""}`}
                  </option>
                ))}
              </datalist>
            </label>
            <label className="emm-field">
              <span>หมู่เลือด *</span>
              <select value={form.bloodType} onChange={(e) => setForm({ ...form, bloodType: e.target.value })} disabled={busy || isInSystem}>
                {BLOOD_TYPES.map((t) => <option key={t} value={t}>หมู่ {t}</option>)}
              </select>
            </label>
            <label className="emm-field">
              <span>ผลิตภัณฑ์ *</span>
              <select value={form.productCode} onChange={(e) => setForm({ ...form, productCode: e.target.value })} disabled={busy || isInSystem}>
                {(productOptions || []).map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                {!(productOptions || []).some((p) => p.value === form.productCode) && <option value={form.productCode}>{form.productCode}</option>}
              </select>
            </label>
            <label className="emm-field emm-span-2">
              <span>วันหมดอายุ *</span>
              <input type="date" value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} disabled={busy || isInSystem} />
            </label>

            {form.bagNumber.trim() && (isInSystem ? (
              <div className="emm-info emm-span-2">
                ถุงนี้อยู่ในคลังของคุณ ระบบใช้ข้อมูลถุงจากคลัง และจะตัดยอดคลังของคุณ 1 ถุงเมื่อยืนยัน
              </div>
            ) : (
              <label className="emm-counted emm-span-2">
                <input type="checkbox" checked={Boolean(form.countedInStock)} onChange={(e) => setForm({ ...form, countedInStock: e.target.checked })} disabled={busy} />
                <span>
                  <b>ถุงนี้ไม่ได้อยู่ในระบบ</b> — ติ๊กถ้าถุงนี้นับอยู่ในยอดคลังของโรงพยาบาลแล้ว ระบบจะตัดยอดคลัง 1 ถุงเมื่อยืนยัน
                  ถ้าไม่ติ๊ก ระบบจะไม่ตัดยอดคลัง
                </span>
              </label>
            ))}
          </div>
        )}

        <div className="emm-note">
          {mode === "swap"
            ? "ผู้ประกาศจะสแกนรับถุงที่ส่งกลับในแท็บสแกนรับถุงเมื่อได้รับถุง ส่วนคุณสแกนรับถุงจากประกาศเมื่อได้รับถุงเช่นกัน"
            : "เมื่อได้รับถุงแล้ว ให้สแกนรับเข้าคลังในแท็บสแกนรับถุง ยอดคลังของคุณจะเพิ่มเมื่อสแกนรับ"}
        </div>

        {error && <div className="emm-error" role="alert">{error}</div>}

        <div className="emm-footer">
          <button type="button" className="emm-secondary" onClick={onClose} disabled={busy}>ยกเลิก</button>
          <button type="submit" className="emm-primary" disabled={busy}>
            {busy ? "กำลังบันทึก…" : mode === "swap" ? "ยืนยันรับและแลกกลับ" : "ยืนยันรับถุง"}
          </button>
        </div>
      </form>
    </div>
  );
}
