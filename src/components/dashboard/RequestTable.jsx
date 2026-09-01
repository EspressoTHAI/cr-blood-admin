// src/components/dashboard/RequestTable.jsx
import { STATUS } from "../../constants/RequestStatus";

function RequestTable({ requests, hospitals, userRole, onAction }) {
  const getAmountFromReq = (r) => Number(r.amount) || Number(r.quantity) || 1;

  const getStatusBadge = (status, approved, total) => {
    switch (status) {
      case STATUS.SUBMITTED:
        return (
          <span
            style={{
              background: "#eff6ff",
              color: "#1e40af",
              padding: "4px 8px",
              borderRadius: "6px",
              fontSize: "11px",
              fontWeight: "bold",
            }}
          >
            📩 Submitted
          </span>
        );
      case STATUS.ACKNOWLEDGED:
        return (
          <span
            style={{
              background: "#fefce8",
              color: "#854d0e",
              padding: "4px 8px",
              borderRadius: "6px",
              fontSize: "11px",
              fontWeight: "bold",
            }}
          >
            🤝 Acknowledged
          </span>
        );
      case STATUS.OUTSTANDING:
        return (
          <span
            style={{
              background: "#fff7ed",
              color: "#c2410c",
              padding: "4px 8px",
              borderRadius: "6px",
              fontSize: "11px",
              fontWeight: "bold",
            }}
          >
            ⚠️ Outstanding ({approved}/{total})
          </span>
        );
      case STATUS.APPROVED:
        return (
          <span
            style={{
              background: "#f0fdf4",
              color: "#15803d",
              padding: "4px 8px",
              borderRadius: "6px",
              fontSize: "11px",
              fontWeight: "bold",
            }}
          >
            ✅ Approved
          </span>
        );
      case STATUS.COMPLETED:
        return (
          <span
            style={{
              background: "#dcfce7",
              color: "#15803d",
              padding: "4px 8px",
              borderRadius: "6px",
              fontSize: "11px",
              fontWeight: "bold",
            }}
          >
            🎉 Completed
          </span>
        );
      case STATUS.CANCELLED:
        return (
          <span
            style={{
              background: "#fee2e2",
              color: "#b91c1c",
              padding: "4px 8px",
              borderRadius: "6px",
              fontSize: "11px",
              fontWeight: "bold",
            }}
          >
            ❌ Cancelled
          </span>
        );
      default:
        return null;
    }
  };

  return (
    <div
      style={{
        background: "#fff",
        borderRadius: "10px",
        border: "1px solid #e2e8f0",
        overflowX: "auto",
        boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
      }}
    >
      <table
        style={{
          width: "100%",
          borderCollapse: "collapse",
          textAlign: "left",
          fontSize: "13px",
        }}
      >
        <thead
          style={{ background: "#f8fafc", borderBottom: "2px solid #e2e8f0" }}
        >
          <tr>
            <th style={{ padding: "12px 10px", color: "#475569" }}>รหัสคำขอ</th>
            <th style={{ padding: "12px 10px", color: "#475569" }}>ต้นทาง</th>
            <th style={{ padding: "12px 10px", color: "#475569" }}>
              ข้อมูลผู้ป่วย
            </th>
            <th style={{ padding: "12px 10px", color: "#475569" }}>
              หมู่เลือด/ผลิตภัณฑ์
            </th>
            <th style={{ padding: "12px 10px", color: "#475569" }}>
              สถานะปัจจุบัน
            </th>
            <th style={{ padding: "12px 10px", color: "#475569" }}>
              การสั่งงาน (Actions)
            </th>
          </tr>
        </thead>
        <tbody>
          {requests.length === 0 ? (
            <tr>
              <td
                colSpan="6"
                style={{
                  textAlign: "center",
                  padding: "30px",
                  color: "#94a3b8",
                }}
              >
                ไม่มีรายการข้อมูล
              </td>
            </tr>
          ) : (
            requests.map((req) => {
              const reqId = req.id || req.Id;
              const reqStatus = req.status || req.Status || STATUS.SUBMITTED;
              const reqAmount = getAmountFromReq(req);
              const approvedAmt =
                req.approvedQuantity || req.ApprovedQuantity || 0;

              const hosp = hospitals.find(
                (h) =>
                  (h.hospitalId || h.id) ==
                  (req.requestingHospitalId || req.RequestingHospitalId),
              );

              return (
                <tr key={reqId} style={{ borderBottom: "1px solid #f1f5f9" }}>
                  <td style={{ padding: "12px 10px", fontWeight: "bold" }}>
                    #{reqId}
                  </td>
                  <td style={{ padding: "12px 10px" }}>
                    🏢{" "}
                    {hosp
                      ? hosp.name || hosp.hospitalName
                      : `รพ. #${req.requestingHospitalId}`}
                  </td>
                  <td style={{ padding: "12px 10px" }}>
                    <div style={{ fontWeight: "bold", color: "#1e293b" }}>
                      {req.patientName || req.PatientName || "สำรองคลัง"}
                    </div>
                  </td>
                  <td style={{ padding: "12px 10px" }}>
                    <span style={{ color: "#dc2626", fontWeight: "bold" }}>
                      {req.bloodType || req.BloodType}
                    </span>
                    <br />
                    <span
                      style={{
                        color: "#0284c7",
                        fontSize: "11px",
                        fontWeight: "bold",
                      }}
                    >
                      {req.productCode || req.ProductCode} ({reqAmount} ถุง)
                    </span>
                  </td>

                  <td style={{ padding: "12px 10px" }}>
                    {getStatusBadge(reqStatus, approvedAmt, reqAmount)}
                    {(reqStatus === STATUS.APPROVED ||
                      reqStatus === STATUS.OUTSTANDING) && (
                      <div
                        style={{
                          fontSize: "10px",
                          color: "#b45309",
                          marginTop: "4px",
                        }}
                      >
                        ⏰ รับภายใน 2 วัน
                      </div>
                    )}
                  </td>

                  <td style={{ padding: "12px 10px" }}>
                    {userRole === "HUB_ADMIN" && (
                      <div
                        style={{
                          display: "flex",
                          gap: "6px",
                          flexWrap: "wrap",
                        }}
                      >
                        {/* 1. Submitted -> Acknowledge */}
                        {reqStatus === STATUS.SUBMITTED && (
                          <button
                            onClick={() => onAction("acknowledge", reqId)}
                            style={{
                              padding: "6px 10px",
                              background: "#3b82f6",
                              color: "#fff",
                              border: "none",
                              borderRadius: "6px",
                              cursor: "pointer",
                              fontSize: "12px",
                              fontWeight: "bold",
                            }}
                          >
                            🤝 รับทราบ
                          </button>
                        )}

                        {/* 2. Acknowledged / Outstanding -> Approve Scan */}
                        {(reqStatus === STATUS.ACKNOWLEDGED ||
                          reqStatus === STATUS.OUTSTANDING) && (
                          <button
                            onClick={() => onAction("open_approve", req)}
                            style={{
                              padding: "6px 10px",
                              background: "#10b981",
                              color: "#fff",
                              border: "none",
                              borderRadius: "6px",
                              cursor: "pointer",
                              fontSize: "12px",
                              fontWeight: "bold",
                            }}
                          >
                            ⚡ สแกนจ่าย
                          </button>
                        )}

                        {/* 3. Reject */}
                        {(reqStatus === STATUS.SUBMITTED ||
                          reqStatus === STATUS.ACKNOWLEDGED) && (
                          <button
                            onClick={() => onAction("open_reject", reqId)}
                            style={{
                              padding: "6px 10px",
                              background: "#ef4444",
                              color: "#fff",
                              border: "none",
                              borderRadius: "6px",
                              cursor: "pointer",
                              fontSize: "12px",
                            }}
                          >
                            ปฏิเสธ
                          </button>
                        )}

                        {/* 4. Approved / Outstanding -> Cancel & Return */}
                        {(reqStatus === STATUS.APPROVED ||
                          reqStatus === STATUS.OUTSTANDING) && (
                          <button
                            onClick={() => onAction("cancel_return", reqId)}
                            style={{
                              padding: "6px 10px",
                              background: "#64748b",
                              color: "#fff",
                              border: "none",
                              borderRadius: "6px",
                              cursor: "pointer",
                              fontSize: "11px",
                            }}
                          >
                            🔄 คืนสต็อก
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}

export default RequestTable;
