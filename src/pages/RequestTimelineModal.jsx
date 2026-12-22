import { apiFetch } from "../api/apiClient";
import { useEffect, useEffectEvent, useState } from "react";
import Icon from "../components/Icon";

const STATUS_CONFIG = {
  Submitted: {
    label: "ส่งคำขอเบิกโลหิต",
    bg: "#fef3c7",
    color: "#d97706",
    border: "#fde68a",
    icon: "note",
  },
  Acknowledged: {
    label: "เจ้าหน้าที่รับทราบคำขอ",
    bg: "#e0f2fe",
    color: "#0369a1",
    border: "#bae6fd",
    icon: "eye",
  },
  Approved: {
    label: "อนุมัติจัดจ่ายโลหิต",
    bg: "#dcfce7",
    color: "#15803d",
    border: "#86efac",
    icon: "check",
  },
  Shipping: {
    label: "อยู่ระหว่างขนส่ง",
    bg: "#f3e8ff",
    color: "#7e22ce",
    border: "#e9d5ff",
    icon: "deliveryTruck",
  },
  Received: {
    label: "สแกนรับเข้าคลังย่อย",
    bg: "#e0e7ff",
    color: "#3730a3",
    border: "#c7d2fe",
    icon: "hospital",
  },
  Completed: {
    label: "ปิดงานคำขอเรียบร้อย",
    bg: "#ccfbf1",
    color: "#115e59",
    border: "#99f6e4",
    icon: "celebration",
  },
  Rejected: {
    label: "ปฏิเสธคำขอ",
    bg: "#fee2e2",
    color: "#b91c1c",
    border: "#fca5a5",
    icon: "stop",
  },
  Cancelled: {
    label: "ยกเลิกคำขอ",
    bg: "#f1f5f9",
    color: "#475569",
    border: "#cbd5e1",
    icon: "prohibited",
  },
};

export default function RequestTimelineModal({
  isOpen,
  onClose,
  requestId,
  apiBaseUrl,
}) {
  // เก็บผลพร้อม requestId ที่โหลด: แสดงเฉพาะของคำขอที่เปิดอยู่ และ "กำลังโหลด" เมื่อยังไม่ได้ผลของคำขอนี้
  // (คำนวณจาก state แทนการ setState ใน useEffect)
  const [timeline, setTimeline] = useState({ requestId: null, logs: [] });
  const hasTimeline = timeline.requestId != null && String(timeline.requestId) === String(requestId);
  const logs = hasTimeline ? timeline.logs : [];
  const loading = Boolean(isOpen && requestId) && !hasTimeline;

  const fetchTimelineLogs = (id, isActive) => {
    const url = apiBaseUrl
      ? `${apiBaseUrl}/api/BloodBank/requests/${id}/timeline`
      : `/api/BloodBank/requests/${id}/timeline`;

    return apiFetch(url)
      .then((response) => {
        if (!response.ok) throw new Error("Network response was not ok");
        return response.json();
      })
      .catch((error) => {
        console.error("Error fetching timeline logs:", error);
        return [];
      })
      .then((data) => {
        if (isActive()) setTimeline({ requestId: id, logs: data });
      });
  };

  // useEffectEvent: โหลดเมื่อเปิด modal หรือเปลี่ยนคำขอ (เหมือนเดิม)
  const onOpenTimeline = useEffectEvent((id, isActive) => {
    fetchTimelineLogs(id, isActive);
  });

  useEffect(() => {
    if (!isOpen || !requestId) return;
    let active = true;
    onOpenTimeline(requestId, () => active);
    return () => {
      active = false;
    };
  }, [isOpen, requestId]);

  if (!isOpen) return null;

  return (
    <div
      className="request-timeline-modal-responsive"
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
            <Icon name="documentScroll" size={18} />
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
            <Icon name="close" size={18} />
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
              <div style={{ fontSize: "24px", marginBottom: "8px" }}><Icon name="hourglass" size={24} /></div>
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
              <div style={{ fontSize: "32px", marginBottom: "8px" }}><Icon name="emptyInbox" size={32} /></div>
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
                  icon: "pin",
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
                      <Icon name={config.icon} size={14} />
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
                          <Icon name="clock" size={12} style={{ display: "inline-block", verticalAlign: "middle", marginRight: "3px" }} />{log.createdAt}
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
                          <Icon name="person" size={12} style={{ display: "inline-block", verticalAlign: "middle", marginRight: "3px" }} />{log.actionByName || "ระบบ"}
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
      <style>{`
        .request-timeline-modal-responsive,
        .request-timeline-modal-responsive * {
          box-sizing: border-box;
        }

        .request-timeline-modal-responsive {
          overflow-y: auto;
          overscroll-behavior: contain;
        }

        .request-timeline-modal-responsive > div {
          min-width: 0;
        }

        .request-timeline-modal-responsive h3 {
          overflow-wrap: anywhere;
        }

        @media (max-width: 600px) {
          .request-timeline-modal-responsive {
            align-items: flex-start !important;
            padding: 10px !important;
          }

          .request-timeline-modal-responsive > div {
            width: 100% !important;
            max-width: 100% !important;
            max-height: calc(100dvh - 20px) !important;
            margin: auto 0;
            border-radius: 12px !important;
          }

          .request-timeline-modal-responsive > div > div:first-child {
            padding: 12px 14px !important;
            gap: 8px;
          }

          .request-timeline-modal-responsive > div > div:first-child > div {
            min-width: 0;
            flex-wrap: wrap;
            gap: 6px !important;
          }

          .request-timeline-modal-responsive h3 {
            font-size: 14px !important;
            line-height: 1.35;
          }

          .request-timeline-modal-responsive > div > div:nth-child(2) {
            padding: 14px !important;
          }

          .request-timeline-modal-responsive > div > div:nth-child(2) > div[style*="border-left"] {
            margin-left: 8px !important;
            padding-left: 16px !important;
          }

          .request-timeline-modal-responsive > div > div:nth-child(2) > div[style*="border-left"] > div > div:last-child {
            min-width: 0;
            overflow-wrap: anywhere;
          }

          .request-timeline-modal-responsive > div > div:nth-child(2) > div[style*="border-left"] > div > div:last-child > div:first-child {
            align-items: flex-start !important;
            flex-direction: column;
            gap: 5px;
          }

          .request-timeline-modal-responsive > div > div:last-child {
            padding: 10px 14px !important;
          }

          .request-timeline-modal-responsive button {
            min-height: 40px;
          }
        }
      `}</style>
    </div>
  );
}
