import { useState } from "react";
import Icon from "./Icon";
import { SLIP_LIMITS, validateSlipSize } from "./refillSlipSize";
import "./PatientRefill.css";

// เลือกขนาดกระดาษก่อนพิมพ์ใบนัดผู้ป่วย
const OPTIONS = [
  { kind: "a5", label: "A5 (148 × 210 มม.)", hint: "เครื่องพิมพ์ทั่วไป ใช้กระดาษ A5 หรือ A4 พับครึ่ง" },
  { kind: "receipt80", label: "ใบเสร็จ 80 มม.", hint: "เครื่องพิมพ์ใบเสร็จ (Thermal) ความยาวตามเนื้อหา" },
  { kind: "custom", label: "กำหนดขนาดเอง", hint: "ระบุความกว้าง / ความยาวของกระดาษเป็นมิลลิเมตร" },
];

export default function RefillSlipSizeModal({ item, initialSize, onCancel, onConfirm }) {
  const [size, setSize] = useState(initialSize);
  const [error, setError] = useState("");

  const update = (patch) => {
    setError("");
    setSize((prev) => ({ ...prev, ...patch }));
  };

  const submit = () => {
    const msg = validateSlipSize(size);
    if (msg) {
      setError(msg);
      return;
    }
    onConfirm(size);
  };

  return (
    <div className="prf-overlay" role="dialog" aria-modal="true">
      <div className="prf-modal">
        <h3 className="prf-modal-title">
          <Icon name="print" size={20} /> พิมพ์ใบนัดผู้ป่วย
        </h3>
        <div className="prf-info">
          <div><span>ผู้ป่วย</span><b>{item.patientName}</b></div>
          <div><span>โรงพยาบาลที่นัด</span><b>{item.destinationHospitalName}</b></div>
        </div>

        <div className="prf-size-options" role="radiogroup" aria-label="ขนาดกระดาษ">
          {OPTIONS.map((opt) => (
            <label key={opt.kind} className={`prf-size-option${size.kind === opt.kind ? " prf-size-option-active" : ""}`}>
              <input
                type="radio"
                name="prf-slip-size"
                checked={size.kind === opt.kind}
                onChange={() => update({ kind: opt.kind })}
              />
              <span>
                <b>{opt.label}</b>
                <small>{opt.hint}</small>
              </span>
            </label>
          ))}
        </div>

        {size.kind === "custom" && (
          <div className="prf-size-custom">
            <label className="prf-field">
              <span>ความกว้าง (มม.) *</span>
              <input
                type="number"
                min={SLIP_LIMITS.minWidth}
                max={SLIP_LIMITS.maxWidth}
                value={size.width}
                onChange={(e) => update({ width: e.target.value })}
              />
            </label>
            <label className="prf-field">
              <span>ความยาว (มม.)</span>
              <input
                type="number"
                min={SLIP_LIMITS.minHeight}
                max={SLIP_LIMITS.maxHeight}
                placeholder="เว้นว่าง = ตามเนื้อหา"
                value={size.height}
                onChange={(e) => update({ height: e.target.value })}
              />
            </label>
            <p className="prf-note">
              กว้างน้อยกว่า 120 มม. ระบบจะใช้รูปแบบกระดาษแคบ (ตัวอักษรเล็กลง เรียงข้อมูลแถวเดียว)
            </p>
          </div>
        )}

        <p className="prf-note">
          ในหน้าต่างพิมพ์ให้เลือกเครื่องพิมพ์ที่ตรงกับกระดาษ และตั้ง "ขนาด/Scale" เป็นค่าเริ่มต้น (100%) ระบบจะจำขนาดที่เลือกไว้ในเครื่องนี้
        </p>

        {error && <div className="prf-error" role="alert">{error}</div>}

        <div className="prf-actions">
          <button type="button" className="prf-btn prf-btn-ghost" onClick={onCancel}>ยกเลิก</button>
          <button type="button" className="prf-btn prf-btn-primary" onClick={submit}>พิมพ์ใบนัด</button>
        </div>
      </div>
    </div>
  );
}
