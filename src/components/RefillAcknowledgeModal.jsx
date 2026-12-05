import { useState } from "react";
import Icon from "./Icon";
import { apiFetch } from "../api/apiClient";
import { formatPhone, formatThaiDate, normalizeIsoDate } from "./refillStage";
import "./PatientRefill.css";

// หน้าต่างรับทราบรายการเติมเลือด + แจ้งวันที่ รพ.ปลายทางจะมารับเลือดที่ HUB
// - วันที่อยู่ในช่วงที่ HUB กำหนด: บันทึกตามปกติ
// - นอกช่วง: บันทึกได้ แล้วแสดงเบอร์โทรผู้ป่วยให้เจ้าหน้าที่โทรเลื่อนนัด (HUB ได้รับแจ้งเตือน)
// - detailsAvailable = false (ยังไม่ติดตั้งตาราง): รับทราบแบบเดิม ไม่ถามวันที่

export default function RefillAcknowledgeModal({ item, apiBaseUrl, detailsAvailable, onClose, onSaved }) {
  const isChange = item.status === "Acknowledged";
  const [plannedDate, setPlannedDate] = useState(normalizeIsoDate(item.plannedPickupDate));
  const pickupStart = normalizeIsoDate(item.pickupStartDate);
  const pickupEnd = normalizeIsoDate(item.pickupEndDate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [outOfRangeResult, setOutOfRangeResult] = useState(null);

  const inRange =
    plannedDate && plannedDate >= pickupStart && plannedDate <= pickupEnd;

  const submit = async () => {
    setError("");
    if (detailsAvailable && !plannedDate) {
      setError("กรุณาเลือกวันที่จะมารับเลือดที่โรงพยาบาลศูนย์");
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch(`${apiBaseUrl}/api/BloodBank/patient-refill/acknowledge/${item.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(detailsAvailable ? { plannedPickupDate: plannedDate } : {}),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.success) throw new Error(body?.message || `บันทึกไม่สำเร็จ (HTTP ${res.status})`);
      if (body.outOfRange) {
        setOutOfRangeResult(body);
        onSaved?.(body, { keepOpen: true });
      } else {
        onSaved?.(body, { keepOpen: false });
        onClose();
      }
    } catch (err) {
      setError(err?.message || "บันทึกไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="prf-overlay" role="dialog" aria-modal="true">
      <div className="prf-modal">
        {outOfRangeResult ? (
          <div className="prf-alert-step">
            <div className="prf-alert-head">
              <Icon name="warning" size={26} />
              <div>
                <h3>วันที่รับเลือดอยู่นอกช่วงที่โรงพยาบาลศูนย์กำหนด</h3>
                <p>
                  แจ้งรับวันที่ <b>{formatThaiDate(outOfRangeResult.plannedPickupDate)}</b> แต่ช่วงที่รับได้คือ{" "}
                  <b>{formatThaiDate(outOfRangeResult.pickupStartDate)} – {formatThaiDate(outOfRangeResult.pickupEndDate)}</b>
                </p>
              </div>
            </div>
            <div className="prf-phone-box">
              <span>กรุณาโทรแจ้งเลื่อนนัดผู้ป่วย</span>
              {outOfRangeResult.patientPhone ? (
                <a href={`tel:${outOfRangeResult.patientPhone}`} className="prf-phone">
                  📞 {formatPhone(outOfRangeResult.patientPhone)}
                </a>
              ) : (
                <strong className="prf-phone prf-phone-missing">ไม่มีเบอร์โทรในรายการนี้ กรุณาติดต่อโรงพยาบาลศูนย์</strong>
              )}
              <small>วันนัดเดิมของผู้ป่วย: {formatThaiDate(item.appointmentDate)}</small>
            </div>
            <p className="prf-note">
              ระบบบันทึกวันที่รับแล้ว และแจ้งโรงพยาบาลศูนย์ให้ทราบแล้ว รายการนี้จะติดป้าย "ต้องเลื่อนนัด" จนกว่าจะเปลี่ยนวันที่รับให้อยู่ในช่วง
            </p>
            <div className="prf-actions">
              <button type="button" className="prf-btn prf-btn-danger" onClick={onClose}>
                รับทราบ จะโทรแจ้งเลื่อนนัดผู้ป่วย
              </button>
            </div>
          </div>
        ) : (
          <>
            <h3 className="prf-modal-title">
              <Icon name="inbox" size={20} /> {isChange ? "เปลี่ยนวันที่จะมารับเลือด" : "รับทราบรายการเติมเลือด"}
            </h3>
            <div className="prf-info">
              <div><span>ผู้ป่วย</span><b>{item.patientName}</b></div>
              <div><span>ส่วนประกอบเลือด</span><b>{item.productCode} หมู่ {item.bloodType} ({item.amount} ถุง)</b></div>
              <div><span>วันนัดผู้ป่วย</span><b>{formatThaiDate(item.appointmentDate)}</b></div>
              <div><span>ช่วงที่รับเลือดได้</span><b>{formatThaiDate(item.pickupStartDate)} – {formatThaiDate(item.pickupEndDate)}</b></div>
            </div>

            {detailsAvailable ? (
              <label className="prf-field">
                <span>วันที่ รพ.จะมารับเลือดที่โรงพยาบาลศูนย์ *</span>
                <input
                  type="date"
                  value={plannedDate}
                  onChange={(e) => setPlannedDate(e.target.value)}
                  disabled={busy}
                />
                {plannedDate && (
                  <small className={inRange ? "prf-range-ok" : "prf-range-bad"}>
                    {inRange
                      ? "✓ อยู่ในช่วงที่กำหนด"
                      : "⚠ อยู่นอกช่วงที่กำหนด — บันทึกได้ แต่ต้องโทรเลื่อนนัดผู้ป่วย"}
                  </small>
                )}
              </label>
            ) : (
              <p className="prf-note">ยืนยันการรับทราบรายการส่งต่อผู้ป่วยนี้</p>
            )}

            {error && <div className="prf-error" role="alert">{error}</div>}

            <div className="prf-actions">
              <button type="button" className="prf-btn prf-btn-ghost" onClick={onClose} disabled={busy}>ยกเลิก</button>
              <button type="button" className="prf-btn prf-btn-primary" onClick={submit} disabled={busy}>
                {busy ? "กำลังบันทึก…" : isChange ? "บันทึกวันที่ใหม่" : "รับทราบและบันทึกวันที่"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

