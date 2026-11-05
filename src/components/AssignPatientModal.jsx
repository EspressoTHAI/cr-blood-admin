import React, { useState } from "react";

export default function AssignPatientModal({
  isOpen,
  onClose,
  selectedUnit,
  apiBaseUrl,
  uId,
  showToast,
  onSuccess,
}) {
  const [hn, setHn] = useState("");
  const [patientName, setPatientName] = useState("");
  const [diagnosis, setDiagnosis] = useState("");
  const [submitting, setSubmitting] = useState(false);

  if (!isOpen || !selectedUnit) return null;

  const handleSubmit = (e) => {
    e.preventDefault();

    if (!hn.trim()) {
      showToast("⚠️ กรุณาระบุ HN (เลขประจำตัวผู้ป่วย)");
      return;
    }

    if (!patientName.trim()) {
      showToast("⚠️ กรุณาระบุชื่อ-นามสกุล ผู้ป่วย");
      return;
    }

    setSubmitting(true);

    const payload = {
      bloodUnitId: selectedUnit.id || selectedUnit.Id,
      hn: hn.trim(),
      patientName: patientName.trim(),
      diagnosis: diagnosis.trim() || null,
      userId: Number(uId || 1),
    };

    fetch(`${apiBaseUrl}/api/BloodBank/inventory/assign-patient`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok)
          throw new Error(data.message || "ไม่สามารถผูกข้อมูลผู้ป่วยได้");
        return data;
      })
      .then((data) => {
        showToast(data.message || "✅ บันทึกการผูกข้อมูลผู้ป่วยเรียบร้อย");
        setHn("");
        setPatientName("");
        setDiagnosis("");
        if (onSuccess) onSuccess();
        onClose();
      })
      .catch((err) => {
        showToast(`❌ ข้อผิดพลาด: ${err.message}`);
      })
      .finally(() => {
        setSubmitting(false);
      });
  };

  return (
    <div
      className="assign-patient-modal-responsive"
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: "rgba(15, 23, 42, 0.6)",
        backdropFilter: "blur(4px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 9999,
        padding: "16px",
      }}
    >
      <div
        className="assign-patient-modal-panel"
        style={{
          background: "#ffffff",
          padding: "24px",
          borderRadius: "14px",
          width: "100%",
          maxWidth: "460px",
          boxShadow: "0 20px 25px -5px rgba(0,0,0,0.15)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: "16px",
            borderBottom: "1px solid #e2e8f0",
            paddingBottom: "12px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <span style={{ fontSize: "18px" }}>👤</span>
            <h3
              style={{
                margin: 0,
                color: "#0f172a",
                fontSize: "16px",
                fontWeight: "bold",
              }}
            >
              ผูกข้อมูลผู้ป่วย (Stock Request)
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: "none",
              border: "none",
              fontSize: "18px",
              cursor: "pointer",
              color: "#64748b",
            }}
          >
            ✕
          </button>
        </div>

        {/* Details Card */}
        <div
          style={{
            background: "#f8fafc",
            padding: "12px 14px",
            borderRadius: "8px",
            border: "1px solid #e2e8f0",
            marginBottom: "16px",
            fontSize: "12px",
            color: "#334155",
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: "8px",
          }}
        >
          <div>
            <strong>เลขถุงเลือด:</strong>{" "}
            <span
              style={{
                fontFamily: "monospace",
                color: "#2563eb",
                fontWeight: "bold",
              }}
            >
              {selectedUnit.bagNumber || selectedUnit.BagNumber}
            </span>
          </div>
          <div>
            <strong>ผลิตภัณฑ์:</strong>{" "}
            {selectedUnit.productCode || selectedUnit.ProductCode || "PRC"}
          </div>
          <div>
            <strong>หมู่เลือด:</strong>{" "}
            {selectedUnit.bloodType || selectedUnit.BloodType}
          </div>
          <div>
            <strong>ใบเบิกอ้างอิง:</strong> #
            {selectedUnit.bloodRequestId || selectedUnit.BloodRequestId}
          </div>
        </div>

        <form
          onSubmit={handleSubmit}
          style={{ display: "flex", flexDirection: "column", gap: "14px" }}
        >
          <div>
            <label
              style={{
                fontSize: "12px",
                fontWeight: "bold",
                color: "#334155",
                display: "block",
                marginBottom: "4px",
              }}
            >
              HN (เลขประจำตัวผู้ป่วย){" "}
              <span style={{ color: "#dc2626" }}>*</span>
            </label>
            <input
              type="text"
              required
              placeholder="กรอก HN ผู้ป่วย..."
              value={hn}
              onChange={(e) => setHn(e.target.value)}
              style={{
                width: "100%",
                padding: "8px 12px",
                borderRadius: "6px",
                border: "1px solid #cbd5e1",
                fontSize: "13px",
                boxSizing: "border-box",
              }}
            />
          </div>

          <div>
            <label
              style={{
                fontSize: "12px",
                fontWeight: "bold",
                color: "#334155",
                display: "block",
                marginBottom: "4px",
              }}
            >
              ชื่อ-นามสกุล ผู้ป่วย <span style={{ color: "#dc2626" }}>*</span>
            </label>
            <input
              type="text"
              required
              placeholder="กรอก ชื่อ-นามสกุล..."
              value={patientName}
              onChange={(e) => setPatientName(e.target.value)}
              style={{
                width: "100%",
                padding: "8px 12px",
                borderRadius: "6px",
                border: "1px solid #cbd5e1",
                fontSize: "13px",
                boxSizing: "border-box",
              }}
            />
          </div>

          <div>
            <label
              style={{
                fontSize: "12px",
                fontWeight: "bold",
                color: "#334155",
                display: "block",
                marginBottom: "4px",
              }}
            >
              คำวินิจฉัย (Diagnosis){" "}
              <span style={{ color: "#94a3b8", fontWeight: "normal" }}>
                (ระบุหรือไม่ก็ได้)
              </span>
            </label>
            <textarea
              rows="2"
              placeholder="ระบุคำวินิจฉัยโรค..."
              value={diagnosis}
              onChange={(e) => setDiagnosis(e.target.value)}
              style={{
                width: "100%",
                padding: "8px 12px",
                borderRadius: "6px",
                border: "1px solid #cbd5e1",
                fontSize: "13px",
                boxSizing: "border-box",
              }}
            />
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              gap: "10px",
              marginTop: "10px",
            }}
          >
            <button
              type="button"
              onClick={onClose}
              style={{
                padding: "8px 16px",
                background: "#f1f5f9",
                border: "none",
                borderRadius: "6px",
                color: "#475569",
                cursor: "pointer",
                fontWeight: "bold",
                fontSize: "12px",
              }}
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={submitting}
              style={{
                padding: "8px 18px",
                background: "#2563eb",
                color: "#ffffff",
                border: "none",
                borderRadius: "6px",
                cursor: submitting ? "not-allowed" : "pointer",
                fontWeight: "bold",
                fontSize: "12px",
              }}
            >
              {submitting ? "กำลังบันทึก..." : "💾 บันทึกผูกผู้ป่วย"}
            </button>
          </div>
        </form>
      </div>
      <style>{`
        .assign-patient-modal-responsive,
        .assign-patient-modal-responsive * {
          box-sizing: border-box;
        }
        .assign-patient-modal-responsive {
          overflow-y: auto;
          overscroll-behavior: contain;
        }
        .assign-patient-modal-panel {
          width: min(100%, 460px) !important;
          max-height: calc(100dvh - 32px);
          overflow-y: auto;
          overflow-x: hidden;
          min-width: 0;
        }
        .assign-patient-modal-panel input,
        .assign-patient-modal-panel textarea,
        .assign-patient-modal-panel button {
          max-width: 100%;
        }
        @media (max-width: 600px) {
          .assign-patient-modal-responsive {
            align-items: flex-start !important;
            padding: 10px !important;
          }
          .assign-patient-modal-panel {
            width: 100% !important;
            max-width: 460px !important;
            max-height: calc(100dvh - 20px);
            padding: 16px !important;
            border-radius: 12px !important;
            margin: auto 0;
          }
          .assign-patient-modal-panel h3 {
            font-size: 14px !important;
            line-height: 1.4;
          }
          .assign-patient-modal-panel input,
          .assign-patient-modal-panel textarea {
            width: 100% !important;
            min-width: 0;
            font-size: 16px !important;
          }
          .assign-patient-modal-panel button {
            min-height: 40px;
            white-space: normal;
          }
          .assign-patient-modal-panel form > div[style*="grid-template-columns"] {
            grid-template-columns: minmax(0, 1fr) !important;
          }
          .assign-patient-modal-panel form > div[style*="justify-content: flex-end"] {
            flex-wrap: wrap;
          }
        }
        @media (max-width: 360px) {
          .assign-patient-modal-panel {
            padding: 12px !important;
          }
          .assign-patient-modal-panel form > div[style*="justify-content: flex-end"] button {
            flex: 1 1 100%;
          }
        }
      `}</style>
    </div>
  );
}
