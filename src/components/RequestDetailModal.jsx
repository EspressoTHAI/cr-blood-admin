import Icon from "./Icon";

// หน้าต่างรายละเอียดใบคำขอ (อ่านอย่างเดียว) สำหรับแท็บด้านล่างของ Dashboard
// ใช้ข้อมูลที่ Dashboard โหลดไว้แล้ว: request (requests/pending) + tracking (requests/tracking)
// ไม่เรียก API เพิ่ม

const pick = (obj, key) => {
  if (!obj) return undefined;
  const pascal = key.charAt(0).toUpperCase() + key.slice(1);
  return obj[key] ?? obj[pascal];
};

const formatDateTime = (value) => {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("th-TH");
};

const formatDate = (value) => {
  if (!value) return "-";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleDateString("th-TH");
};

const textOrDash = (value) =>
  value === null || value === undefined || String(value).trim() === ""
    ? "-"
    : value;

const UNIT_STATUS_LABELS = {
  approved: { label: "อนุมัติแล้ว (ยังไม่ส่ง)", color: "#b45309", bg: "#fef3c7" },
  intransit: { label: "กำลังขนส่ง", color: "#0369a1", bg: "#e0f2fe" },
  available: { label: "รับเข้าคลังแล้ว", color: "#15803d", bg: "#dcfce7" },
  transfused: { label: "ใช้แล้ว", color: "#475569", bg: "#f1f5f9" },
};

const REQUEST_STATUS_LABELS = {
  submitted: "คำขอใหม่",
  pending: "คำขอใหม่",
  acknowledged: "รับทราบแล้ว",
  approved: "อนุมัติแล้ว",
  outstanding: "ค้างจ่าย",
  shipping: "กำลังขนส่ง",
  received: "รับแล้ว",
  completed: "สำเร็จ",
  rejected: "ปฏิเสธ",
  cancelled: "ยกเลิก",
  expired: "หมดอายุ",
};

function DetailRow({ label, value }) {
  return (
    <div className="request-detail-modal__row">
      <span className="request-detail-modal__label">{label}</span>
      <span className="request-detail-modal__value">{value}</span>
    </div>
  );
}

export default function RequestDetailModal({
  isOpen,
  onClose,
  request,
  tracking,
  hospitalName,
  onOpenTimeline,
  onPrint,
}) {
  if (!isOpen) return null;

  const source = request || tracking || {};
  const requestId = pick(source, "id") ?? pick(tracking, "requestId");
  const status = String(pick(source, "status") ?? "").toLowerCase();
  const requestType = String(pick(source, "requestType") ?? "Patient");
  const isStockRequest = requestType.toLowerCase() === "stock";

  const amount = Number(pick(source, "amount") ?? 0);
  const approvedQty = Number(pick(source, "approvedQuantity") ?? 0);
  const outstandingQty = Number(
    pick(source, "outstandingQuantity") ?? Math.max(0, amount - approvedQty),
  );

  const units = pick(tracking, "dispensedUnits");
  const unitList = Array.isArray(units) ? units : [];
  const fallbackBags = pick(request, "bagNumbers") ?? pick(tracking, "bagNumbers");
  const bagList =
    unitList.length > 0
      ? unitList
      : (Array.isArray(fallbackBags) ? fallbackBags : []).map((bag) => ({
          bagNumber: bag,
        }));

  const receivedCount =
    unitList.length > 0
      ? unitList.filter(
          (unit) => String(pick(unit, "status") ?? "").toLowerCase() === "available",
        ).length
      : Number(pick(request, "receivedQuantity") ?? 0);

  const shippingDate = pick(tracking, "shippingDate");
  const rawReceivedDate = pick(tracking, "receivedDate");
  // ประวัติ "Receive" อาจเป็นการรับเข้าคลัง รพ.ศูนย์ก่อนจ่ายออก — แสดงเฉพาะที่เกิดหลังส่งขนส่ง
  const receivedDate =
    rawReceivedDate &&
    shippingDate &&
    new Date(rawReceivedDate).getTime() >= new Date(shippingDate).getTime()
      ? rawReceivedDate
      : null;

  const donors = pick(request, "donors") ?? pick(tracking, "donors") ?? [];
  const donorList = Array.isArray(donors) ? donors : [];

  const hb = pick(source, "hbLevel");
  const hct = pick(source, "hctLevel");
  const cancelReason =
    pick(source, "rejectionReason") ?? pick(source, "cancelReason");

  return (
    <div className="request-detail-modal" onClick={onClose}>
      <div
        className="request-detail-modal__panel"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="request-detail-modal__header">
          <div className="request-detail-modal__title">
            <Icon name="document" size={18} />
            <span>รายละเอียดใบคำขอ #{textOrDash(requestId)}</span>
          </div>
          <button
            type="button"
            className="request-detail-modal__close"
            onClick={onClose}
            aria-label="ปิด"
          >
            ✕
          </button>
        </div>

        <div className="request-detail-modal__body">
          {!request && !tracking ? (
            <div className="request-detail-modal__empty">
              ไม่พบข้อมูลใบคำขอนี้ในรายการที่โหลดไว้ กรุณารีเฟรชหน้า
            </div>
          ) : (
            <>
              <section className="request-detail-modal__section">
                <h4>ข้อมูลใบคำขอ</h4>
                <DetailRow label="เลขที่ใบคำขอ" value={`#${textOrDash(requestId)}`} />
                <DetailRow label="โรงพยาบาลผู้ขอ" value={textOrDash(hospitalName)} />
                <DetailRow
                  label="ประเภท"
                  value={isStockRequest ? "สำรองคลัง" : "ผู้ป่วย"}
                />
                <DetailRow
                  label="ความเร่งด่วน"
                  value={
                    pick(source, "urgency") === "Emergency" ? "ด่วน (Emergency)" : "ปกติ"
                  }
                />
                <DetailRow
                  label="สถานะ"
                  value={REQUEST_STATUS_LABELS[status] || textOrDash(pick(source, "status"))}
                />
                <DetailRow label="วันที่ขอ" value={formatDateTime(pick(source, "createdAt"))} />
                <DetailRow
                  label="กำหนดรับเลือด"
                  value={formatDateTime(pick(source, "pickupDeadline"))}
                />
                <DetailRow label="วันที่ส่งขนส่ง" value={formatDateTime(shippingDate)} />
                <DetailRow label="วันที่รับเข้าคลังปลายทาง" value={formatDateTime(receivedDate)} />
              </section>

              {!isStockRequest && (
                <section className="request-detail-modal__section">
                  <h4>ข้อมูลผู้ป่วย</h4>
                  <DetailRow label="ชื่อผู้ป่วย" value={textOrDash(pick(source, "patientName"))} />
                  <DetailRow label="คำวินิจฉัย" value={textOrDash(pick(source, "diagnosis"))} />
                  <DetailRow
                    label="Hb / Hct"
                    value={`${textOrDash(hb)} / ${textOrDash(hct)}`}
                  />
                  <DetailRow
                    label="เหตุผลการขอ"
                    value={textOrDash(pick(source, "requestReason"))}
                  />
                  <DetailRow
                    label="ประวัติแพ้"
                    value={textOrDash(pick(source, "allergyHistory"))}
                  />
                </section>
              )}

              <section className="request-detail-modal__section">
                <h4>โลหิตที่ขอ</h4>
                <DetailRow label="หมู่เลือด" value={textOrDash(pick(source, "bloodType"))} />
                <DetailRow label="ผลิตภัณฑ์" value={textOrDash(pick(source, "productCode"))} />
                <DetailRow label="จำนวนที่ขอ" value={`${amount} ถุง`} />
                <DetailRow label="อนุมัติจ่ายแล้ว" value={`${approvedQty} ถุง`} />
                <DetailRow label="ค้างจ่าย" value={`${outstandingQty} ถุง`} />
                <DetailRow label="รับเข้าคลังแล้ว" value={`${receivedCount} ถุง`} />
                {outstandingQty > 0 && (
                  <DetailRow
                    label="หมายเหตุค้างจ่าย"
                    value={textOrDash(pick(source, "outstandingRemark"))}
                  />
                )}
                {cancelReason && (
                  <DetailRow label="สาเหตุยกเลิก / ปฏิเสธ" value={cancelReason} />
                )}
              </section>

              <section className="request-detail-modal__section">
                <h4>ถุงเลือดที่จัดจ่าย ({bagList.length} ถุง)</h4>
                {bagList.length === 0 ? (
                  <div className="request-detail-modal__empty">ยังไม่มีถุงเลือดที่จัดจ่าย</div>
                ) : (
                  <table className="request-detail-modal__table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>เลขถุง</th>
                        <th>หมู่</th>
                        <th>ผลิตภัณฑ์</th>
                        <th>วันหมดอายุ</th>
                        <th>สถานะถุง</th>
                      </tr>
                    </thead>
                    <tbody>
                      {bagList.map((unit, index) => {
                        const unitStatus = String(pick(unit, "status") ?? "").toLowerCase();
                        const statusInfo = UNIT_STATUS_LABELS[unitStatus];
                        return (
                          <tr key={`${pick(unit, "bagNumber")}-${index}`}>
                            <td>{index + 1}</td>
                            <td className="request-detail-modal__mono">
                              {textOrDash(pick(unit, "bagNumber"))}
                            </td>
                            <td>{textOrDash(pick(unit, "bloodGroup"))}</td>
                            <td>{textOrDash(pick(unit, "productCode"))}</td>
                            <td>{formatDate(pick(unit, "expiryDate"))}</td>
                            <td>
                              {statusInfo ? (
                                <span
                                  className="request-detail-modal__badge"
                                  style={{ color: statusInfo.color, background: statusInfo.bg }}
                                >
                                  {statusInfo.label}
                                </span>
                              ) : (
                                textOrDash(pick(unit, "status"))
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </section>

              {donorList.length > 0 && (
                <section className="request-detail-modal__section">
                  <h4>ญาติบริจาค ({donorList.length} คน)</h4>
                  <table className="request-detail-modal__table">
                    <thead>
                      <tr>
                        <th>ชื่อ</th>
                        <th>ความสัมพันธ์</th>
                        <th>โทรศัพท์</th>
                        <th>วันที่บริจาค</th>
                        <th>เลขถุงบริจาค</th>
                      </tr>
                    </thead>
                    <tbody>
                      {donorList.map((donor, index) => (
                        <tr key={pick(donor, "id") ?? index}>
                          <td>{textOrDash(pick(donor, "relativeName"))}</td>
                          <td>{textOrDash(pick(donor, "relationship"))}</td>
                          <td>{textOrDash(pick(donor, "telephone"))}</td>
                          <td>{formatDate(pick(donor, "donationDate"))}</td>
                          <td className="request-detail-modal__mono">
                            {textOrDash(pick(donor, "donationBagNumber"))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              )}

              <div className="request-detail-modal__limits">
                <strong>ข้อจำกัดของข้อมูล:</strong> ข้อมูลมาจากรายการที่หน้า Dashboard โหลดไว้ล่าสุด
                หากเพิ่งมีการเปลี่ยนแปลงให้รีเฟรชหน้า สถานะรายถุงและวันที่ส่ง/รับมาจากประวัติถุงเลือด
                ถ้าถุงไม่มีประวัติจะแสดงเป็น "-"
              </div>
            </>
          )}
        </div>

        <div className="request-detail-modal__footer">
          {onPrint && (
            <button
              type="button"
              className="request-detail-modal__btn request-detail-modal__btn--print"
              onClick={onPrint}
            >
              <Icon name="print" size={15} /> พิมพ์ใบเบิก
            </button>
          )}
          {onOpenTimeline && (
            <button
              type="button"
              className="request-detail-modal__btn"
              onClick={onOpenTimeline}
            >
              <Icon name="clipboard" size={15} /> Timeline
            </button>
          )}
          <button
            type="button"
            className="request-detail-modal__btn request-detail-modal__btn--close"
            onClick={onClose}
          >
            ปิด
          </button>
        </div>
      </div>

      <style>{`
        .request-detail-modal {
          position: fixed; inset: 0; z-index: 9998;
          background: rgba(15, 23, 42, 0.6);
          display: flex; align-items: center; justify-content: center;
          padding: 16px;
        }
        .request-detail-modal__panel {
          background: #fff; border-radius: 14px; width: 100%; max-width: 760px;
          max-height: 88vh; display: flex; flex-direction: column; overflow: hidden;
          box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.15);
        }
        .request-detail-modal__header {
          background: linear-gradient(135deg, #0369a1, #075985); color: #fff;
          padding: 14px 18px; display: flex; align-items: center; justify-content: space-between;
        }
        .request-detail-modal__title { display: flex; align-items: center; gap: 8px; font-weight: bold; font-size: 16px; }
        .request-detail-modal__close {
          background: rgba(255,255,255,0.2); color: #fff; border: none; border-radius: 6px;
          width: 30px; height: 30px; cursor: pointer; font-size: 14px;
        }
        .request-detail-modal__body { padding: 16px 18px; overflow-y: auto; }
        .request-detail-modal__section { margin-bottom: 16px; }
        .request-detail-modal__section h4 {
          margin: 0 0 8px; font-size: 14px; color: #0f172a;
          border-bottom: 1px solid #e2e8f0; padding-bottom: 6px;
        }
        .request-detail-modal__row {
          display: grid; grid-template-columns: 170px 1fr; gap: 8px;
          font-size: 13px; padding: 4px 0;
        }
        .request-detail-modal__label { color: #64748b; }
        .request-detail-modal__value { color: #0f172a; font-weight: 600; word-break: break-word; }
        .request-detail-modal__table { width: 100%; border-collapse: collapse; font-size: 12px; }
        .request-detail-modal__table th,
        .request-detail-modal__table td { border: 1px solid #e2e8f0; padding: 6px 8px; text-align: left; }
        .request-detail-modal__table th { background: #f8fafc; color: #475569; }
        .request-detail-modal__mono { font-family: monospace; color: #2563eb; font-weight: bold; }
        .request-detail-modal__badge { padding: 2px 8px; border-radius: 10px; font-size: 11px; font-weight: bold; white-space: nowrap; }
        .request-detail-modal__empty { color: #64748b; font-size: 13px; padding: 8px 0; }
        .request-detail-modal__limits {
          background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 8px;
          padding: 10px 12px; font-size: 12px; color: #475569; line-height: 1.6;
        }
        .request-detail-modal__footer {
          display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap;
          padding: 12px 18px; border-top: 1px solid #e2e8f0; background: #f8fafc;
        }
        .request-detail-modal__btn {
          height: 34px; padding: 0 12px; border-radius: 6px; border: 1px solid #cbd5e1;
          background: #fff; color: #475569; font-size: 12px; font-weight: bold; cursor: pointer;
          display: inline-flex; align-items: center; gap: 4px;
        }
        .request-detail-modal__btn--print { background: #fef3c7; color: #92400e; border-color: #fcd34d; }
        .request-detail-modal__btn--close { background: #0f172a; color: #fff; border-color: #0f172a; }
        @media (max-width: 640px) {
          .request-detail-modal__row { grid-template-columns: 1fr; gap: 2px; }
        }
      `}</style>
    </div>
  );
}
