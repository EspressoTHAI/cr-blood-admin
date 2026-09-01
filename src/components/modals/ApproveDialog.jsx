// src/components/modals/ApproveDialog.jsx
import { useState, useMemo } from "react";

function ApproveDialog({ isOpen, request, onClose, onApprove, currentStock }) {
  // รองรับชื่อ Key ที่อาจเป็นตัวพิมพ์เล็กหรือใหญ่จาก API
  const reqAmount = request
    ? Number(request.amount) || Number(request.quantity) || 1
    : 0;

  const [approveQty, setApproveQty] = useState(reqAmount);
  const [remark, setRemark] = useState("");
  const [scannedBags, setScannedBags] = useState([]);
  const [bagInput, setBagInput] = useState("");

  // คำนวณ Outstanding อัตโนมัติ
  const outstandingQty = useMemo(
    () => Math.max(0, reqAmount - approveQty),
    [reqAmount, approveQty],
  );

  if (!isOpen || !request) return null;

  const handleScan = (e) => {
    e.preventDefault();
    if (!bagInput.trim() || scannedBags.includes(bagInput.trim())) return;

    const newBags = [...scannedBags, bagInput.trim()];
    setScannedBags(newBags);
    setBagInput("");

    // เมื่อสแกนครบตามจำนวนที่ "อนุมัติ" (ไม่ใช่จำนวนที่ขอ)
    if (newBags.length === approveQty) {
      // 🎯 Auto Deadline +2 Days
      const autoDeadline = new Date();
      autoDeadline.setDate(autoDeadline.getDate() + 2);

      const payload = {
        ApprovedQuantity: approveQty,
        OutstandingQuantity: outstandingQty,
        OutstandingRemark: outstandingQty > 0 ? remark : "",
        BagNumbers: newBags,
        PickupDeadline: autoDeadline.toISOString(),
      };

      onApprove(request.id || request.Id, payload);
    }
  };

  const overlayStyle = {
    position: "fixed",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    background: "rgba(15, 23, 42, 0.6)",
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    zIndex: 9999,
  };

  return (
    <div style={overlayStyle}>
      <div
        style={{
          background: "#fff",
          padding: "24px",
          borderRadius: "14px",
          width: "500px",
          boxShadow: "0 20px 25px -5px rgba(0,0,0,0.15)",
        }}
      >
        <h3 style={{ margin: "0 0 16px 0", color: "#0f172a" }}>
          ⚡ สแกนจัดจ่ายโลหิต
        </h3>

        {/* Step 1: Stock Available */}
        <div
          style={{
            background: "#f8fafc",
            padding: "12px",
            borderRadius: "8px",
            marginBottom: "16px",
            border: "1px solid #e2e8f0",
          }}
        >
          <strong>สต็อกปัจจุบัน:</strong> หมู่{" "}
          <span style={{ color: "#dc2626" }}>
            {request.bloodType || request.BloodType}
          </span>{" "}
          ={" "}
          <span
            style={{ color: "#2563eb", fontSize: "16px", fontWeight: "bold" }}
          >
            {currentStock || 0}
          </span>{" "}
          ถุง
        </div>

        {/* Step 2: Approve & Outstanding */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "12px",
            marginBottom: "16px",
          }}
        >
          <div>
            <label
              style={{ fontSize: "12px", fontWeight: "bold", color: "#475569" }}
            >
              จำนวนที่ขอ (Requested)
            </label>
            <input
              type="number"
              disabled
              value={reqAmount}
              style={{
                width: "100%",
                padding: "8px",
                background: "#f1f5f9",
                borderRadius: "6px",
                border: "1px solid #cbd5e1",
                boxSizing: "border-box",
              }}
            />
          </div>
          <div>
            <label
              style={{ fontSize: "12px", fontWeight: "bold", color: "#166534" }}
            >
              จำนวนจ่ายจริง (Approve Qty)
            </label>
            <input
              type="number"
              min="1"
              max={reqAmount}
              value={approveQty}
              onChange={(e) => setApproveQty(Number(e.target.value))}
              style={{
                width: "100%",
                padding: "8px",
                borderRadius: "6px",
                border: "2px solid #10b981",
                boxSizing: "border-box",
                fontWeight: "bold",
              }}
            />
          </div>
        </div>

        {/* Step 3: Remark for Outstanding */}
        {outstandingQty > 0 && (
          <div
            style={{
              marginBottom: "16px",
              background: "#fff7ed",
              padding: "12px",
              borderRadius: "8px",
              border: "1px solid #fed7aa",
            }}
          >
            <div
              style={{
                color: "#c2410c",
                fontWeight: "bold",
                fontSize: "13px",
                marginBottom: "8px",
              }}
            >
              ⚠️ ค้างจ่าย (Outstanding): {outstandingQty} ถุง
            </div>
            <input
              type="text"
              placeholder="ระบุเหตุผล เช่น เลือดคลังกลางไม่พอ รอทดแทน"
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              style={{
                width: "100%",
                padding: "8px",
                borderRadius: "6px",
                border: "1px solid #fdba74",
                boxSizing: "border-box",
                fontSize: "13px",
              }}
            />
          </div>
        )}

        {/* Step 4: Scan Bags */}
        <div
          style={{
            background: "#fff1f2",
            padding: "12px",
            fontSize: "20px",
            fontWeight: "bold",
            color: "#ef4444",
            textAlign: "center",
            borderRadius: "8px",
            marginBottom: "12px",
            border: "1px solid #fecdd3",
          }}
        >
          สแกนแล้ว {scannedBags.length} / {approveQty} ถุง
        </div>
        <form onSubmit={handleScan}>
          <input
            type="text"
            placeholder="สแกนบาร์โค้ดแล้วกด Enter"
            value={bagInput}
            onChange={(e) => setBagInput(e.target.value)}
            style={{
              width: "100%",
              padding: "12px",
              borderRadius: "8px",
              border: "2px solid #ef4444",
              textAlign: "center",
              boxSizing: "border-box",
              fontWeight: "bold",
            }}
          />
        </form>

        <div
          style={{
            marginTop: "16px",
            display: "flex",
            justifyContent: "flex-end",
            gap: "10px",
          }}
        >
          <button
            onClick={onClose}
            style={{
              padding: "8px 16px",
              background: "#f1f5f9",
              border: "none",
              borderRadius: "6px",
              cursor: "pointer",
              fontWeight: "bold",
              color: "#475569",
            }}
          >
            ยกเลิก
          </button>
        </div>
      </div>
    </div>
  );
}

export default ApproveDialog;
