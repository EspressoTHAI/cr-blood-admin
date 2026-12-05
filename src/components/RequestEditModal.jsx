import { useEffect, useState } from "react";
import { apiFetch } from "../api/apiClient";
import "./RequestEditModal.css";

// หน้าต่างแก้ไขใบคำขอเลือด (ฟอร์มเดียวกับใบขอเลือด แสดงเป็น modal)
// สิทธิ์แก้รายช่องมาจากหลังบ้าน (editPolicy.editableFields) และหลังบ้านตรวจซ้ำทุกครั้ง
// ทุกการแก้ไขต้องกรอกเหตุผล หลังบ้านบันทึกค่าเดิม/ค่าใหม่ลง log

const STOCK_REASONS = [
  "Min Stock ต่ำ",
  "เตรียมรับ Refer",
  "สำรองช่วงวันหยุด",
  "รองรับ Massive transfusion",
  "รองรับ OR",
  "รองรับ Trauma",
  "เตรียมเคส High Risk",
];
const OTHER_REASON = "อื่นๆ";

const toInputDate = (value) => {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : "";
};
const toNumberOrNull = (value) => {
  const text = String(value ?? "").trim();
  return text === "" ? null : Number(text);
};
const splitStockReason = (value) => {
  const text = String(value || "");
  if (!text) return { requestReason: "", otherReason: "" };
  if (STOCK_REASONS.includes(text)) return { requestReason: text, otherReason: "" };
  const match = text.match(/^อื่นๆ:\s*(.*)$/);
  return { requestReason: OTHER_REASON, otherReason: match ? match[1] : text };
};
const emptyDonor = () => ({
  id: null,
  relativeName: "",
  relationship: "",
  telephone: "",
  donationDate: "",
  donationBagNumber: "",
  donationHospitalId: null,
  remark: "",
  status: "Waiting",
});

// ประวัติการแพ้เลือด: เลือก ปฏิเสธ / มีประวัติ (เหมือนฟอร์มขอเลือด)
const ALLERGY_DENY_TEXT = "ปฏิเสธการแพ้เลือด";
// รองรับข้อมูลเก่าที่พิมพ์เอง เช่น "ปฎิเสธการแพ้เลือด" (สะกดผิด)
const isAllergyDenyText = (value) => /^\s*(ปฏิเสธ|ปฎิเสธ)/.test(String(value ?? ""));

export default function RequestEditModal({ apiBaseUrl, requestId, onClose, onChanged, showToast }) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [original, setOriginal] = useState(null);
  const [policy, setPolicy] = useState(null);
  const [form, setForm] = useState(null);
  const [donors, setDonors] = useState([]);
  const [products, setProducts] = useState([]);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    apiFetch(`${apiBaseUrl}/api/BloodBank/requests/${requestId}/edit-data`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body?.success) throw new Error(body?.message || `โหลดข้อมูลใบคำขอไม่สำเร็จ (HTTP ${res.status})`);
        if (cancelled) return;
        const req = body.request;
        setOriginal(req);
        setPolicy(body.editPolicy);
        setForm({
          patientName: req.patientName || "",
          diagnosis: req.diagnosis || "",
          hb: req.hbLevel ?? "",
          hct: req.hctLevel ?? "",
          allergyStatus: isAllergyDenyText(req.allergyHistory) ? "deny" : String(req.allergyHistory ?? "").trim() ? "has" : "",
          allergyHistory: isAllergyDenyText(req.allergyHistory) ? "" : req.allergyHistory || "",
          urgency: req.urgency || "Normal",
          bloodType: req.bloodType || "O",
          productCode: req.productCode || "",
          amount: req.amount ?? 1,
          ...splitStockReason(req.requestReason),
        });
        setDonors(
          (body.donors || []).map((d) => ({
            id: d.id,
            relativeName: d.relativeName || "",
            relationship: d.relationship || "",
            telephone: d.telephone || "",
            donationDate: toInputDate(d.donationDate),
            donationBagNumber: d.donationBagNumber || "",
            donationHospitalId: d.donationHospitalId ?? null,
            remark: d.remark || "",
            status: d.status || "Waiting",
          })),
        );
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err?.message || "โหลดข้อมูลใบคำขอไม่สำเร็จ");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    apiFetch(`${apiBaseUrl}/api/bloodbank/products`)
      .then((res) => (res.ok ? res.json() : []))
      .then((raw) => {
        if (cancelled) return;
        const list = Array.isArray(raw) ? raw : raw?.value || raw?.data || [];
        setProducts(
          list
            .map((item) => {
              const clean = {};
              Object.keys(item || {}).forEach((key) => { clean[key.toLowerCase()] = item[key]; });
              return {
                productCode: clean.product_code || clean.productcode || "",
                productName: clean.product_name || clean.productname || "",
              };
            })
            .filter((p) => p.productCode),
        );
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, requestId]);

  const editable = new Set(policy?.editableFields || []);
  const canEdit = Boolean(policy?.canEdit);
  const isPatient = String(original?.requestType || "Patient").toLowerCase() !== "stock";
  const locked = (field) => busy || !canEdit || !editable.has(field);
  // ค่าที่ส่งไปบันทึก: ปฏิเสธ → ข้อความมาตรฐาน (คงค่าเดิมถ้าเดิมเป็นปฏิเสธอยู่แล้ว เพื่อไม่นับเป็นการแก้ไข)
  // มีประวัติ → รายละเอียดที่กรอก, ยังไม่เลือก (ใบเก่าที่ว่าง) → คงค่าเดิม
  const allergyValue = () => {
    if (form.allergyStatus === "deny")
      return isAllergyDenyText(original?.allergyHistory) ? original.allergyHistory : ALLERGY_DENY_TEXT;
    if (form.allergyStatus === "has") return String(form.allergyHistory ?? "").trim();
    return original?.allergyHistory || "";
  };
  const update = (field) => (event) => setForm((prev) => ({ ...prev, [field]: event.target.value }));
  const updateDonor = (index, field, value) =>
    setDonors((prev) => prev.map((d, i) => (i === index ? { ...d, [field]: value } : d)));

  // รายการสินค้าต้องมีค่าปัจจุบันเสมอ แม้ผลิตภัณฑ์นั้นจะไม่อยู่ในรายการแล้ว
  const productOptions =
    form && form.productCode && !products.some((p) => p.productCode === form.productCode)
      ? [{ productCode: form.productCode, productName: "" }, ...products]
      : products;

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setError("กรุณากรอกเหตุผลการแก้ไข");
      return;
    }

    if (editable.has("amount") && (!Number.isInteger(Number(form.amount)) || Number(form.amount) <= 0)) {
      setError("จำนวนยูนิตที่ขอเบิกต้องเป็นจำนวนเต็มมากกว่า 0");
      return;
    }
    if (isPatient) {
      // ตรวจเฉพาะช่องที่แก้ (เหมือนหลังบ้าน) เพื่อไม่ให้ข้อมูลเก่าที่ไม่ครบขวางการแก้ช่องอื่น
      const changed = (value, before) => String(value ?? "").trim() !== String(before ?? "").trim();
      if (changed(form.patientName, original?.patientName) && !form.patientName.trim()) {
        setError("กรุณากรอกชื่อผู้ป่วย");
        return;
      }
      if (changed(form.diagnosis, original?.diagnosis) && !form.diagnosis.trim()) {
        setError("กรุณากรอกการวินิจฉัย");
        return;
      }
      if (changed(form.hb, original?.hbLevel) || changed(form.hct, original?.hctLevel)) {
        const hasHb = String(form.hb ?? "").trim() !== "";
        const hasHct = String(form.hct ?? "").trim() !== "";
        if (!hasHb && !hasHct) {
          setError("กรุณากรอก Hemoglobin หรือ Hematocrit อย่างน้อย 1 ช่อง");
          return;
        }
        if (hasHb && !(Number(form.hb) >= 0 && Number(form.hb) <= 25)) {
          setError("ค่า Hb ต้องอยู่ระหว่าง 0 - 25 g/dL");
          return;
        }
        if (hasHct && !(Number(form.hct) >= 0 && Number(form.hct) <= 80)) {
          setError("ค่า Hct ต้องอยู่ระหว่าง 0 - 80 %");
          return;
        }
      }
      if (form.allergyStatus === "has" && !String(form.allergyHistory ?? "").trim()) {
        setError("กรุณาระบุรายละเอียดประวัติการแพ้เลือด");
        return;
      }
      const filledDonors = donors.filter((d) => d.relativeName.trim());
      const names = filledDonors.map((d) => d.relativeName.trim().toLowerCase());
      if (new Set(names).size !== names.length) {
        setError("พบรายชื่อญาติผู้บริจาคโลหิตซ้ำกัน กรุณาตรวจสอบข้อมูล");
        return;
      }
      const badPhone = filledDonors.findIndex((d) => d.telephone.trim() && !/^\d{10}$/.test(d.telephone.trim()));
      if (badPhone >= 0) {
        setError(`เบอร์โทรศัพท์ของผู้บริจาคคนที่ ${badPhone + 1} ต้องเป็นตัวเลข 10 หลัก`);
        return;
      }
    } else if (!form.requestReason || (form.requestReason === OTHER_REASON && !form.otherReason.trim())) {
      setError("กรุณาระบุเหตุผลการขอสำรองคลัง");
      return;
    }

    const finalStockReason = isPatient
      ? null
      : form.requestReason === OTHER_REASON
        ? `${OTHER_REASON}: ${form.otherReason.trim()}`
        : form.requestReason;

    const payload = {
      patientName: isPatient ? form.patientName : null,
      diagnosis: isPatient ? form.diagnosis : null,
      hbLevel: isPatient ? toNumberOrNull(form.hb) : null,
      hctLevel: isPatient ? toNumberOrNull(form.hct) : null,
      allergyHistory: isPatient ? allergyValue() : null,
      requestReason: finalStockReason,
      urgency: form.urgency,
      bloodType: form.bloodType,
      productCode: form.productCode,
      amount: Number(form.amount),
      donors: isPatient
        ? donors
            .filter((d) => d.relativeName.trim())
            .map((d) => ({
              id: d.id,
              relativeName: d.relativeName.trim(),
              relationship: d.relationship.trim() || null,
              telephone: d.telephone.trim() || null,
              donationDate: d.donationDate || null,
              donationBagNumber: d.donationBagNumber.trim() || null,
              donationHospitalId: d.donationHospitalId,
              remark: d.remark.trim() || null,
            }))
        : null,
      reason: trimmedReason,
      expectedStatus: original?.status,
    };

    setBusy(true);
    try {
      const res = await apiFetch(`${apiBaseUrl}/api/BloodBank/requests/${requestId}/edit`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body?.success === false) throw new Error(body?.message || "บันทึกการแก้ไขไม่สำเร็จ");
      if (typeof showToast === "function") showToast(body?.message || "✅ บันทึกการแก้ไขแล้ว");
      if (typeof onChanged === "function") onChanged();
      onClose();
    } catch (err) {
      setError(err?.message || "บันทึกการแก้ไขไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rem-overlay" role="dialog" aria-modal="true" aria-labelledby="rem-title">
      <form className="rem-root" onSubmit={handleSubmit}>
        <div className="rem-header">
          <div>
            <h3 id="rem-title">แก้ไขใบคำขอ #{requestId}</h3>
            {original && (
              <p>
                {isPatient ? "ขอเลือดรายผู้ป่วย" : "ขอสำรองคลัง"} · สถานะ {original.status}
                {Number(original.approvedQuantity ?? 0) > 0 && ` · อนุมัติแล้ว ${original.approvedQuantity} ถุง`}
              </p>
            )}
          </div>
          <button type="button" className="rem-close" onClick={onClose} disabled={busy} aria-label="ปิด">✕</button>
        </div>

        {loading ? (
          <div className="rem-empty">กำลังโหลดข้อมูลใบคำขอ…</div>
        ) : loadError ? (
          <div className="rem-error" role="alert">{loadError}</div>
        ) : (
          <>
            {policy?.message && (
              <div className={`rem-note${canEdit ? "" : " rem-note-blocked"}`}>{policy.message}</div>
            )}

            {isPatient && (
              <section className="rem-section">
                <div className="form-section-title">ข้อมูลผู้ป่วย</div>
                <div className="rem-grid">
                  <label className="rem-field rem-span-2">
                    <span>ชื่อ-สกุลผู้ป่วย *</span>
                    <input className="form-control-modern" value={form.patientName} onChange={update("patientName")} disabled={locked("patientName")} />
                  </label>
                  <label className="rem-field rem-span-2">
                    <span>การวินิจฉัย *</span>
                    <input className="form-control-modern" value={form.diagnosis} onChange={update("diagnosis")} disabled={locked("diagnosis")} />
                  </label>
                  <label className="rem-field">
                    <span>Hemoglobin (g/dL)</span>
                    <input className="form-control-modern" type="number" step="0.1" min="0" max="25" value={form.hb} onChange={update("hb")} disabled={locked("hbLevel")} />
                  </label>
                  <label className="rem-field">
                    <span>Hematocrit (%)</span>
                    <input className="form-control-modern" type="number" step="0.1" min="0" max="80" value={form.hct} onChange={update("hct")} disabled={locked("hctLevel")} />
                  </label>
                  <div className="rem-field rem-span-2">
                    <span>ประวัติการแพ้เลือด</span>
                    <div className="rem-choice" role="radiogroup" aria-label="ประวัติการแพ้เลือด">
                      {[
                        { value: "deny", label: ALLERGY_DENY_TEXT },
                        { value: "has", label: "มีประวัติการแพ้เลือด" },
                      ].map((option) => (
                        <label key={option.value} className={form.allergyStatus === option.value ? `rem-choice-item rem-choice-${option.value}` : "rem-choice-item"}>
                          <input
                            type="radio"
                            name="rem-allergy-status"
                            checked={form.allergyStatus === option.value}
                            disabled={locked("allergyHistory")}
                            onChange={() => setForm((prev) => ({ ...prev, allergyStatus: option.value }))}
                          />
                          {option.label}
                        </label>
                      ))}
                    </div>
                    {form.allergyStatus === "has" && (
                      <input className="form-control-modern" value={form.allergyHistory} onChange={update("allergyHistory")} disabled={locked("allergyHistory")} maxLength={500} placeholder="ระบุรายละเอียดการแพ้เลือด" />
                    )}
                  </div>
                </div>
                <div className="rem-hint">** กรอก Hemoglobin หรือ Hematocrit อย่างน้อย 1 ช่อง</div>
              </section>
            )}

            {!isPatient && (
              <section className="rem-section">
                <div className="form-section-title">เหตุผลการขอสำรองคลัง</div>
                <div className="rem-grid">
                  <label className="rem-field rem-span-2">
                    <span>เหตุผล *</span>
                    <select className="form-control-modern" value={form.requestReason} onChange={update("requestReason")} disabled={locked("requestReason")}>
                      <option value="">-- เลือกเหตุผลในการสำรอง --</option>
                      {STOCK_REASONS.map((item) => <option key={item} value={item}>{item}</option>)}
                      <option value={OTHER_REASON}>อื่น ๆ</option>
                    </select>
                  </label>
                  {form.requestReason === OTHER_REASON && (
                    <label className="rem-field rem-span-2">
                      <span>ระบุเหตุผลเพิ่มเติม *</span>
                      <input className="form-control-modern" value={form.otherReason} onChange={update("otherReason")} disabled={locked("requestReason")} />
                    </label>
                  )}
                </div>
              </section>
            )}

            <section className="rem-section">
              <div className="form-section-title">รายการโลหิตที่ขอ</div>
              <div className="rem-grid">
                <label className="rem-field">
                  <span>ความเร่งด่วน</span>
                  <select className="form-control-modern" value={form.urgency} onChange={update("urgency")} disabled={locked("urgency")}>
                    <option value="Normal">Normal (เบิกปกติ)</option>
                    <option value="Emergency">Emergency (กรณีด่วนวิกฤตต้องใช้ทันที)</option>
                    {!["Normal", "Emergency"].includes(form.urgency) && <option value={form.urgency}>{form.urgency}</option>}
                  </select>
                </label>
                <label className="rem-field">
                  <span>หมู่เลือด</span>
                  <select className="form-control-modern" value={form.bloodType} onChange={update("bloodType")} disabled={locked("bloodType")}>
                    <option value="O">หมู่ O</option>
                    <option value="A">หมู่ A</option>
                    <option value="B">หมู่ B</option>
                    <option value="AB">หมู่ AB</option>
                    <option value="Unknown">Unknown (ยังไม่ทราบหมู่)</option>
                    {!["O", "A", "B", "AB", "Unknown"].includes(form.bloodType) && <option value={form.bloodType}>{form.bloodType}</option>}
                  </select>
                </label>
                <label className="rem-field">
                  <span>ผลิตภัณฑ์</span>
                  <select className="form-control-modern" value={form.productCode} onChange={update("productCode")} disabled={locked("productCode")}>
                    {productOptions.map((p) => (
                      <option key={p.productCode} value={p.productCode}>
                        {p.productName ? `${p.productCode} – ${p.productName}` : p.productCode}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="rem-field">
                  <span>จำนวน (ยูนิต)</span>
                  <input className="form-control-modern" type="number" min="1" step="1" value={form.amount} onChange={update("amount")} disabled={locked("amount")} />
                </label>
              </div>
            </section>

            {isPatient && (
              <section className="rem-section">
                <div className="rem-section-head">
                  <div className="form-section-title">ญาติบริจาคโลหิตทดแทน</div>
                  <button type="button" className="rem-secondary" onClick={() => setDonors((prev) => [...prev, emptyDonor()])} disabled={locked("donors")}>
                    + เพิ่มญาติ
                  </button>
                </div>
                {donors.length === 0 && <div className="rem-hint">ไม่มีข้อมูลญาติบริจาค</div>}
                {donors.map((donor, index) => {
                  const removable = String(donor.status || "Waiting").toLowerCase() === "waiting";
                  return (
                    <div key={donor.id ?? `new-${index}`} className="rem-donor">
                      <div className="rem-donor-head">
                        <b>ญาติคนที่ {index + 1}</b>
                        {donor.id && donor.status && <span className="rem-tag">{donor.status}</span>}
                        <button
                          type="button"
                          className="rem-link-danger"
                          onClick={() => setDonors((prev) => prev.filter((_, i) => i !== index))}
                          disabled={locked("donors") || !removable}
                          title={removable ? "ลบญาติคนนี้" : "ลบไม่ได้ เนื่องจากสถานะไม่ใช่ Waiting"}
                        >
                          ลบ
                        </button>
                      </div>
                      <div className="rem-grid">
                        <label className="rem-field"><span>ชื่อ-สกุลญาติ</span>
                          <input className="form-control-modern" value={donor.relativeName} onChange={(e) => updateDonor(index, "relativeName", e.target.value)} disabled={locked("donors")} />
                        </label>
                        <label className="rem-field"><span>ความสัมพันธ์</span>
                          <input className="form-control-modern" value={donor.relationship} onChange={(e) => updateDonor(index, "relationship", e.target.value)} disabled={locked("donors")} />
                        </label>
                        <label className="rem-field"><span>เบอร์โทรศัพท์</span>
                          <input className="form-control-modern" value={donor.telephone} onChange={(e) => updateDonor(index, "telephone", e.target.value)} disabled={locked("donors")} />
                        </label>
                        <label className="rem-field"><span>วันที่บริจาค</span>
                          <input className="form-control-modern" type="date" value={donor.donationDate} onChange={(e) => updateDonor(index, "donationDate", e.target.value)} disabled={locked("donors")} />
                        </label>
                        <label className="rem-field"><span>เลขถุงโลหิต</span>
                          <input className="form-control-modern" value={donor.donationBagNumber} onChange={(e) => updateDonor(index, "donationBagNumber", e.target.value)} disabled={locked("donors")} />
                        </label>
                        <label className="rem-field"><span>หมายเหตุ</span>
                          <input className="form-control-modern" value={donor.remark} onChange={(e) => updateDonor(index, "remark", e.target.value)} disabled={locked("donors")} />
                        </label>
                      </div>
                    </div>
                  );
                })}
              </section>
            )}

            {canEdit && (
              <label className="rem-reason">
                <span>เหตุผลการแก้ไข <b>*</b></span>
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={500}
                  rows={2}
                  placeholder="เช่น พิมพ์ชื่อผู้ป่วยผิด / เลือกหมู่เลือดผิด"
                  disabled={busy}
                />
              </label>
            )}
          </>
        )}

        {error && <div className="rem-error" role="alert">{error}</div>}

        <div className="rem-footer">
          <button type="button" className="rem-secondary" onClick={onClose} disabled={busy}>ยกเลิก</button>
          {canEdit && !loading && !loadError && (
            <button type="submit" className="rem-primary" disabled={busy}>
              {busy ? "กำลังบันทึก…" : "บันทึกการแก้ไข"}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
