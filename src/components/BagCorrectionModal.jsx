import { useEffect, useState } from "react";
import { apiFetch } from "../api/apiClient";
import "./BagCorrectionModal.css";

// หน้าต่างแก้ไขถุงเลือดหลังอนุมัติจ่าย (HUB_ADMIN)
// - เปลี่ยนถุง / เอาถุงออก: เฉพาะถุงที่ยังไม่ส่งขนส่ง (Approved)
// - ยกเลิกการส่งขนส่ง: ถุงที่กำลังขนส่งและปลายทางยังไม่กดรับ
// ทุกการแก้ไขต้องกรอกเหตุผล หลังบ้านบันทึก log ทุกครั้ง

const STATUS_META = {
  approved: { label: "รอส่งขนส่ง", tone: "approved" },
  intransit: { label: "กำลังขนส่ง", tone: "transit" },
  available: { label: "รับเข้าปลายทางแล้ว", tone: "done" },
  transfused: { label: "ใช้แล้ว", tone: "done" },
};

const formatDate = (value) => {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return "—";
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" });
};

export default function BagCorrectionModal({ apiBaseUrl, requestId, onClose, onChanged, showToast }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reason, setReason] = useState("");
  const [replacingBag, setReplacingBag] = useState("");
  const [newBagNumber, setNewBagNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");

  const toast = (message) => {
    if (typeof showToast === "function") showToast(message);
  };

  // โหลดรายการถุง: setState เฉพาะใน callback ของ promise (เพิ่ม reloadKey เพื่อโหลดใหม่หลังแก้ไข)
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let cancelled = false;
    apiFetch(`${apiBaseUrl}/api/BloodBank/requests/${requestId}/bags`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body?.success) throw new Error(body?.message || `โหลดรายการถุงไม่สำเร็จ (HTTP ${res.status})`);
        if (!cancelled) {
          setData(body);
          setLoadError("");
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setData(null);
          setLoadError(err?.message || "โหลดรายการถุงไม่สำเร็จ");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiBaseUrl, requestId, reloadKey]);

  const bags = data?.bags || [];
  const request = data?.request;
  const approvedQuantity = Number(request?.approvedQuantity ?? 0);
  const inTransitBags = bags.filter((bag) => String(bag.status || "").toLowerCase() === "intransit");
  const trimmedReason = reason.trim();

  const runAction = async (url, payload, confirmText) => {
    setActionError("");
    if (!trimmedReason) {
      setActionError("กรุณากรอกเหตุผลการแก้ไขก่อน");
      return;
    }
    if (!window.confirm(confirmText)) return;
    setBusy(true);
    try {
      const res = await apiFetch(url, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, Reason: trimmedReason }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body?.success === false) throw new Error(body?.message || "บันทึกการแก้ไขไม่สำเร็จ");
      toast(body?.message || "✅ บันทึกการแก้ไขแล้ว");
      setReason("");
      setReplacingBag("");
      setNewBagNumber("");
      setReloadKey((key) => key + 1);
      if (typeof onChanged === "function") onChanged();
    } catch (err) {
      setActionError(err?.message || "บันทึกการแก้ไขไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  };

  const submitReplace = (oldBag) => {
    const nextBag = newBagNumber.trim().toUpperCase();
    if (!nextBag) {
      setActionError("กรุณาสแกนหรือกรอกหมายเลขถุงใหม่");
      return;
    }
    runAction(
      `${apiBaseUrl}/api/BloodBank/requests/${requestId}/bags/replace`,
      { OldBagNumber: oldBag, NewBagNumber: nextBag },
      `ยืนยันเปลี่ยนถุง ${oldBag} เป็น ${nextBag}?\n\nถุง ${oldBag} จะคืนเข้าคลัง HUB และระบบจะตัดยอดถุง ${nextBag} แทน`,
    );
  };

  const submitRemove = (bag) =>
    runAction(
      `${apiBaseUrl}/api/BloodBank/requests/${requestId}/bags/remove`,
      { BagNumber: bag },
      `ยืนยันเอาถุง ${bag} ออกจากใบคำขอ #${requestId}?\n\nถุงจะคืนเข้าคลัง HUB และใบคำขอจะมียอดค้างจ่ายเพิ่ม 1 ถุง`,
    );

  const submitUndoShipping = () =>
    runAction(
      `${apiBaseUrl}/api/BloodBank/requests/${requestId}/shipping/undo`,
      {},
      `ยืนยันยกเลิกการส่งขนส่ง ${inTransitBags.length} ถุง ของใบคำขอ #${requestId}?\n\nถุงจะกลับเป็นสถานะรอส่ง (ใช้เมื่อกดส่งผิดและปลายทางยังไม่กดรับ)`,
    );

  return (
    <div className="bcm-overlay" role="dialog" aria-modal="true" aria-labelledby="bcm-title">
      <div className="bcm-root">
        <div className="bcm-header">
          <div>
            <h3 id="bcm-title">แก้ไขถุงเลือด ใบคำขอ #{requestId}</h3>
            {request && (
              <p>
                {request.productCode || "—"} / หมู่ {request.bloodType || "—"} · ขอ {request.amount} ·
                อนุมัติ {approvedQuantity} · ค้างจ่าย {Number(request.outstandingQuantity ?? 0)} · สถานะ {request.status}
              </p>
            )}
          </div>
          <button type="button" className="bcm-close" onClick={onClose} disabled={busy} aria-label="ปิด">✕</button>
        </div>

        <div className="bcm-note">
          แก้ได้เฉพาะถุงที่ยังไม่ส่งขนส่ง ถ้ากดส่งขนส่งไปแล้วให้ "ยกเลิกการส่งขนส่ง" ก่อน (ได้เฉพาะเมื่อปลายทางยังไม่กดรับ)
          · ทุกการแก้ไขถูกบันทึกพร้อมชื่อผู้แก้และเหตุผล
        </div>

        <label className="bcm-reason">
          <span>เหตุผลการแก้ไข <b>*</b></span>
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={500}
            rows={2}
            placeholder="เช่น ยิงบาร์โค้ดถุงผิด / หยิบถุงผิดหมู่"
            disabled={busy}
          />
        </label>

        {actionError && <div className="bcm-error" role="alert">{actionError}</div>}

        {loading ? (
          <div className="bcm-empty">กำลังโหลดรายการถุง…</div>
        ) : loadError ? (
          <div className="bcm-error" role="alert">{loadError}</div>
        ) : bags.length === 0 ? (
          <div className="bcm-empty">ใบคำขอนี้ยังไม่มีถุงที่ผูกไว้</div>
        ) : (
          <div className="bcm-table-scroll">
            <table className="bcm-table">
              <thead>
                <tr>
                  <th>เลขถุง</th>
                  <th>ผลิตภัณฑ์ / หมู่</th>
                  <th>แหล่ง</th>
                  <th>วันหมดอายุ</th>
                  <th>สถานะ</th>
                  <th>การแก้ไข</th>
                </tr>
              </thead>
              <tbody>
                {bags.map((bag) => {
                  const statusKey = String(bag.status || "").toLowerCase();
                  const meta = STATUS_META[statusKey] || { label: bag.status || "—", tone: "other" };
                  const editable = statusKey === "approved";
                  const isReplacing = replacingBag === bag.bagNumber;
                  return (
                    <tr key={bag.id}>
                      <td className="bcm-mono">{bag.bagNumber}</td>
                      <td>{bag.productCode || "—"} / {bag.bloodType || "—"}</td>
                      <td>{bag.source || "—"}</td>
                      <td>{formatDate(bag.expiryDate)}</td>
                      <td><span className={`bcm-tag bcm-tag-${meta.tone}`}>{meta.label}</span></td>
                      <td>
                        {!editable ? (
                          <span className="bcm-muted">—</span>
                        ) : isReplacing ? (
                          <div className="bcm-replace">
                            <input
                              autoFocus
                              value={newBagNumber}
                              onChange={(event) => setNewBagNumber(event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  event.preventDefault();
                                  submitReplace(bag.bagNumber);
                                }
                              }}
                              placeholder="สแกนเลขถุงใหม่"
                              disabled={busy}
                            />
                            <button type="button" className="bcm-primary" onClick={() => submitReplace(bag.bagNumber)} disabled={busy}>
                              ยืนยัน
                            </button>
                            <button
                              type="button"
                              className="bcm-secondary"
                              onClick={() => { setReplacingBag(""); setNewBagNumber(""); }}
                              disabled={busy}
                            >
                              ยกเลิก
                            </button>
                          </div>
                        ) : (
                          <div className="bcm-actions">
                            <button
                              type="button"
                              className="bcm-primary"
                              onClick={() => { setReplacingBag(bag.bagNumber); setNewBagNumber(""); setActionError(""); }}
                              disabled={busy}
                            >
                              เปลี่ยนถุง
                            </button>
                            <button
                              type="button"
                              className="bcm-danger"
                              onClick={() => submitRemove(bag.bagNumber)}
                              disabled={busy || approvedQuantity <= 1}
                              title={approvedQuantity <= 1 ? "เหลือถุงเดียว ใช้การเปลี่ยนถุงหรือยกเลิกใบคำขอแทน" : "เอาถุงออก (เพิ่มยอดค้างจ่าย)"}
                            >
                              เอาออก
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="bcm-footer">
          {inTransitBags.length > 0 && (
            <button type="button" className="bcm-warning" onClick={submitUndoShipping} disabled={busy}>
              ↩️ ยกเลิกการส่งขนส่ง ({inTransitBags.length} ถุง)
            </button>
          )}
          <button type="button" className="bcm-secondary" onClick={onClose} disabled={busy}>ปิด</button>
        </div>
      </div>
    </div>
  );
}
