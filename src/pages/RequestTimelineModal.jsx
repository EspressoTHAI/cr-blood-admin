import React, { useEffect, useState } from "react";

const STATUS_CONFIG = {
  Submitted: {
    label: "ส่งคำขอเบิกโลหิต",
    bg: "#fef3c7",
    color: "#d97706",
    border: "#fde68a",
    icon: "📝",
  },
  Acknowledged: {
    label: "เจ้าหน้าที่รับทราบคำขอ",
    bg: "#e0f2fe",
    color: "#0369a1",
    border: "#bae6fd",
    icon: "👁️",
  },
  Approved: {
    label: "อนุมัติจัดจ่ายโลหิต",
    bg: "#dcfce7",
    color: "#15803d",
    border: "#86efac",
    icon: "✅",
  },
  Shipping: {
    label: "อยู่ระหว่างขนส่ง",
    bg: "#f3e8ff",
    color: "#7e22ce",
    border: "#e9d5ff",
    icon: "🚚",
  },
  Received: {
    label: "สแกนรับเข้าคลังย่อย",
    bg: "#e0e7ff",
    color: "#3730a3",
    border: "#c7d2fe",
    icon: "🏥",
  },
  Completed: {
    label: "ปิดงานคำขอเรียบร้อย",
    bg: "#ccfbf1",
    color: "#115e59",
    border: "#99f6e4",
    icon: "🎉",
  },
  Rejected: {
    label: "ปฏิเสธคำขอ",
    bg: "#fee2e2",
    color: "#b91c1c",
    border: "#fca5a5",
    icon: "🛑",
  },
  Cancelled: {
    label: "ยกเลิกคำขอ",
    bg: "#f1f5f9",
    color: "#475569",
    border: "#cbd5e1",
    icon: "🚫",
  },
};

export default function RequestTimelineModal({
  isOpen,
  onClose,
  requestId,
  apiBaseUrl,
}) {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (isOpen && requestId) {
      fetchTimelineLogs();
    } else {
      setLogs([]);
    }
  }, [isOpen, requestId]);

  const fetchTimelineLogs = async () => {
    setLoading(true);
    try {
      const url = apiBaseUrl
        ? `${apiBaseUrl}/api/BloodBank/requests/${requestId}/timeline`
        : `/api/BloodBank/requests/${requestId}/timeline`;

      const response = await fetch(url);
      if (!response.ok) throw new Error("Network response was not ok");
      const data = await response.json();
      setLogs(data);
    } catch (error) {
      console.error("Error fetching timeline logs:", error);
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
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
        style={{
          backgroundColor: "#ffffff",
          borderRadius: "14px",
          width: "100%",
          maxWidth: "540px",
          boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.15)",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          maxHeight: "85vh",
        }}
      >
        {/* Header */}
        <div
          style={{
            background: "linear-gradient(135deg, #b91c1c, #991b1b)",
            color: "#ffffff",
            padding: "16px 20px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <span style={{ fontSize: "18px" }}>📜</span>
            <h3 style={{ margin: 0, fontSize: "16px", fontWeight: "bold" }}>
              Audit Timeline Logs
            </h3>
            <span
              style={{
                backgroundColor: "rgba(255, 255, 255, 0.2)",
                fontSize: "11px",
                padding: "2px 8px",
                borderRadius: "12px",
                marginLeft: "6px",
              }}
            >
              #{requestId}
            </span>
          </div>
          <button
            onClick={onClose}
            style={{
              background: "none",
              border: "none",
              color: "#ffffff",
              fontSize: "18px",
              cursor: "pointer",
              padding: "4px",
            }}
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div
          style={{
            padding: "20px",
            overflowY: "auto",
            backgroundColor: "#f8fafc",
            flex: 1,
          }}
        >
          {loading ? (
            <div
              style={{
                textAlign: "center",
                padding: "40px 0",
                color: "#64748b",
              }}
            >
              <div style={{ fontSize: "24px", marginBottom: "8px" }}>⏳</div>
              <p style={{ fontSize: "13px", margin: 0 }}>
                กำลังโหลดข้อมูลประวัติคำขอ...
              </p>
            </div>
          ) : logs.length === 0 ? (
            <div
              style={{
                textAlign: "center",
                padding: "40px 0",
                color: "#94a3b8",
              }}
            >
              <div style={{ fontSize: "32px", marginBottom: "8px" }}>📭</div>
              <p style={{ fontSize: "13px", margin: 0 }}>
                ยังไม่มีข้อมูล Timeline บันทึกในระบบสำหรับคำขอนี้
              </p>
              <p
                style={{ fontSize: "11px", color: "#94a3b8", marginTop: "4px" }}
              >
                (รายการนี้สร้างขึ้นก่อนการเปิดใช้งานระบบ Timeline Logs)
              </p>
            </div>
          ) : (
            <div
              style={{
                position: "relative",
                borderLeft: "2px solid #cbd5e1",
                marginLeft: "12px",
                paddingLeft: "20px",
              }}
            >
              {logs.map((log, index) => {
                const config = STATUS_CONFIG[log.status] || {
                  label: log.status,
                  bg: "#f1f5f9",
                  color: "#475569",
                  border: "#cbd5e1",
                  icon: "📌",
                };
                return (
                  <div
                    key={log.id || index}
                    style={{ position: "relative", marginBottom: "16px" }}
                  >
                    {/* Dot Icon */}
                    <div
                      style={{
                        position: "absolute",
                        left: "-31px",
                        top: "0px",
                        width: "22px",
                        height: "22px",
                        borderRadius: "50%",
                        backgroundColor: config.color,
                        color: "#fff",
                        fontSize: "10px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        border: "2px solid #fff",
                        boxShadow: "0 1px 3px rgba(0,0,0,0.1)",
                      }}
                    >
                      {config.icon}
                    </div>

                    {/* Card */}
                    <div
                      style={{
                        backgroundColor: "#ffffff",
                        border: "1px solid #e2e8f0",
                        borderRadius: "10px",
                        padding: "12px 14px",
                        boxShadow: "0 1px 2px rgba(0,0,0,0.02)",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginBottom: "6px",
                        }}
                      >
                        <span
                          style={{
                            backgroundColor: config.bg,
                            color: config.color,
                            border: `1px solid ${config.border}`,
                            padding: "2px 8px",
                            borderRadius: "6px",
                            fontSize: "10px",
                            fontWeight: "bold",
                          }}
                        >
                          {config.label}
                        </span>
                        <span
                          style={{
                            fontSize: "11px",
                            color: "#94a3b8",
                            fontFamily: "monospace",
                          }}
                        >
                          🕒 {log.createdAt}
                        </span>
                      </div>
                      <p
                        style={{
                          fontSize: "13px",
                          color: "#334155",
                          margin: "6px 0",
                          lineHeight: "1.4",
                        }}
                      >
                        {log.description || "-"}
                      </p>
                      <div
                        style={{
                          borderTop: "1px solid #f1f5f9",
                          paddingTop: "6px",
                          display: "flex",
                          justifyContent: "space-between",
                          fontSize: "11px",
                          color: "#64748b",
                        }}
                      >
                        <span>ผู้ดำเนินการ:</span>
                        <strong style={{ color: "#0f172a" }}>
                          👤 {log.actionByName || "ระบบ"}
                        </strong>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: "12px 20px",
            backgroundColor: "#ffffff",
            borderTop: "1px solid #e2e8f0",
            textAlign: "right",
          }}
        >
          <button
            onClick={onClose}
            style={{
              padding: "8px 16px",
              backgroundColor: "#e2e8f0",
              color: "#334155",
              border: "none",
              borderRadius: "6px",
              fontSize: "12px",
              fontWeight: "bold",
              cursor: "pointer",
            }}
          >
            ปิดหน้าต่าง
          </button>
        </div>
      </div>
    </div>
  );
}
