import { useState, useEffect, useRef } from "react";
import RequestTimelineModal from "./RequestTimelineModal"; // ปรับ Path ตามโครงสร้างโฟลเดอร์ของคุณ

// 🔊 ฟังก์ชันเล่นเสียงแจ้งเตือน Real-time ด้วย Web Audio API
function playNotificationSound(type = "info") {
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.connect(gain);
    gain.connect(ctx.destination);

    const now = ctx.currentTime;

    if (type === "new_request") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(587.33, now);
      osc.frequency.setValueAtTime(880, now + 0.15);
      gain.gain.setValueAtTime(0.3, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      osc.start(now);
      osc.stop(now + 0.4);
    } else if (type === "approved") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.1);
      osc.frequency.setValueAtTime(783.99, now + 0.2);
      gain.gain.setValueAtTime(0.25, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
      osc.start(now);
      osc.stop(now + 0.5);
    } else if (type === "alert") {
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.setValueAtTime(440, now + 0.15);
      gain.gain.setValueAtTime(0.3, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      osc.start(now);
      osc.stop(now + 0.35);
    }
  } catch (e) {
    console.error("Audio playback error:", e);
  }
}

function StatusChip({ status, deadlineStr, approvedDateStr }) {
  const st = (status || "").toLowerCase();

  let bg = "#fef3c7";
  let color = "#d97706";
  let border = "#fde68a";
  let label = status;

  if (st === "approved" || st === "shipping") {
    bg = "#dcfce7";
    color = "#15803d";
    border = "#86efac";
    label = st === "shipping" ? "Shipping" : "Approved";
  } else if (st === "rejected" || st === "cancelled") {
    bg = "#fee2e2";
    color = "#b91c1c";
    border = "#fca5a5";
    label = st === "rejected" ? "Rejected" : "Cancelled";
  } else if (st === "acknowledged") {
    bg = "#e0f2fe";
    color = "#0369a1";
    border = "#bae6fd";
    label = "Acknowledged";
  } else if (st === "outstanding") {
    bg = "#fff7ed";
    color = "#c2410c";
    border = "#fed7aa";
    label = "Outstanding";
  } else if (st === "received") {
    bg = "#f0fdf4";
    color = "#166534";
    border = "#bbf7d0";
    label = "Received";
  } else if (st === "completed") {
    bg = "#dcfce7";
    color = "#166534";
    border = "#86efac";
    label = "Completed";
  } else if (st === "expired") {
    bg = "#f1f5f9";
    color = "#475569";
    border = "#cbd5e1";
    label = "Expired (หมดอายุ)";
  }
  return (
    <div style={{ display: "inline-block", textAlign: "left" }}>
      <span
        style={{
          background: bg,
          color: color,
          padding: "4px 10px",
          borderRadius: "6px",
          fontSize: "10px",
          fontWeight: "bold",
          border: `1px solid ${border}`,
          display: "inline-block",
        }}
      >
        ● {label}
      </span>
      {(deadlineStr || approvedDateStr) && (
        <DeadlineBadge
          deadlineStr={deadlineStr}
          approvedDateStr={approvedDateStr}
        />
      )}
    </div>
  );
}

function DeadlineBadge({ deadlineStr, approvedDateStr }) {
  let deadline;
  if (deadlineStr) {
    deadline = new Date(deadlineStr);
  } else if (approvedDateStr) {
    deadline = new Date(
      new Date(approvedDateStr).getTime() + 48 * 60 * 60 * 1000,
    );
  } else {
    return null;
  }

  if (isNaN(deadline.getTime())) return null;

  const now = new Date();
  const diffMs = deadline - now;

  if (diffMs <= 0) {
    return (
      <div style={{ marginTop: "3px" }}>
        <span
          style={{
            background: "#fee2e2",
            color: "#dc2626",
            padding: "2px 6px",
            borderRadius: "4px",
            fontSize: "9px",
            fontWeight: "bold",
            border: "1px solid #fca5a5",
          }}
        >
          🚨 เลยเวลา (คืนสต็อก)
        </span>
      </div>
    );
  }

  const diffMins = Math.floor(diffMs / (1000 * 60));
  const hours = Math.floor(diffMins / 60);
  const mins = diffMins % 60;

  return (
    <div style={{ marginTop: "3px" }}>
      <span
        style={{
          background: "#fef3c7",
          color: "#b45309",
          padding: "2px 6px",
          borderRadius: "4px",
          fontSize: "9px",
          fontWeight: "bold",
          border: "1px solid #fde68a",
        }}
      >
        ⏳ เหลือ {hours > 0 ? `${hours}ชม. ` : ""}
        {mins}น.
      </span>
    </div>
  );
}

function SummaryCards({
  requests = [],
  totalRequestsCount,
  trackingUnitsCount,
  onScrollToSection,
}) {
  const normalizeStatus = (value) => String(value || "").trim().toLowerCase();

  const getRequestStatus = (request) => {
    const raw = normalizeStatus(request.status || request.Status);
    const approved = Number(
      request.approvedQuantity ?? request.ApprovedQuantity ?? 0,
    );
    const outstanding = Number(
      request.outstandingQuantity ?? request.OutstandingQuantity ?? 0,
    );

    // Submitted/Acknowledged must never be counted as Outstanding before approval.
    if (raw === "submitted" || raw === "pending") return "submitted";
    if (raw === "acknowledged") return "acknowledged";
    if (approved > 0 && outstanding > 0) return "outstanding";
    if (raw === "outstanding" && approved > 0) return "outstanding";
    if (raw === "shipping" || raw === "dispensed") return "shipping";
    if (raw === "completed") return "completed";
    if (raw === "received") return "received";
    if (raw === "approved") return "approved";
    return raw || "unknown";
  };

  const counts = requests.reduce(
    (acc, request) => {
      const status = getRequestStatus(request);
      if (status === "submitted") acc.submitted += 1;
      else if (status === "acknowledged") acc.acknowledged += 1;
      else if (status === "outstanding") acc.outstanding += 1;
      else if (status === "completed") acc.completed += 1;
      else if (status === "approved") acc.approved += 1;
      else if (status === "shipping" || status === "received") acc.tracking += 1;
      return acc;
    },
    {
      submitted: 0,
      acknowledged: 0,
      outstanding: 0,
      approved: 0,
      shipping: 0,
      tracking: 0,
      completed: 0,
    },
  );

  const cards = [
    {
      id: "total",
      title: "รายการขอเลือดทั้งหมด",
      description: "คำขอโลหิตทั้งหมดในระบบ",
      value: totalRequestsCount,
      unit: "รายการ",
      icon: "📋",
      targetRef: "requestsTable",
      accent: "#0284c7",
      soft: "#eff6ff",
    },
    {
      id: "pending",
      title: "รอดำเนินการ",
      description: "Submitted และ Acknowledged",
      value: counts.submitted + counts.acknowledged,
      unit: "รายการ",
      icon: "⏳",
      targetRef: "requestsTable",
      accent: "#7c3aed",
      soft: "#f5f3ff",
    },
    {
      id: "outstanding",
      title: "ค้างจ่าย",
      description: "มีเลือดที่ยังจ่ายไม่ครบ",
      value: counts.outstanding,
      unit: "รายการ",
      icon: "⚠️",
      targetRef: "outstanding",
      accent: "#c2410c",
      soft: "#fff7ed",
    },
    {
      id: "tracking",
      title: "กำลังดำเนินการขนส่ง",
      description: "คำขอที่ผ่านการอนุมัติแล้ว",
      value: trackingUnitsCount,
      unit: "ถุง",
      icon: "🚚",
      targetRef: "trackingTable",
      accent: "#059669",
      soft: "#ecfdf5",
    },
    {
      id: "completed",
      title: "เสร็จสิ้น",
      description: "รับเข้าคลังปลายทางครบแล้ว",
      value: counts.completed,
      unit: "รายการ",
      icon: "✅",
      targetRef: "requestsTable",
      accent: "#166534",
      soft: "#f0fdf4",
    },
  ];

  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
        gap: "14px",
        marginBottom: "25px",
      }}
    >
      {cards.map((card) => (
        <button
          key={card.id}
          type="button"
          onClick={() => onScrollToSection(card.targetRef)}
          style={{
            position: "relative",
            textAlign: "left",
            width: "100%",
            minHeight: "158px",
            background: "#ffffff",
            border: "1px solid #e2e8f0",
            borderRadius: "16px",
            padding: "18px 18px 16px",
            boxShadow: "0 4px 14px rgba(15, 23, 42, 0.05)",
            cursor: "pointer",
            fontFamily: "inherit",
            transition: "transform 0.16s ease, box-shadow 0.16s ease, border-color 0.16s ease",
            overflow: "hidden",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.transform = "translateY(-2px)";
            e.currentTarget.style.boxShadow = "0 8px 22px rgba(15, 23, 42, 0.09)";
            e.currentTarget.style.borderColor = card.accent;
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.transform = "translateY(0)";
            e.currentTarget.style.boxShadow = "0 4px 14px rgba(15, 23, 42, 0.05)";
            e.currentTarget.style.borderColor = "#e2e8f0";
          }}
        >
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              height: "4px",
              background: card.accent,
            }}
          />
          <div
            style={{
              display: "flex",
              alignItems: "flex-start",
              justifyContent: "space-between",
              gap: "12px",
            }}
          >
            <div>
              <div
                style={{
                  fontSize: "14px",
                  fontWeight: "700",
                  color: "#0f172a",
                  marginBottom: "4px",
                }}
              >
                {card.title}
              </div>
              <div
                style={{
                  fontSize: "11px",
                  color: "#64748b",
                  lineHeight: 1.45,
                  minHeight: "31px",
                }}
              >
                {card.description}
              </div>
            </div>
            <div
              style={{
                width: "42px",
                height: "42px",
                flex: "0 0 42px",
                borderRadius: "12px",
                background: card.soft,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: "20px",
              }}
            >
              {card.icon}
            </div>
          </div>
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              gap: "7px",
              marginTop: "14px",
            }}
          >
            <span
              style={{
                fontSize: "30px",
                lineHeight: 1,
                fontWeight: "800",
                color: card.accent,
              }}
            >
              {Number(card.value || 0).toLocaleString()}
            </span>
            <span
              style={{
                fontSize: "12px",
                fontWeight: "600",
                color: "#64748b",
              }}
            >
              {card.unit}
            </span>
          </div>
        </button>
      ))}
    </div>
  );
}
function Dashboard({
  user,
  hospitals = [],
  requests = [],
  showToast,
  visibleHospitals,
  setVisibleHospitals,
  apiBaseUrl,
  onRefreshHospitals,
}) {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [sortBy, setSortBy] = useState("urgency");
  const [isApproveModalOpen, setIsApproveModalOpen] = useState(false);
  const [selectedRequest, setSelectedRequest] = useState(null);
  const [approveMode, setApproveMode] = useState("normal"); // normal | outstanding

  const [isDonorDetailModalOpen, setIsDonorDetailModalOpen] = useState(false);
  const [donorModalData, setDonorModalData] = useState([]);

  const [scannedBags, setScannedBags] = useState([]);
  const [currentBagInput, setCurrentBagInput] = useState("");

  const [historyLogistics, setHistoryLogistics] = useState([]);
  const [allProducts, setAllProducts] = useState([]);
  const [visibleProducts, setVisibleProducts] = useState({});
  const [rawPreferences, setRawPreferences] = useState(null);

  const [stockSummaries, setStockSummaries] = useState([]);

  // 🔊 State ระบบเสียงแจ้งเตือน
  const [soundEnabled, setSoundEnabled] = useState(true);
  const prevRequestCountRef = useRef(requests ? requests.length : 0);

  const bagInputRef = useRef(null);
  const requestsTableRef = useRef(null);
  const trackingTableRef = useRef(null);

  const getHospitalName = (hId) => {
    if (!hId) return "-";
    const found = hospitals?.find(
      (h) => Number(h.hospitalId || h.id || h.HospitalId) === Number(hId),
    );
    return found
      ? found.hospitalName || found.name || found.HospitalName
      : `รพ. #${hId}`;
  };

  const scrollToSection = (target) => {
    let targetRef = null;
    if (target === "requestsTable") targetRef = requestsTableRef;
    if (target === "trackingTable") targetRef = trackingTableRef;
    if (target === "outstanding") {
      setActiveBottomTab("outstanding");
      return;
    }

    if (targetRef && targetRef.current) {
      targetRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const [searchPatient, setSearchPatient] = useState("");
  const [filterHospital, setFilterHospital] = useState("all");
  const [filterStatus, setFilterStatus] = useState("all");
  const [onlyHasDonor, setOnlyHasDonor] = useState(false);
  const [onlyEmergency, setOnlyEmergency] = useState(false);

  const [outstandingSearch, setOutstandingSearch] = useState("");
  const [outstandingHospital, setOutstandingHospital] = useState("all");
  const [outstandingProduct, setOutstandingProduct] = useState("all");
  const [outstandingBloodGroup, setOutstandingBloodGroup] = useState("all");

  const [trackingSearch, setTrackingSearch] = useState("");
  const [trackingHospital, setTrackingHospital] = useState("all");
  const [trackingDateFrom, setTrackingDateFrom] = useState("");
  const [trackingDateTo, setTrackingDateTo] = useState("");

  const [cancelHospital, setCancelHospital] = useState("all");
  const [cancelDateFrom, setCancelDateFrom] = useState("");
  const [cancelDateTo, setCancelDateTo] = useState("");

  const [isMinStockModalOpen, setIsMinStockModalOpen] = useState(false);
  const [editingMinStocks, setEditingMinStocks] = useState([]);
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 5;

  const [isRejectModalOpen, setIsRejectModalOpen] = useState(false);
  const [selectedRejectReqId, setSelectedRejectReqId] = useState(null);
  const [rejectReasonInput, setRejectReasonInput] = useState("");

  const [isCommunityCancelModalOpen, setIsCommunityCancelModalOpen] =
    useState(false);
  const [selectedCancelReqId, setSelectedCancelReqId] = useState(null);
  const [selectedCancelReasonOption, setSelectedCancelReasonOption] =
    useState("");
  const [communityCancelReasonInput, setCommunityCancelReasonInput] =
    useState("");

  const [forceUpdateTick, setForceUpdateTick] = useState(0);

  const [isUpdateStockModalOpen, setIsUpdateStockModalOpen] = useState(false);
  const [myStockData, setMyStockData] = useState({});

  const [selectedMessageItem, setSelectedMessageItem] = useState(null);

  const [readMessageIds, setReadMessageIds] = useState(new Set());
  const [notifications, setNotifications] = useState([]);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const prevUnreadNotificationCountRef = useRef(null);
  const [isTimelineModalOpen, setIsTimelineModalOpen] = useState(false);
  const [selectedRequestIdForTimeline, setSelectedRequestIdForTimeline] =
    useState(null);

  // ฟังก์ชั่นเปิด Modal Timeline
  const handleOpenTimelineModal = (requestId) => {
    setSelectedRequestIdForTimeline(requestId);
    setIsTimelineModalOpen(true);
  };

  const uId = user?.id || user?.Id || user?.userId || user?.user_id;
  const myHospitalId = user?.hospitalId || user?.hospital_id || 1;

  // 🔊 Effect เล่นเสียงเมื่อมีคำขอใหม่เข้ามา Real-time
  useEffect(() => {
    if (requests && requests.length > prevRequestCountRef.current) {
      if (soundEnabled) {
        if (user?.role === "HUB_ADMIN") {
          playNotificationSound("new_request");
        } else {
          playNotificationSound("approved");
        }
      }
    }
    if (requests) {
      prevRequestCountRef.current = requests.length;
    }
  }, [requests, soundEnabled, user]);

  useEffect(() => {
    if (!apiBaseUrl || !uId) return;
    fetch(`${apiBaseUrl}/api/BloodBank/requests/read-ids/${uId}`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed to fetch read logs");
        return res.json();
      })
      .then((data) => {
        if (Array.isArray(data)) {
          setReadMessageIds(new Set(data));
        }
      })
      .catch((err) => console.error("Error fetching read request ids:", err));
  }, [apiBaseUrl, uId, forceUpdateTick]);

  // 🔔 Notification จริงจาก Backend: แยกตามโรงพยาบาลของผู้ใช้
  // Backend จะสร้าง Notification ไปยัง User ของโรงพยาบาลปลายทางโดยตรง
  // ดังนั้น badge นี้จะนับเฉพาะข้อความของโรงพยาบาลนั้น ไม่ปนกับโรงพยาบาลอื่น
  useEffect(() => {
    if (!apiBaseUrl || !myHospitalId) return;

    let cancelled = false;

    const loadNotifications = async () => {
      try {
        const res = await fetch(
          `${apiBaseUrl}/api/BloodBank/notifications/${encodeURIComponent(myHospitalId)}?userId=${encodeURIComponent(uId || "")}`,
        );
        if (!res.ok) throw new Error("Failed to fetch notifications");
        const data = await res.json();
        if (cancelled) return;

        const list = Array.isArray(data?.notifications)
          ? data.notifications
          : [];
        const unread = Number(data?.unreadCount || 0);

        setNotifications(list);
        setUnreadNotificationCount(unread);

        if (
          prevUnreadNotificationCountRef.current !== null &&
          unread > prevUnreadNotificationCountRef.current &&
          soundEnabled
        ) {
          playNotificationSound("approved");
        }
        prevUnreadNotificationCountRef.current = unread;
      } catch (err) {
        if (!cancelled) {
          console.error("Error fetching notifications:", err);
        }
      }
    };

    loadNotifications();
    const timer = setInterval(loadNotifications, 5000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [apiBaseUrl, myHospitalId, soundEnabled, forceUpdateTick]);

  const [isMessageCenterModalOpen, setIsMessageCenterModalOpen] =
    useState(false);
  // ตั้งค่า Default Active Tab ให้เป็น "tracking" ตามที่ต้องการ
  const [activeBottomTab, setActiveBottomTab] = useState("tracking");

  const [approvedQtyInput, setApprovedQtyInput] = useState(1);
  const [outstandingRemark, setOutstandingRemark] = useState("");

  const [currentTime, setCurrentTime] = useState(new Date());
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!apiBaseUrl) return;
    fetch(`${apiBaseUrl}/api/BloodBank/products`)
      .then((res) => res.json())
      .then((data) => {
        const productNames = data.map((p) =>
          (p.productCode || p.ProductCode || p.code || "").trim().toUpperCase(),
        );
        setAllProducts([...new Set(productNames)]);
      })
      .catch((err) => console.error("❌ ดึงข้อมูล Products ไม่ได้:", err));
  }, [apiBaseUrl]);

  useEffect(() => {
    if (!uId || !apiBaseUrl) return;

    fetch(`${apiBaseUrl}/api/BloodBank/user/dashboard-view/${uId}`)
      .then((res) => res.json())
      .then((data) => {
        setRawPreferences(data);
        const hiddenIds = data.hiddenHospitalIds || [];
        const prefObject = {};
        hiddenIds.forEach((id) => {
          prefObject[id] = true;
        });
        if (setVisibleHospitals) setVisibleHospitals(prefObject);
      })
      .catch(() => {
        setRawPreferences({ hiddenHospitalIds: [], hiddenProductNames: {} });
      });
  }, [apiBaseUrl, uId, setVisibleHospitals]);

  useEffect(() => {
    if (!rawPreferences || hospitals?.length === 0 || allProducts?.length === 0)
      return;

    const hiddenProdsMapping = rawPreferences.hiddenProductNames || {};
    const initialVisibleProducts = {};

    hospitals.forEach((h) => {
      const hId = h.hospitalId || h.HospitalId || h.id;
      initialVisibleProducts[hId] = {};
      const currentHiddenList =
        hiddenProdsMapping[hId] || hiddenProdsMapping[String(hId)] || [];
      allProducts.forEach((p) => {
        initialVisibleProducts[hId][p] = !currentHiddenList.includes(p);
      });
    });

    setVisibleProducts(initialVisibleProducts);
  }, [rawPreferences, allProducts, hospitals]);

  useEffect(() => {
    if (!apiBaseUrl) return;

    fetch(`${apiBaseUrl}/api/BloodBank/stock/summary`)
      .then((res) => res.json())
      .then((data) => setStockSummaries(data))
      .catch((err) => console.error("Fetch Stock Error:", err));

    const trackingUrl =
      user?.role === "HUB_ADMIN"
        ? `${apiBaseUrl}/api/BloodBank/requests/tracking`
        : `${apiBaseUrl}/api/BloodBank/requests/tracking?hospitalId=${encodeURIComponent(
            myHospitalId,
          )}`;

    fetch(trackingUrl)
      .then((res) => {
        if (!res.ok) throw new Error("ไม่สามารถโหลดข้อมูล Tracking ได้");
        return res.json();
      })
      .then((data) => setHistoryLogistics(Array.isArray(data) ? data : []))
      .catch(() => {
        const historyUrl =
          user?.role === "HUB_ADMIN"
            ? `${apiBaseUrl}/api/BloodBank/requests/history`
            : `${apiBaseUrl}/api/BloodBank/requests/history?hospitalId=${encodeURIComponent(
                myHospitalId,
              )}`;
        fetch(historyUrl)
          .then((res) => res.json())
          .then((data) => setHistoryLogistics(Array.isArray(data) ? data : []))
          .catch(() => setHistoryLogistics([]));
      });
  }, [apiBaseUrl, forceUpdateTick]);

  useEffect(() => {
    if (isApproveModalOpen && bagInputRef.current) bagInputRef.current.focus();
  }, [isApproveModalOpen, scannedBags]);

  const handleApproveWithPayload = (requestId, payloadData, isV2 = false) => {
    const endpoint = isV2
      ? `${apiBaseUrl}/api/BloodBank/requests/approve-v2/${requestId}`
      : `${apiBaseUrl}/api/BloodBank/requests/approve/${requestId}`;

    const method = isV2 ? "PUT" : "POST";

    fetch(endpoint, {
      method: method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payloadData),
    })
      .then((res) => {
        if (!res.ok) {
          return res.text().then((t) => {
            throw new Error(t);
          });
        }
        return res.json();
      })
      .then((data) => {
        showToast(data.message || "✅ อนุมัติจัดส่งถุงเลือดเข้าระบบสำเร็จ!");
        if (soundEnabled) playNotificationSound("approved");
        setForceUpdateTick((p) => p + 1);
        if (typeof onRefreshHospitals === "function") onRefreshHospitals();
      })
      .catch((err) => {
        console.error("เกิดข้อผิดพลาดในการอนุมัติ:", err);
        showToast(err.message || "❌ เกิดข้อผิดพลาดในการจ่ายเลือด");
      });
  };

  const handleDispatchShipping = (requestId) => {
    fetch(`${apiBaseUrl}/api/BloodBank/requests/shipping/${requestId}`, {
      method: "PUT",
    })
      .then((res) => {
        if (!res.ok) throw new Error("ไม่สามารถเปลี่ยนสถานะเป็นกำลังขนส่งได้");
        return res.json();
      })
      .then((data) => {
        showToast(data.message || "🚚 เปลี่ยนสถานะเป็นกำลังขนส่งสำเร็จ");
        if (soundEnabled) playNotificationSound("approved");
        setForceUpdateTick((p) => p + 1);
        if (typeof onRefreshHospitals === "function") onRefreshHospitals();
      })
      .catch((err) => showToast(err.message || "❌ เกิดข้อผิดพลาด"));
  };

  const handlePrintBloodRequestForDriver = (req) => {
    const requestId = req?.id || req?.Id;
    const hospitalId = req?.requestingHospitalId || req?.RequestingHospitalId;
    const hospitalName = getHospitalName(hospitalId);
    const patientName = req?.patientName || req?.PatientName || "-";
    const requestType = (req?.requestType || req?.RequestType || "Patient").toLowerCase();
    const bloodType = req?.bloodType || req?.BloodType || "-";
    const productCode = req?.productCode || req?.ProductCode || "-";
    const amount = Number(req?.approvedQuantity || req?.ApprovedQuantity || 0);
    const rawBags = req?.bagNumbers || req?.BagNumbers || [];
    const bagNumbers = Array.isArray(rawBags)
      ? rawBags
      : String(rawBags).split(",").map((x) => x.trim()).filter(Boolean);

    if (!requestId || amount <= 0) {
      showToast("❌ ยังไม่มีจำนวนถุงที่อนุมัติสำหรับพิมพ์ใบเบิก");
      return;
    }

    const popup = window.open("", "_blank", "width=900,height=900");
    if (!popup) {
      showToast("❌ เบราว์เซอร์บล็อกหน้าต่างพิมพ์ กรุณาอนุญาต Pop-up ก่อน");
      return;
    }

    const escapeHtml = (value) =>
      String(value ?? "")
        .replace(/&/g, "&amp;").replace(/</g, "&lt;")
        .replace(/>/g, "&gt;").replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

    const rows = bagNumbers.length
      ? bagNumbers.map((bag, index) => `
          <tr><td>${index + 1}</td><td>${escapeHtml(bag)}</td></tr>
        `).join("")
      : `<tr><td colspan="2">ระบบไม่มีเลขถุงในข้อมูลใบคำขอนี้</td></tr>`;

    const deadline = req?.pickupDeadline || req?.PickupDeadline;
    const deadlineText = deadline ? new Date(deadline).toLocaleString("th-TH") : "-";

    popup.document.write(`<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8" />
<title>ใบเบิกเลือด พขร. #${escapeHtml(requestId)}</title>
<style>
@page { size: A4; margin: 18mm; }
body { font-family: "TH Sarabun New", Tahoma, sans-serif; color:#111827; margin:0; font-size:18px; }
h1 { text-align:center; font-size:28px; margin:0 0 4px; }
h2 { text-align:center; font-size:22px; margin:0 0 22px; font-weight:normal; }
.meta { display:grid; grid-template-columns:1fr 1fr; gap:8px 28px; margin-bottom:18px; }
.meta div { padding:5px 0; }
.label { font-weight:bold; }
table { width:100%; border-collapse:collapse; margin-top:14px; }
th,td { border:1px solid #374151; padding:8px; text-align:center; }
th { background:#f3f4f6; }
.note { margin-top:24px; line-height:1.6; }
.signatures { display:grid; grid-template-columns:1fr 1fr; gap:70px; margin-top:65px; text-align:center; }
.line { border-bottom:1px dotted #111; height:35px; margin-bottom:8px; }
.print-note { margin-top:28px; font-size:14px; color:#4b5563; text-align:right; }
</style>
</head>
<body>
<h1>ใบเบิกเลือด</h1>
<h2>สำหรับพนักงานขับรถ (พขร.) นำมาเบิกเลือด ณ โรงพยาบาลศูนย์</h2>
<div class="meta">
<div><span class="label">เลขที่ใบคำขอ:</span> #${escapeHtml(requestId)}</div>
<div><span class="label">วันที่พิมพ์:</span> ${new Date().toLocaleString("th-TH")}</div>
<div><span class="label">โรงพยาบาลปลายทาง:</span> ${escapeHtml(hospitalName)}</div>
<div><span class="label">ประเภทคำขอ:</span> ${requestType === "stock" ? "เติมคลังสำรอง" : "ใช้กับผู้ป่วย"}</div>
<div><span class="label">ผู้ป่วย:</span> ${escapeHtml(patientName)}</div>
<div><span class="label">หมู่เลือด / ผลิตภัณฑ์:</span> ${escapeHtml(bloodType)} / ${escapeHtml(productCode)}</div>
<div><span class="label">จำนวนที่อนุมัติ:</span> ${amount} ถุง</div>
<div><span class="label">Pickup Deadline:</span> ${escapeHtml(deadlineText)}</div>
</div>
<table>
<thead><tr><th style="width:80px">ลำดับ</th><th>หมายเลขถุงเลือด</th></tr></thead>
<tbody>${rows}</tbody>
</table>
<div class="note">
<strong>สำหรับ พขร.:</strong> กรุณานำเอกสารฉบับนี้มายื่นต่อเจ้าหน้าที่คลังเลือดโรงพยาบาลศูนย์ เพื่อขอรับเลือดตามรายการที่ได้รับอนุมัติ<br/>
<strong>หมายเหตุ:</strong> เอกสารฉบับนี้เป็นเอกสารประกอบการมารับเลือด ไม่ใช่ใบอนุมัติรายการใหม่
</div>
<div class="signatures">
<div><div class="line"></div>ผู้ขอรับเลือด / พขร.</div>
<div><div class="line"></div>เจ้าหน้าที่คลังเลือดโรงพยาบาลศูนย์</div>
</div>
<div class="print-note">พิมพ์จากระบบ CRHRBU</div>
</body>
</html>`);
    popup.document.close();
    popup.focus();
    setTimeout(() => popup.print(), 250);
  };

  const handleMyStockChange = (productCode, bg, val) => {
    const numVal = val === "" ? 0 : Math.max(0, parseInt(val, 10) || 0);
    setMyStockData((prev) => ({
      ...prev,
      [productCode]: {
        ...(prev[productCode] || { O: 0, A: 0, B: 0, AB: 0 }),
        [bg]: numVal,
      },
    }));
  };

  const saveUpdateStock = () => {
    if (!apiBaseUrl || !myHospitalId) return;

    // ส่งค่าที่แสดงใน modal ซึ่งถูก prefill จาก DB ล่าสุดแล้ว
    // จึงไม่มีกรณี "ช่องที่ไม่ได้แก้" ถูกตีความเป็น 0 จาก state ว่าง
    const payload = [];
    Object.keys(myStockData).forEach((productCode) => {
      const groups = myStockData[productCode] || {};
      ["O", "A", "B", "AB"].forEach((bloodGroup) => {
        const rawValue = groups[bloodGroup];
        const quantity =
          rawValue === "" || rawValue === null || rawValue === undefined
            ? 0
            : Math.max(0, Number(rawValue) || 0);

        payload.push({
          hospitalId: Number(myHospitalId),
          productType: productCode,
          bloodGroup,
          quantity,
        });
      });
    });

    fetch(`${apiBaseUrl}/api/BloodBank/inventory/update-quantity`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then((res) => {
        if (!res.ok)
          throw new Error("บันทึกข้อมูลไม่สำเร็จ (Error " + res.status + ")");
        return res.json();
      })
      .then(() => {
        showToast("💾 บันทึกยอดคลังเลือดสำเร็จ!");
        setIsUpdateStockModalOpen(false);
        setForceUpdateTick((p) => p + 1);
        if (typeof onRefreshHospitals === "function") onRefreshHospitals();
      })
      .catch((err) => showToast(`❌ ข้อผิดพลาด: ${err.message}`));
  };

  const openMinStockEditor = async () => {
    let latestSummaries = stockSummaries;

    try {
      if (apiBaseUrl) {
        const res = await fetch(`${apiBaseUrl}/api/BloodBank/stock/summary`);
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data)) {
            latestSummaries = data;
            setStockSummaries(data);
          }
        }
      }
    } catch (err) {
      console.error("Fetch latest Min Stock Error:", err);
    }

    // Build one editable row per Hospital + ProductCode.
    // The API returns MinStock as:
    // {
    //   PRC: { O, A, B, AB, LimitO, LimitA, LimitB, LimitAb },
    //   FFP: { ... },
    //   PC:  { ... }
    // }
    // The modal/save endpoint expects flat fields (MinO/LimitO/...).
    const productCodes =
      Array.isArray(allProducts) && allProducts.length > 0
        ? allProducts
        : ["PRC", "FFP", "PC"];

    const defaultData = [];

    hospitals.forEach((h) => {
      const hId = h.hospitalId || h.HospitalId || h.id;
      const summary = latestSummaries.find(
        (s) => Number(s.hospitalId || s.HospitalId) === Number(hId),
      );

      const minStockObj =
        summary?.minStock ||
        summary?.MinStock ||
        h.minStock ||
        h.MinStock ||
        {};

      productCodes.forEach((product) => {
        const productCode = String(product || "").trim().toUpperCase();
        if (!productCode) return;

        const raw =
          minStockObj?.[productCode] ||
          minStockObj?.[productCode.toLowerCase()] ||
          {};

        defaultData.push({
          hospitalId: Number(hId),
          hospitalName: h.hospitalName || h.name || h.HospitalName || "-",
          productCode,
          minO: Number(raw?.O ?? raw?.o ?? raw?.MinO ?? raw?.minO ?? 0),
          limitO: Number(
            raw?.LimitO ?? raw?.limitO ?? raw?.LimitOValue ?? 0,
          ),
          minA: Number(raw?.A ?? raw?.a ?? raw?.MinA ?? raw?.minA ?? 0),
          limitA: Number(
            raw?.LimitA ?? raw?.limitA ?? raw?.LimitAValue ?? 0,
          ),
          minB: Number(raw?.B ?? raw?.b ?? raw?.MinB ?? raw?.minB ?? 0),
          limitB: Number(
            raw?.LimitB ?? raw?.limitB ?? raw?.LimitBValue ?? 0,
          ),
          minAb: Number(
            raw?.AB ?? raw?.Ab ?? raw?.ab ?? raw?.MinAb ?? raw?.minAb ?? 0,
          ),
          limitAb: Number(
            raw?.LimitAb ?? raw?.limitAb ?? raw?.LimitAB ?? raw?.limitAB ?? 0,
          ),
        });
      });
    });

    setEditingMinStocks(defaultData);
    setIsMinStockModalOpen(true);
  };
;

  const saveMinStock = () => {
    if (!apiBaseUrl) return;

    fetch(`${apiBaseUrl}/api/BloodBank/minstock/update`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(editingMinStocks),
    })
      .then((res) => {
        if (!res.ok) throw new Error("บันทึกเกณฑ์ขั้นต่ำไม่สำเร็จ");
        return res.json();
      })
      .then(() => {
        showToast("⚙️ บันทึกเกณฑ์ขั้นต่ำสำเร็จ!");
        setIsMinStockModalOpen(false);
        setForceUpdateTick((p) => p + 1);
        if (typeof onRefreshHospitals === "function") onRefreshHospitals();
      })
      .catch((err) => showToast(`❌ ข้อผิดพลาด: ${err.message}`));
  };

  const openUpdateStockModal = async () => {
    if (!apiBaseUrl || !myHospitalId) return;

    try {
      // ดึงยอดจาก DB ล่าสุดทุกครั้งที่เปิด Modal
      const res = await fetch(`${apiBaseUrl}/api/BloodBank/stock/summary`);
      if (!res.ok) throw new Error(`โหลดคลังเลือดไม่สำเร็จ (Error ${res.status})`);

      const summaries = await res.json();
      setStockSummaries(summaries);

      const summary = summaries.find(
        (s) => Number(s.hospitalId || s.HospitalId) === Number(myHospitalId),
      );

      const currentStockObj =
        summary?.currentStock ||
        summary?.CurrentStock ||
        {};

      const initialStock = {};

      allProducts.forEach((pName) => {
        const productKey = Object.keys(currentStockObj).find(
          (key) => key.toUpperCase() === String(pName).toUpperCase(),
        );

        const rawProduct = productKey ? currentStockObj[productKey] : {};

        // API ปัจจุบันจัด CurrentStock เป็น Product -> Source -> BloodGroup
        // รวมทุก Source ของโรงพยาบาลเพื่อให้ช่องใน Modal เป็นยอดจริงจาก DB
        const sourceEntries =
          rawProduct && typeof rawProduct === "object"
            ? Object.values(rawProduct)
            : [];

        const looksLikeBloodGroupMap =
          rawProduct &&
          typeof rawProduct === "object" &&
          ["O", "A", "B", "AB"].some((bg) =>
            Object.prototype.hasOwnProperty.call(rawProduct, bg),
          );

        const sourceMaps = looksLikeBloodGroupMap
          ? [rawProduct]
          : sourceEntries.filter(
              (v) => v && typeof v === "object" && !Array.isArray(v),
            );

        const total = { O: 0, A: 0, B: 0, AB: 0 };

        sourceMaps.forEach((src) => {
          ["O", "A", "B", "AB"].forEach((bg) => {
            const value =
              src[bg] ??
              src[bg.toLowerCase()] ??
              0;
            total[bg] += Math.max(0, Number(value) || 0);
          });
        });

        initialStock[pName] = total;
      });

      setMyStockData(initialStock);
      setIsUpdateStockModalOpen(true);
    } catch (err) {
      console.error("openUpdateStockModal error:", err);
      showToast(`❌ ไม่สามารถโหลดข้อมูลคลังล่าสุดได้: ${err.message}`);
    }
  };

  const filteredHospitals =
    hospitals?.filter((h) => {
      const hId = h.hospitalId || h.id || h.HospitalId;
      if ((h.hospitalType || h.type || h.HospitalType) === "HUB") return true;
      return (visibleHospitals || {})[hId] !== true;
    }) || [];

  const sortedPendingRequests = [...(requests || [])]
    .filter((r) => {
      const st = (r.status || r.Status || "").toLowerCase();

      return (
        st === "submitted" ||
        st === "pending" ||
        st === "acknowledged" ||
        st === "approved" ||
        st === "shipping" ||
        st === "outstanding" ||
        st === "rejected" ||
        st === "received" ||
        st === "completed" ||
        st === "expired" ||
        st === "cancelled"
      );
    })
    .sort((a, b) => {
      // ==========================================
      // 🚨 1. SORT BY URGENCY
      // ==========================================
      if (sortBy === "urgency") {
        const urgencyPriority = {
          EMERGENCY: 1,
          CRITICAL: 2,
          URGENT: 3,
          NORMAL: 4,
        };

        const urgencyA = (a.urgency || a.Urgency || "NORMAL").toUpperCase();

        const urgencyB = (b.urgency || b.Urgency || "NORMAL").toUpperCase();

        const priorityA = urgencyPriority[urgencyA] || 99;
        const priorityB = urgencyPriority[urgencyB] || 99;

        if (priorityA !== priorityB) {
          return priorityA - priorityB;
        }
      }

      // ==========================================
      // 🩸 2. SORT BY Hb
      // ==========================================
      if (sortBy === "hb") {
        const hbA = Number(a.hbLevel || a.HbLevel);
        const hbB = Number(b.hbLevel || b.HbLevel);

        // ไม่มี Hb ให้อยู่ท้าย
        const valueA = Number.isFinite(hbA) ? hbA : Infinity;
        const valueB = Number.isFinite(hbB) ? hbB : Infinity;

        if (valueA !== valueB) {
          return valueA - valueB;
        }
      }

      // ==========================================
      // ⏱️ 3. FIFO
      // ==========================================
      if (sortBy === "time") {
        const dateA = new Date(
          a.createdAt ||
            a.CreatedAt ||
            a.requestedAt ||
            a.RequestedAt ||
            a.requestDate ||
            a.RequestDate ||
            a.createdDate ||
            a.CreatedDate,
        ).getTime();

        const dateB = new Date(
          b.createdAt ||
            b.CreatedAt ||
            b.requestedAt ||
            b.RequestedAt ||
            b.requestDate ||
            b.RequestDate ||
            b.createdDate ||
            b.CreatedDate,
        ).getTime();

        if (Number.isFinite(dateA) && Number.isFinite(dateB)) {
          return dateA - dateB;
        }

        // fallback กรณีไม่มีวันที่
        return Number(a.id || a.Id || 0) - Number(b.id || b.Id || 0);
      }

      // ==========================================
      // Default tie-breaker
      // ==========================================
      const idA = Number(a.id || a.Id || 0);
      const idB = Number(b.id || b.Id || 0);

      return idA - idB;
    });

  const totalRequestsCount = requests ? requests.length : 0;

  const trackingUnitsCount = historyLogistics.reduce((total, item) => {
    const status = (item.status || item.Status || "").toLowerCase();
    const allowedStatuses = [
      "approved",
      "shipping",
      "dispensed",
      "received",
      "completed",
    ];
    if (!allowedStatuses.includes(status)) return total;

    const approvedQty = Number(
      item.approvedQuantity || item.ApprovedQuantity || 0,
    );
    if (approvedQty > 0) return total + approvedQty;

    const bags = item.bagNumbers || item.BagNumbers;
    if (Array.isArray(bags) && bags.length > 0) return total + bags.length;

    const units =
      item.bloodUnitHistories ||
      item.BloodUnitHistories ||
      item.dispensedUnits ||
      item.DispensedUnits ||
      item.bloodUnits ||
      item.BloodUnits;
    if (Array.isArray(units) && units.length > 0) return total + units.length;

    return total + (Number(item.amount || item.Amount) || 1);
  }, 0);

  const getAmountFromReq = (r) => {
    return (
      Number(r.amount) ||
      Number(r.Amount) ||
      Number(r.quantity) ||
      Number(r.Quantity) ||
      Number(r.totalUnits) ||
      Number(r.TotalUnits) ||
      1
    );
  };

  const handleRejectRequest = (requestId, reason) => {
    fetch(`${apiBaseUrl}/api/BloodBank/requests/reject/${requestId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: reason }),
    }).then(() => {
      showToast("🛑 ปฏิเสธคำขอและแจ้งสาเหตุเรียบร้อย");
      if (soundEnabled) playNotificationSound("alert");
      setIsRejectModalOpen(false);
      setForceUpdateTick((prev) => prev + 1);
      if (typeof onRefreshHospitals === "function") onRefreshHospitals();
    });
  };

  const handleCommunityCancelRequest = (requestId, reason) => {
    fetch(`${apiBaseUrl}/api/BloodBank/requests/cancel/${requestId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: reason }),
    })
      .then((res) => {
        if (!res.ok)
          return res.text().then((t) => {
            throw new Error(t);
          });
        return res.json();
      })
      .then((data) => {
        showToast(
          data.message ||
            "❌ ยกเลิกคำขอเรียบร้อยแล้ว (ระบบได้บันทึก Audit Log และส่ง Notification ไปยัง HUB สำเร็จ)",
        );
        if (soundEnabled) playNotificationSound("alert");
        setIsCommunityCancelModalOpen(false);
        setForceUpdateTick((prev) => prev + 1);
        if (typeof onRefreshHospitals === "function") onRefreshHospitals();
      })
      .catch((err) =>
        showToast(`❌ เกิดข้อผิดพลาดในการยกเลิก: ${err.message}`),
      );
  };

  const openApproveModal = (req, mode = "normal") => {
    setSelectedRequest(req);
    setApproveMode(mode);
    setScannedBags([]);
    setCurrentBagInput("");

    const requestAmount = Number(
      req.amount || req.Amount || req.quantity || req.Quantity || 1,
    );
    const outstandingAmount = Number(
      req.outstandingQuantity ??
        req.OutstandingQuantity ??
        Math.max(
          0,
          requestAmount -
            Number(req.approvedQuantity ?? req.ApprovedQuantity ?? 0),
        ),
    );

    setApprovedQtyInput(
      mode === "outstanding"
        ? Math.max(1, outstandingAmount)
        : requestAmount,
    );
    setOutstandingRemark("");

    setIsApproveModalOpen(true);
  };

  const openDonorDetailModal = (donorsList) => {
    setDonorModalData(donorsList || []);
    setIsDonorDetailModalOpen(true);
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

  const unreadMessageCount = unreadNotificationCount;

  const handleOpenNotification = async (notification) => {
    const notificationId = notification?.id ?? notification?.Id;
    const requestId = notification?.referenceId ?? notification?.ReferenceId;

    if (!notification?.isRead && !notification?.IsRead && notificationId) {
      try {
        await fetch(
          `${apiBaseUrl}/api/BloodBank/notifications/read/${notificationId}`,
          { method: "PUT" },
        );
      } catch (err) {
        console.error("Error marking notification as read:", err);
      }
    }

    if (notificationId) {
      setNotifications((prev) =>
        prev.map((item) => {
          const itemId = item?.id ?? item?.Id;
          return itemId === notificationId
            ? { ...item, isRead: true, IsRead: true }
            : item;
        }),
      );
      setUnreadNotificationCount((prev) => Math.max(0, prev - (notification?.isRead || notification?.IsRead ? 0 : 1)));
    }

    if (requestId) {
      const matchedRequest = sortedPendingRequests.find(
        (req) => Number(req.id ?? req.Id) === Number(requestId),
      );
      if (matchedRequest) {
        setSelectedMessageItem(matchedRequest);
      }
    }
  };

  return (
    <div className="tab-core">
      <SummaryCards
        requests={requests}
        totalRequestsCount={totalRequestsCount}
        trackingUnitsCount={trackingUnitsCount}
        onScrollToSection={scrollToSection}
      />

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "20px",
          gap: "20px",
          flexWrap: "wrap",
        }}
      >
        <h2
          style={{
            margin: 0,
            fontSize: "16px",
            color: "#1e293b",
            fontWeight: "bold",
          }}
        >
          🩸 ปริมาณโลหิตสำรองรวมสะสม เครือข่ายจังหวัดเชียงราย
        </h2>
        <div
          style={{
            display: "flex",
            gap: "12px",
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          {/* 🔊 ปุ่มเปิด-ปิดเสียงแจ้งเตือน */}
          <button
            type="button"
            onClick={() => {
              const nextState = !soundEnabled;
              setSoundEnabled(nextState);
              if (nextState) playNotificationSound("approved");
            }}
            style={{
              padding: "10px 14px",
              fontSize: "13px",
              background: soundEnabled ? "#dcfce7" : "#fee2e2",
              color: soundEnabled ? "#15803d" : "#b91c1c",
              border: soundEnabled ? "1px solid #86efac" : "1px solid #fca5a5",
              borderRadius: "8px",
              cursor: "pointer",
              fontWeight: "bold",
              display: "flex",
              alignItems: "center",
              gap: "6px",
            }}
            title={soundEnabled ? "ปิดเสียงแจ้งเตือน" : "เปิดเสียงแจ้งเตือน"}
          >
            {soundEnabled ? "🔔 เปิดเสียงเตือน" : "🔕 ปิดเสียงเตือน"}
          </button>

          <button
            onClick={openUpdateStockModal}
            style={{
              padding: "10px 18px",
              fontSize: "13px",
              background: "#2563eb",
              borderRadius: "8px",
              color: "#fff",
              border: "none",
              cursor: "pointer",
              fontWeight: "bold",
              boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
            }}
          >
            📝 อัปเดตคลังเลือดของฉัน
          </button>
          {user?.role === "HUB_ADMIN" && (
            <button
              onClick={openMinStockEditor}
              style={{
                padding: "10px 18px",
                fontSize: "13px",
                background: "#dc2626",
                borderRadius: "8px",
                color: "#fff",
                border: "none",
                cursor: "pointer",
                fontWeight: "bold",
                boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
              }}
            >
              ⚙️ ตั้งค่าเกณฑ์ขั้นต่ำ (Min Stock)
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setForceUpdateTick((p) => p + 1);
              if (typeof onRefreshHospitals === "function") {
                onRefreshHospitals();
              }
              showToast("🔄 กำลังรีเฟรชข้อมูลล่าสุด...");
            }}
            style={{
              padding: "10px 18px",
              fontSize: "13px",
              background: "#0f766e",
              borderRadius: "8px",
              color: "#fff",
              border: "none",
              cursor: "pointer",
              fontWeight: "bold",
            }}
            title="ดึงข้อมูลล่าสุดจากฐานข้อมูล"
          >
            🔄 รีเฟรชข้อมูล
          </button>
          <button
            onClick={() => setIsModalOpen(true)}
            style={{
              padding: "10px 18px",
              fontSize: "13px",
              background: "#475569",
              borderRadius: "8px",
              color: "#fff",
              border: "none",
              cursor: "pointer",
              fontWeight: "500",
            }}
          >
            👁️ ตั้งค่ามุมมองแดชบอร์ด
          </button>
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(330px, 1fr))",
          gap: "20px",
        }}
      >
        {filteredHospitals.map((h) => {
          const hId = h.hospitalId || h.id || h.HospitalId;
          const summary = stockSummaries.find(
            (s) => Number(s.hospitalId || s.HospitalId) === Number(hId),
          );
          const currentStockObj =
            summary?.currentStock ||
            summary?.CurrentStock ||
            h.currentStock ||
            h.CurrentStock ||
            {};
          const minStockObj =
            summary?.minStock ||
            summary?.MinStock ||
            h.minStock ||
            h.MinStock ||
            {};

          const activeProductsToShow = allProducts.filter(
            (p) => (visibleProducts[hId] || {})[p] !== false,
          );

          return (
            <div
              key={hId}
              style={{
                background: "#fff",
                padding: "16px",
                borderRadius: "12px",
                border: "1px solid #e2e8f0",
                boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  marginBottom: "12px",
                }}
              >
                <strong style={{ fontSize: "14px", color: "#1e293b" }}>
                  {h.hospitalName || h.name || h.HospitalName}
                </strong>
                <span
                  style={{
                    padding: "2px 8px",
                    borderRadius: "4px",
                    fontSize: "10px",
                    fontWeight: "bold",
                    background:
                      (h.hospitalType || h.type || h.HospitalType) === "HUB"
                        ? "#fee2e2"
                        : "#e0f2fe",
                    color:
                      (h.hospitalType || h.type || h.HospitalType) === "HUB"
                        ? "#ef4444"
                        : "#0369a1",
                  }}
                >
                  {h.hospitalType || h.type || h.HospitalType}
                </span>
              </div>

              {activeProductsToShow.map((pName) => {
                const prodStock =
                  currentStockObj[pName] ||
                  currentStockObj[pName?.toLowerCase()] ||
                  {};
                const prodMin =
                  minStockObj[pName] || minStockObj[pName?.toLowerCase()] || {};

                // 🌟 ดึงรายชื่อแหล่งที่มาทั้งหมดแบบ Dynamic จากข้อมูลจริง (เช่น CENTER, RED_CROSS, UNIV_HOSPITAL ฯลฯ)
                const activeSources = Object.keys(prodStock);

                return (
                  <div
                    key={pName}
                    style={{
                      marginBottom: "12px",
                      paddingBottom: "10px",
                      borderBottom: "1px dashed #f1f5f9",
                    }}
                  >
                    <div
                      style={{
                        fontSize: "12px",
                        fontWeight: "bold",
                        color: "#475569",
                        marginBottom: "6px",
                      }}
                    >
                      🩸 {pName}
                    </div>

                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(4, 1fr)",
                        gap: "4px",
                      }}
                    >
                      {["O", "A", "B", "AB"].map((grp) => {
                        // คำนวณผลรวมทุก Source ของหมู่เลือดนี้อัตโนมัติ
                        let totalGrpAmt = 0;
                        activeSources.forEach((src) => {
                          const srcObj = prodStock[src] || {};
                          totalGrpAmt += Number(
                            srcObj[grp] || srcObj[grp?.toLowerCase()] || 0,
                          );
                        });

                        const key = grp.toLowerCase();
                        const camelCap = grp === "AB" ? "Ab" : grp;

                        const minAmt =
                          prodMin[`min_${key}`] ??
                          prodMin[`min${grp}`] ??
                          prodMin[`min${camelCap}`] ??
                          prodMin[`Min${camelCap}`] ??
                          prodMin[key] ??
                          prodMin[grp] ??
                          0;

                        const limitAmt =
                          prodMin[`limit_${key}`] ??
                          prodMin[`limit${grp}`] ??
                          prodMin[`limit${camelCap}`] ??
                          prodMin[`Limit${grp}`] ??
                          prodMin[`Limit${camelCap}`] ??
                          0;

                        let bgColor = "#f8fafc";
                        let textColor = "#0f172a";
                        if (minAmt > 0 || limitAmt > 0) {
                          if (totalGrpAmt <= minAmt) {
                            bgColor = "#fff5f5";
                            textColor = "#dc2626";
                          } else if (totalGrpAmt <= limitAmt) {
                            bgColor = "#fffbef";
                            textColor = "#b7791f";
                          } else {
                            bgColor = "#f0fdf4";
                            textColor = "#166534";
                          }
                        }

                        return (
                          <div
                            key={grp}
                            style={{
                              background: bgColor,
                              padding: "6px 4px",
                              borderRadius: "6px",
                              textAlign: "center",
                              border: "1px solid #e2e8f0",
                              display: "flex",
                              flexDirection: "column",
                              justifyContent: "space-between",
                            }}
                          >
                            <div
                              style={{
                                fontSize: "11px",
                                fontWeight: "bold",
                                color: textColor,
                              }}
                            >
                              {grp}: {totalGrpAmt}
                            </div>

                            {/* แสดงยอดย่อยแยกตามแหล่งที่มาแบบ Dynamic */}
                            <div
                              style={{
                                marginTop: "4px",
                                borderTop: "1px solid #e2e8f0",
                                paddingTop: "2px",
                                fontSize: "9px",
                                color: "#64748b",
                                textAlign: "left",
                              }}
                            >
                              {activeSources.length === 0 ? (
                                <div
                                  style={{
                                    textAlign: "center",
                                    color: "#94a3b8",
                                  }}
                                >
                                  -
                                </div>
                              ) : (
                                activeSources.map((srcKey) => {
                                  const srcObj = prodStock[srcKey] || {};
                                  const subAmt = Number(
                                    srcObj[grp] ||
                                      srcObj[grp?.toLowerCase()] ||
                                      0,
                                  );

                                  // ป้ายกำกับย่อสำหรับแต่ละ Source
                                  let label = srcKey;
                                  if (srcKey.toUpperCase() === "CENTER")
                                    label = "รพ.ศูนย์";
                                  else if (srcKey.toUpperCase() === "RED_CROSS")
                                    label = "กาชาด";
                                  else if (
                                    srcKey.toUpperCase() === "UNIV_HOSPITAL"
                                  )
                                    label = "มหาลัย";
                                  else if (
                                    srcKey.toUpperCase() === "PRIVATE_HOSPITAL"
                                  )
                                    label = "เอกชน";

                                  return (
                                    <div
                                      key={srcKey}
                                      style={{
                                        display: "flex",
                                        justifyContent: "space-between",
                                      }}
                                    >
                                      <span>{label}:</span>
                                      <span
                                        style={{
                                          fontWeight: "bold",
                                          color: "#334155",
                                        }}
                                      >
                                        {subAmt}
                                      </span>
                                    </div>
                                  );
                                })
                              )}
                            </div>

                            <div
                              style={{
                                fontSize: "8px",
                                color: "#94a3b8",
                                marginTop: "2px",
                              }}
                            >
                              M:{minAmt}|L:{limitAmt}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      <div ref={requestsTableRef} style={{ marginTop: "35px" }} />

      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "20px",
          marginBottom: "20px",
        }}
      >
        <div
          style={{
            background: "#ffffff",
            padding: "16px 20px",
            borderRadius: "12px",
            border: "1px solid #e2e8f0",
            boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "15px",
          }}
        >
          <div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "12px",
                flexWrap: "wrap",
              }}
            >
              <h2
                style={{
                  fontSize: "18px",
                  fontWeight: "bold",
                  color: "#0f172a",
                  margin: "0",
                }}
              >
                ศูนย์บริหารคำขอโลหิต
              </h2>
              <button
                type="button"
                onClick={() => setIsMessageCenterModalOpen(true)}
                style={{
                  padding: "6px 14px",
                  fontSize: "12px",
                  background: unreadMessageCount > 0 ? "#2563eb" : "#64748b",
                  color: "#fff",
                  border: "none",
                  borderRadius: "8px",
                  cursor: "pointer",
                  fontWeight: "bold",
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
                }}
              >
                📥 ข้อความ{" "}
                {unreadMessageCount > 0 ? `(${unreadMessageCount})` : ""}
              </button>
            </div>
            <div
              style={{ fontSize: "12px", color: "#64748b", marginTop: "4px" }}
            >
              📅 วันนี้{" "}
              {currentTime.toLocaleDateString("th-TH", {
                year: "numeric",
                month: "long",
                day: "numeric",
              })}{" "}
              | ⏰ เวลา {currentTime.toLocaleTimeString("th-TH")}
            </div>
          </div>
        </div>

        {isMessageCenterModalOpen && (
          <div style={overlayStyle}>
            <div
              style={{
                background: "#ffffff",
                borderRadius: "14px",
                width: "900px",
                maxWidth: "95vw",
                maxHeight: "85vh",
                display: "flex",
                flexDirection: "column",
                boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.15)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  padding: "16px 20px",
                  background: "#f8fafc",
                  borderBottom: "1px solid #e2e8f0",
                  fontWeight: "bold",
                  fontSize: "16px",
                  color: "#1e293b",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <span>
                  📥 Blood Message Center (ยังไม่เปิดอ่าน {unreadMessageCount}{" "}
                  ข้อความ)
                </span>
                <button
                  type="button"
                  onClick={() => setIsMessageCenterModalOpen(false)}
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

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "350px 1fr",
                  height: "500px",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    borderRight: "1px solid #e2e8f0",
                    overflowY: "auto",
                    background: "#fff",
                  }}
                >
                  {notifications.slice(0, 12).map((notification, idx) => {
                    const notificationId = notification?.id ?? notification?.Id ?? idx;
                    const isRead = Boolean(notification?.isRead ?? notification?.IsRead);
                    const title = notification?.title ?? notification?.Title ?? "แจ้งเตือน";
                    const message = notification?.message ?? notification?.Message ?? "";
                    const createdAt = notification?.createdAt ?? notification?.CreatedAt;
                    return (
                      <div
                        key={`notification-${notificationId}`}
                        onClick={() => handleOpenNotification(notification)}
                        style={{
                          padding: "11px 14px",
                          borderBottom: "1px solid #e2e8f0",
                          cursor: "pointer",
                          background: isRead ? "#fff" : "#eff6ff",
                          borderLeft: isRead ? "4px solid transparent" : "4px solid #2563eb",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            gap: "8px",
                            marginBottom: "3px",
                          }}
                        >
                          <span
                            style={{
                              fontSize: "12px",
                              fontWeight: isRead ? "600" : "800",
                              color: "#0f172a",
                            }}
                          >
                            {isRead ? "" : "🔵 "}{title}
                          </span>
                          {!isRead && (
                            <span
                              style={{
                                background: "#2563eb",
                                color: "#fff",
                                borderRadius: "999px",
                                padding: "2px 7px",
                                fontSize: "9px",
                                fontWeight: "800",
                              }}
                            >
                              NEW
                            </span>
                          )}
                        </div>
                        <div
                          style={{
                            fontSize: "11px",
                            color: "#475569",
                            lineHeight: 1.45,
                            display: "-webkit-box",
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: "vertical",
                            overflow: "hidden",
                          }}
                        >
                          {message}
                        </div>
                        {createdAt && (
                          <div style={{ fontSize: "9px", color: "#94a3b8", marginTop: "4px" }}>
                            {new Date(createdAt).toLocaleString("th-TH")}
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {notifications.length > 0 && (
                    <div
                      style={{
                        padding: "8px 14px",
                        background: "#f8fafc",
                        color: "#64748b",
                        fontSize: "10px",
                        fontWeight: "700",
                        borderBottom: "1px solid #e2e8f0",
                      }}
                    >
                      คำขอใน Inbox
                    </div>
                  )}

                  {sortedPendingRequests.slice(0, 20).map((req, idx) => {
                    const reqId = req.id || req.Id;
                    const isRead = readMessageIds.has(reqId);
                    const reqSt = (
                      req.status ||
                      req.Status ||
                      ""
                    ).toLowerCase();
                    const isSelected =
                      selectedMessageItem &&
                      (selectedMessageItem.id || selectedMessageItem.Id) ===
                        reqId;

                    let tagLabel = "NEW";
                    let tagBg = "#dcfce7";
                    let tagColor = "#15803d";

                    if (reqSt === "outstanding") {
                      tagLabel = "Outstanding";
                      tagBg = "#fff7ed";
                      tagColor = "#c2410c";
                    } else if (reqSt === "rejected" || reqSt === "cancelled") {
                      tagLabel = "Cancelled";
                      tagBg = "#fee2e2";
                      tagColor = "#b91c1c";
                    } else if (reqSt === "approved" || reqSt === "shipping") {
                      tagLabel = reqSt === "shipping" ? "Shipping" : "Approved";
                      tagBg = "#e0f2fe";
                      tagColor = "#0369a1";
                    } else if (reqSt === "received" || reqSt === "completed") {
                      tagLabel = "Received";
                      tagBg = "#f0fdf4";
                      tagColor = "#166534";
                    }

                    const hospName = getHospitalName(
                      req.requestingHospitalId || req.RequestingHospitalId,
                    );

                    return (
                      <div
                        key={idx}
                        onClick={async () => {
                          setSelectedMessageItem(req);

                          if (!readMessageIds.has(reqId)) {
                            setReadMessageIds((prev) =>
                              new Set(prev).add(reqId),
                            );
                            if (apiBaseUrl && uId) {
                              try {
                                await fetch(
                                  `${apiBaseUrl}/api/BloodBank/requests/mark-read`,
                                  {
                                    method: "POST",
                                    headers: {
                                      "Content-Type": "application/json",
                                    },
                                    body: JSON.stringify({
                                      requestId: reqId,
                                      userId: Number(uId),
                                      hospitalId: Number(myHospitalId),
                                    }),
                                  },
                                );
                              } catch (err) {
                                console.error(
                                  "Error marking request as read:",
                                  err,
                                );
                              }
                            }
                          }
                        }}
                        style={{
                          padding: "12px 16px",
                          borderBottom: "1px solid #f1f5f9",
                          cursor: "pointer",
                          background: isSelected
                            ? "#eff6ff"
                            : isRead
                              ? "#fff"
                              : "#fafafa",
                          borderLeft: isSelected
                            ? "4px solid #2563eb"
                            : "4px solid transparent",
                          transition: "background 0.15s ease",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            marginBottom: "4px",
                          }}
                        >
                          <span
                            style={{
                              background: tagBg,
                              color: tagColor,
                              padding: "2px 6px",
                              borderRadius: "4px",
                              fontSize: "9px",
                              fontWeight: "bold",
                            }}
                          >
                            {tagLabel}
                          </span>
                          <span style={{ fontSize: "10px", color: "#94a3b8" }}>
                            #{reqId}
                          </span>
                        </div>
                        <div
                          style={{
                            fontWeight: isRead ? "500" : "bold",
                            fontSize: "13px",
                            color: "#0f172a",
                            marginBottom: "2px",
                          }}
                        >
                          {hospName}
                        </div>
                        <div
                          style={{
                            fontSize: "12px",
                            color: "#475569",
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                        >
                          {req.patientName ||
                            req.PatientName ||
                            "ขอเติมคลังสำรอง"}{" "}
                          - ขอ {getAmountFromReq(req)} ถุง (
                          {req.productCode || req.ProductCode || "PRC"})
                        </div>
                      </div>
                    );
                  })}
                  {sortedPendingRequests.length === 0 && (
                    <div
                      style={{
                        padding: "30px",
                        textAlign: "center",
                        color: "#94a3b8",
                        fontSize: "12px",
                      }}
                    >
                      ไม่มีข้อความใน Inbox
                    </div>
                  )}
                </div>

                <div
                  style={{
                    padding: "20px",
                    overflowY: "auto",
                    background: "#f8fafc",
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "space-between",
                  }}
                >
                  {selectedMessageItem ? (
                    <div>
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          borderBottom: "1px solid #e2e8f0",
                          paddingBottom: "12px",
                          marginBottom: "15px",
                        }}
                      >
                        <div>
                          <h3
                            style={{
                              margin: "0 0 4px 0",
                              fontSize: "16px",
                              color: "#0f172a",
                            }}
                          >
                            รายละเอียดคำขอ #
                            {selectedMessageItem.id || selectedMessageItem.Id}
                          </h3>
                          <span style={{ fontSize: "12px", color: "#64748b" }}>
                            สถานะปัจจุบัน:{" "}
                            <strong style={{ color: "#0284c7" }}>
                              {selectedMessageItem.status ||
                                selectedMessageItem.Status}
                            </strong>
                          </span>
                        </div>
                        <StatusChip
                          status={
                            selectedMessageItem.status ||
                            selectedMessageItem.Status
                          }
                          deadlineStr={
                            selectedMessageItem.pickupDeadline ||
                            selectedMessageItem.PickupDeadline
                          }
                          approvedDateStr={
                            selectedMessageItem.approvedDate ||
                            selectedMessageItem.ApprovedDate ||
                            selectedMessageItem.approvedAt
                          }
                        />
                      </div>

                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "1fr 1fr",
                          gap: "10px",
                          fontSize: "13px",
                          color: "#334155",
                          marginBottom: "15px",
                        }}
                      >
                        <div>
                          <strong>Patient:</strong>{" "}
                          {selectedMessageItem.patientName ||
                            selectedMessageItem.PatientName ||
                            "สำรองคลัง"}
                        </div>
                        <div>
                          <strong>Diagnosis:</strong>{" "}
                          {selectedMessageItem.diagnosis ||
                            selectedMessageItem.Diagnosis ||
                            "-"}
                        </div>
                        <div>
                          <strong>Blood Group:</strong>{" "}
                          {selectedMessageItem.bloodType ||
                            selectedMessageItem.BloodType ||
                            "-"}
                        </div>
                        <div>
                          <strong>Product:</strong>{" "}
                          {selectedMessageItem.productCode ||
                            selectedMessageItem.ProductCode ||
                            "-"}{" "}
                          ({getAmountFromReq(selectedMessageItem)} ถุง)
                        </div>
                        <div>
                          <strong>Donor:</strong>{" "}
                          {(
                            selectedMessageItem.donors ||
                            selectedMessageItem.Donors ||
                            []
                          ).length > 0
                            ? "มีญาติบริจาค"
                            : "-"}
                        </div>
                        <div>
                          <strong>Remark:</strong>{" "}
                          {selectedMessageItem.outstandingRemark ||
                            selectedMessageItem.OutstandingRemark ||
                            selectedMessageItem.requestReason ||
                            "-"}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        height: "100%",
                        color: "#94a3b8",
                        fontSize: "13px",
                      }}
                    >
                      👈 คลิกเลือกข้อความจากรายการด้านซ้ายเพื่อดูรายละเอียด
                    </div>
                  )}

                  <div
                    style={{
                      display: "flex",
                      gap: "10px",
                      borderTop: "1px solid #e2e8f0",
                      paddingTop: "12px",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <button
                      onClick={() => {
                        if (selectedMessageItem) {
                          setReadMessageIds((prev) =>
                            new Set(prev).add(
                              selectedMessageItem.id || selectedMessageItem.Id,
                            ),
                          );
                        }
                        setSelectedMessageItem(null);
                      }}
                      style={{
                        height: "36px",
                        padding: "0 14px",
                        background: "#f1f5f9",
                        color: "#475569",
                        border: "1px solid #cbd5e1",
                        borderRadius: "6px",
                        fontWeight: "bold",
                        cursor: "pointer",
                        fontSize: "12px",
                      }}
                    >
                      ทำเครื่องหมายว่าอ่านแล้ว / ปิด
                    </button>

                    {selectedMessageItem && user?.role === "HUB_ADMIN" && (
                      <div style={{ display: "flex", gap: "10px" }}>
                        <button
                          onClick={() => {
                            setReadMessageIds((prev) =>
                              new Set(prev).add(
                                selectedMessageItem.id ||
                                  selectedMessageItem.Id,
                              ),
                            );
                            setIsMessageCenterModalOpen(false);
                            openApproveModal(selectedMessageItem);
                          }}
                          style={{
                            height: "36px",
                            padding: "0 16px",
                            background: "#10b981",
                            color: "#fff",
                            border: "none",
                            borderRadius: "6px",
                            fontWeight: "bold",
                            cursor: "pointer",
                            fontSize: "12px",
                          }}
                        >
                          Approve / จ่ายโลหิต
                        </button>
                        <button
                          onClick={() => {
                            setReadMessageIds((prev) =>
                              new Set(prev).add(
                                selectedMessageItem.id ||
                                  selectedMessageItem.Id,
                              ),
                            );
                            setIsMessageCenterModalOpen(false);
                            setSelectedRejectReqId(
                              selectedMessageItem.id || selectedMessageItem.Id,
                            );
                            setRejectReasonInput("");
                            setIsRejectModalOpen(true);
                          }}
                          style={{
                            height: "36px",
                            padding: "0 16px",
                            background: "#ef4444",
                            color: "#fff",
                            border: "none",
                            borderRadius: "6px",
                            fontWeight: "bold",
                            cursor: "pointer",
                            fontSize: "12px",
                          }}
                        >
                          Reject / ปฏิเสธ
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        <div
          style={{
            background: "#ffffff",
            padding: "14px 18px",
            borderRadius: "12px",
            border: "1px solid #e2e8f0",
            boxShadow: "0 1px 3px rgba(0, 0, 0, 0.04)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            flexWrap: "wrap",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "10px",
              flexWrap: "wrap",
              flex: 1,
            }}
          >
            <button
              type="button"
              onClick={() => {
                setSearchPatient("");
                setFilterHospital("all");
                setFilterStatus("all");
                setOnlyHasDonor(false);
                setOnlyEmergency(false);
                setCurrentPage(1);
              }}
              style={{
                padding: "8px 12px",
                borderRadius: "8px",
                fontSize: "11px",
                fontWeight: "600",
                cursor: "pointer",
                border: "1px solid #cbd5e1",
                background: "#f1f5f9",
                color: "#475569",
              }}
            >
              ❌ Clear Filter
            </button>

            <input
              type="text"
              placeholder="🔍 ค้นหาผู้ป่วย..."
              value={searchPatient}
              onChange={(e) => setSearchPatient(e.target.value)}
              style={{
                padding: "8px 12px",
                borderRadius: "8px",
                border: "1px solid #cbd5e1",
                fontSize: "13px",
                width: "180px",
                outline: "none",
                backgroundColor: "#f8fafc",
              }}
            />

            <select
              value={filterHospital}
              onChange={(e) => setFilterHospital(e.target.value)}
              style={{
                padding: "8px 12px",
                borderRadius: "8px",
                fontSize: "13px",
                border: "1px solid #cbd5e1",
                backgroundColor: "#f8fafc",
                color: "#334155",
                fontWeight: "500",
                cursor: "pointer",
                outline: "none",
              }}
            >
              <option value="all">🏥 รพ. ทั้งหมด</option>
              {hospitals.map((h) => {
                const hId = h.hospitalId || h.id || h.HospitalId;
                const hName = h.name || h.hospitalName || h.HospitalName;
                return (
                  <option key={hId} value={hId}>
                    {hName}
                  </option>
                );
              })}
            </select>

            <select
              value={filterStatus}
              onChange={(e) => {
                setFilterStatus(e.target.value);
                setCurrentPage(1);
              }}
              style={{
                padding: "8px 12px",
                borderRadius: "8px",
                fontSize: "13px",
                border: "1px solid #cbd5e1",
                backgroundColor: "#f8fafc",
                color: "#334155",
                fontWeight: "600",
                cursor: "pointer",
                outline: "none",
              }}
            >
              <option value="all">📋 สถานะ: ทั้งหมด</option>
              <option value="pending">⏳ รอจ่าย</option>
              <option value="approved">✅ อนุมัติแล้ว</option>
              <option value="shipping">🚚 กำลังขนส่ง</option>
              <option value="rejected">❌ ปฏิเสธ</option>
              <option value="outstanding">⚠️ ค้างจ่าย</option>
              <option value="expired">⌛ หมดอายุ (Expired)</option>
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              style={{
                padding: "8px 12px",
                borderRadius: "8px",
                border: "1px solid #cbd5e1",
                background: "#f8fafc",
                fontWeight: "600",
                color: "#334155",
                cursor: "pointer",
              }}
            >
              <option value="urgency">🚨 ความเร่งด่วน</option>
              <option value="time">⏱️ FIFO</option>
              <option value="hb">🩸 Hb วิกฤต</option>
            </select>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              flexWrap: "wrap",
            }}
          >
            <button
              type="button"
              onClick={() => {
                setOnlyHasDonor(!onlyHasDonor);
                setCurrentPage(1);
              }}
              style={{
                padding: "8px 14px",
                borderRadius: "20px",
                fontSize: "12px",
                fontWeight: "600",
                cursor: "pointer",
                border: onlyHasDonor
                  ? "1px solid #2563eb"
                  : "1px solid #cbd5e1",
                background: onlyHasDonor ? "#eff6ff" : "#ffffff",
                color: onlyHasDonor ? "#1d4ed8" : "#64748b",
              }}
            >
              👨 ญาติบริจาค {onlyHasDonor && "✓"}
            </button>

            <button
              type="button"
              onClick={() => {
                setOnlyEmergency(!onlyEmergency);
                setCurrentPage(1);
              }}
              style={{
                padding: "8px 14px",
                borderRadius: "20px",
                fontSize: "12px",
                fontWeight: "600",
                cursor: "pointer",
                border: onlyEmergency
                  ? "1px solid #dc2626"
                  : "1px solid #cbd5e1",
                background: onlyEmergency ? "#fff5f5" : "#ffffff",
                color: onlyEmergency ? "#b91c1c" : "#64748b",
              }}
            >
              🚨 ด่วนมาก {onlyEmergency && "✓"}
            </button>
          </div>
        </div>

        {(() => {
          const filteredRequests = sortedPendingRequests.filter((req) => {
            const hId = req.requestingHospitalId || req.RequestingHospitalId;
            const pName = (
              req.patientName ||
              req.PatientName ||
              ""
            ).toLowerCase();
            const reqStatus = (req.status || req.Status || "").toLowerCase();
            const reqDonors = req.donors || req.Donors || [];
            const hasDonor =
              req.hasDonor || req.HasDonor || reqDonors.length > 0;
            const reqUrgency = (req.urgency || req.Urgency || "").toUpperCase();

            if (
              filterHospital !== "all" &&
              String(hId) !== String(filterHospital)
            )
              return false;
            if (
              searchPatient.trim() !== "" &&
              !pName.includes(searchPatient.trim().toLowerCase())
            )
              return false;
            if (
              filterStatus === "pending" &&
              reqStatus !== "pending" &&
              reqStatus !== "submitted" &&
              reqStatus !== "acknowledged"
            )
              return false;
            if (filterStatus === "approved" && reqStatus !== "approved")
              return false;
            if (filterStatus === "shipping" && reqStatus !== "shipping")
              return false;
            if (filterStatus === "rejected" && reqStatus !== "rejected")
              return false;
            // ค้างจ่าย = ต้องมีการอนุมัติแล้วและยังมี OutstandingQuantity > 0
            const reqAmtForFilter = Number(
              req.amount || req.Amount || req.quantity || req.Quantity || 0
            );
            const approvedForFilter = Number(
              req.approvedQuantity ?? req.ApprovedQuantity ?? 0
            );
            const outstandingForFilter = Number(
              req.outstandingQuantity ??
                req.OutstandingQuantity ??
                (approvedForFilter > 0
                  ? Math.max(0, reqAmtForFilter - approvedForFilter)
                  : 0)
            );

            if (
              filterStatus === "outstanding" &&
              (approvedForFilter <= 0 || outstandingForFilter <= 0)
            )
              return false;

            if (filterStatus === "expired" && reqStatus !== "expired")
              return false;
            if (onlyHasDonor && !hasDonor) return false;
            if (
              onlyEmergency &&
              reqUrgency !== "EMERGENCY" &&
              reqUrgency !== "CRITICAL"
            )
              return false;

            return true;
          });

          const currentItems = filteredRequests.slice(
            (currentPage - 1) * itemsPerPage,
            currentPage * itemsPerPage,
          );
          const totalPages = Math.ceil(filteredRequests.length / itemsPerPage);

          return (
            <div
              style={{
                background: "#fff",
                borderRadius: "12px",
                border: "1px solid #e2e8f0",
                overflowX: "auto",
                boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
              }}
            >
              <table
                className="modern-white-table"
                style={{ width: "100%", borderCollapse: "collapse" }}
              >
                <thead>
                  <tr style={{ background: "#f8fafc" }}>
                    <th
                      style={{
                        padding: "14px 10px",
                        fontSize: "12px",
                        color: "#475569",
                        textAlign: "left",
                      }}
                    >
                      รหัส
                    </th>
                    <th
                      style={{
                        padding: "14px 10px",
                        fontSize: "12px",
                        color: "#475569",
                        textAlign: "left",
                      }}
                    >
                      🏥 ต้นทาง
                    </th>
                    <th
                      style={{
                        padding: "14px 10px",
                        fontSize: "12px",
                        color: "#475569",
                        textAlign: "left",
                      }}
                    >
                      ข้อมูลผู้ป่วย / วัตถุประสงค์
                    </th>
                    <th
                      style={{
                        padding: "14px 10px",
                        fontSize: "12px",
                        color: "#475569",
                        textAlign: "left",
                      }}
                    >
                      คำวินิจฉัย
                    </th>
                    <th
                      style={{
                        padding: "14px 10px",
                        fontSize: "12px",
                        color: "#475569",
                        textAlign: "left",
                      }}
                    >
                      Hb
                    </th>
                    <th
                      style={{
                        padding: "14px 10px",
                        fontSize: "12px",
                        color: "#475569",
                        textAlign: "center",
                      }}
                    >
                      หมู่เลือด
                    </th>
                    <th
                      style={{
                        padding: "14px 10px",
                        fontSize: "12px",
                        color: "#475569",
                        textAlign: "center",
                      }}
                    >
                      ผลิตภัณฑ์
                    </th>
                    <th
                      style={{
                        padding: "14px 10px",
                        fontSize: "12px",
                        color: "#475569",
                        textAlign: "center",
                      }}
                    >
                      จำนวน
                    </th>
                    <th
                      style={{
                        padding: "14px 10px",
                        fontSize: "12px",
                        color: "#475569",
                        textAlign: "center",
                      }}
                    >
                      👨‍👩‍👧‍👦 ญาติบริจาค
                    </th>
                    <th
                      style={{
                        padding: "14px 10px",
                        fontSize: "12px",
                        color: "#475569",
                        textAlign: "center",
                      }}
                    >
                      📊 สถานะ
                    </th>
                    <th
                      style={{
                        padding: "14px 10px",
                        fontSize: "12px",
                        color: "#475569",
                        textAlign: "center",
                      }}
                    >
                      การสั่งงาน
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {currentItems.map((req) => {
                    const reqHospId =
                      req.requestingHospitalId || req.RequestingHospitalId;
                    const hosp = hospitals.find(
                      (itemH) =>
                        (itemH.hospitalId || itemH.id || itemH.HospitalId) ==
                        reqHospId,
                    );
                    const reqStatus = (
                      req.status ||
                      req.Status ||
                      ""
                    ).toLowerCase();
                    const reqDonors = req.donors || req.Donors || [];
                    const isPendingState =
                      reqStatus === "pending" ||
                      reqStatus === "submitted" ||
                      reqStatus === "acknowledged";

                    const reqType = (
                      req.requestType ||
                      req.RequestType ||
                      "patient"
                    ).toLowerCase();
                    const isStock = reqType === "stock";

                    const allergy = req.allergyHistory || req.AllergyHistory;
                    const bType = (
                      req.bloodType ||
                      req.BloodType ||
                      ""
                    ).toUpperCase();

                    let bgBadgeStyle = {
                      background: "#fee2e2",
                      color: "#dc2626",
                    };
                    if (bType.includes("A") && !bType.includes("B"))
                      bgBadgeStyle = {
                        background: "#ffedd5",
                        color: "#c2410c",
                      };
                    else if (bType.includes("B") && !bType.includes("A"))
                      bgBadgeStyle = {
                        background: "#e0f2fe",
                        color: "#0369a1",
                      };
                    else if (bType.includes("AB"))
                      bgBadgeStyle = {
                        background: "#f3e8ff",
                        color: "#7e22ce",
                      };

                    const reqAmt = getAmountFromReq(req);
                    const appQty = Number(
                      req.approvedQuantity || req.ApprovedQuantity || reqAmt,
                    );
                    const reqOutstandingQty = Number(
                      req.outstandingQuantity ?? req.OutstandingQuantity ?? 0
                    );
                    const isOutstanding =
                      (reqStatus === "outstanding" ||
                        ((reqStatus === "approved" || reqStatus === "shipping") &&
                          appQty < reqAmt)) &&
                      appQty > 0 &&
                      reqOutstandingQty > 0;

                    let rowBgColor = "#fff";
                    if (
                      (req.urgency || req.Urgency) === "Emergency" &&
                      isPendingState
                    ) {
                      rowBgColor = "#fff5f5";
                    } else if (isOutstanding) {
                      rowBgColor = "#fff7ed";
                    }

                    const hType = (
                      hosp?.hospitalType ||
                      hosp?.type ||
                      hosp?.HospitalType ||
                      "Community"
                    ).toUpperCase();
                    let hTypeBadgeColor = {
                      bg: "#e0f2fe",
                      color: "#0369a1",
                      label: "Community",
                    };
                    if (hType === "HUB") {
                      hTypeBadgeColor = {
                        bg: "#fee2e2",
                        color: "#ef4444",
                        label: "Hub",
                      };
                    } else if (hType === "NODE") {
                      hTypeBadgeColor = {
                        bg: "#f3e8ff",
                        color: "#7e22ce",
                        label: "Node",
                      };
                    }

                    const isMyHospital =
                      Number(reqHospId) === Number(myHospitalId);

                    return (
                      <tr
                        key={req.id || req.Id}
                        style={{
                          background: rowBgColor,
                          cursor: "pointer",
                          transition: "background-color 0.15s ease",
                          borderBottom: "1px solid #f1f5f9",
                        }}
                        onMouseEnter={(e) =>
                          (e.currentTarget.style.backgroundColor = "#f8fbff")
                        }
                        onMouseLeave={(e) =>
                          (e.currentTarget.style.backgroundColor = rowBgColor)
                        }
                      >
                        <td
                          style={{
                            padding: "14px 10px",
                            fontSize: "12px",
                            fontWeight: "600",
                            color: "#64748b",
                          }}
                        >
                          #{req.id || req.Id}
                        </td>
                        <td style={{ padding: "14px 10px", fontSize: "13px" }}>
                          <div style={{ fontWeight: "bold", color: "#0f172a" }}>
                            {getHospitalName(reqHospId)}
                          </div>
                          <span
                            style={{
                              background: hTypeBadgeColor.bg,
                              color: hTypeBadgeColor.color,
                              padding: "1px 6px",
                              borderRadius: "4px",
                              fontSize: "9px",
                              fontWeight: "bold",
                              display: "inline-block",
                              marginTop: "2px",
                            }}
                          >
                            {hTypeBadgeColor.label}
                          </span>
                        </td>

                        <td style={{ padding: "14px 10px", fontSize: "13px" }}>
                          {isStock ? (
                            <div>
                              <span
                                style={{
                                  background: "#f3e8ff",
                                  color: "#6b21a8",
                                  padding: "2px 8px",
                                  borderRadius: "6px",
                                  fontSize: "11px",
                                  fontWeight: "bold",
                                  display: "inline-block",
                                  marginBottom: "2px",
                                }}
                              >
                                📦 ขอเติมคลังสำรอง
                              </span>
                              <div
                                style={{ fontSize: "11px", color: "#475569" }}
                              >
                                เหตุผล:{" "}
                                {req.requestReason || req.RequestReason || "-"}
                              </div>
                            </div>
                          ) : (
                            <div>
                              <div
                                style={{
                                  fontWeight: "bold",
                                  fontSize: "13px",
                                  color: "#1e293b",
                                  marginBottom: "2px",
                                }}
                              >
                                {req.patientName || req.PatientName}
                              </div>
                              {allergy && (
                                <div
                                  style={{
                                    fontSize: "10px",
                                    color: "#b45309",
                                    background: "#fef3c7",
                                    padding: "2px 6px",
                                    borderRadius: "4px",
                                    display: "inline-block",
                                  }}
                                >
                                  ⚠️ แพ้: {allergy}
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        <td
                          style={{
                            padding: "14px 10px",
                            fontSize: "12px",
                            color: "#475569",
                          }}
                        >
                          {isStock
                            ? `เหตุผล: ${req.requestReason || req.RequestReason || "-"}`
                            : req.diagnosis || req.Diagnosis || "-"}
                        </td>
                        <td
                          style={{
                            padding: "14px 10px",
                            fontSize: "12px",
                            color: "#475569",
                          }}
                        >
                          {isStock
                            ? "-"
                            : `${req.hbLevel || req.HbLevel || "-"} g/dL`}
                        </td>
                        <td
                          style={{ padding: "14px 10px", textAlign: "center" }}
                        >
                          <span
                            style={{
                              padding: "4px 10px",
                              borderRadius: "6px",
                              fontSize: "13px",
                              fontWeight: "bold",
                              ...bgBadgeStyle,
                              display: "inline-block",
                            }}
                          >
                            🩸 {bType || "-"}
                          </span>
                        </td>
                        <td
                          style={{
                            padding: "14px 10px",
                            fontSize: "12px",
                            fontWeight: "bold",
                            color: "#0284c7",
                            textAlign: "center",
                          }}
                        >
                          🩸 {req.productCode || req.ProductCode || "-"}
                        </td>

                        <td
                          style={{
                            padding: "14px 10px",
                            fontSize: "12px",
                            textAlign: "center",
                          }}
                        >
                          <strong>{reqAmt} ถุง</strong>
                          {isOutstanding && (
                            <div style={{ marginTop: "2px" }}>
                              <span
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActiveBottomTab("outstanding");
                                  const bottomSection =
                                    document.getElementById(
                                      "bottomTabsSection",
                                    );
                                  if (bottomSection) {
                                    bottomSection.scrollIntoView({
                                      behavior: "smooth",
                                    });
                                  }
                                }}
                                title="คลิกเพื่อสลับไปยังรายการค้างจ่าย"
                                style={{
                                  background: "#fff7ed",
                                  color: "#c2410c",
                                  border: "1px solid #fed7aa",
                                  padding: "1px 6px",
                                  borderRadius: "4px",
                                  fontSize: "9px",
                                  fontWeight: "bold",
                                  display: "inline-block",
                                  cursor: "pointer",
                                  boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
                                }}
                              >
                                ⚠ Outstanding {reqAmt - appQty}
                              </span>
                              {(req.outstandingRemark ||
                                req.OutstandingRemark) && (
                                <div
                                  style={{
                                    fontSize: "10px",
                                    color: "#475569",
                                    marginTop: "2px",
                                  }}
                                >
                                  หมายเหตุ:{" "}
                                  {req.outstandingRemark ||
                                    req.OutstandingRemark}
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        <td
                          style={{ padding: "14px 10px", textAlign: "center" }}
                        >
                          {reqDonors.length > 0 ? (
                            <button
                              type="button"
                              onClick={() => openDonorDetailModal(reqDonors)}
                              style={{
                                background: "#e0f2fe",
                                color: "#0369a1",
                                border: "1px solid #bae6fd",
                                borderRadius: "10px",
                                padding: "4px 10px",
                                fontSize: "11px",
                                fontWeight: "bold",
                                cursor: "pointer",
                                boxShadow: "0 1px 2px rgba(0,0,0,0.05)",
                              }}
                            >
                              👨‍👩‍👧‍👦 {reqDonors.length} คน
                            </button>
                          ) : (
                            <span
                              style={{ color: "#94a3b8", fontSize: "11px" }}
                            >
                              -
                            </span>
                          )}
                        </td>

                        <td
                          style={{ padding: "14px 10px", textAlign: "center" }}
                        >
                          <StatusChip
                            status={req.status || req.Status}
                            deadlineStr={
                              req.pickupDeadline ||
                              req.PickupDeadline ||
                              req.pickup_deadline
                            }
                            approvedDateStr={
                              req.approvedDate ||
                              req.ApprovedDate ||
                              req.approvedAt ||
                              req.ApprovedAt
                            }
                          />
                        </td>

                        <td
                          style={{
                            padding: "12px 8px",
                            textAlign: "center",
                            verticalAlign: "middle",
                          }}
                        >
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              gap: "6px",
                              flexWrap: "nowrap", // ป้องกันปุ่มเด้งลงบรรทัดใหม่
                            }}
                          >
                            {/* ปุ่ม Timeline ขนาดกะทัดรัด สไตล์เดียวกับระบบ */}
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenTimelineModal(req.id || req.Id)
                              }
                              style={{
                                height: "32px",
                                padding: "0 10px",
                                background: "#ffffff",
                                color: "#475569",
                                border: "1px solid #cbd5e1",
                                borderRadius: "6px",
                                cursor: "pointer",
                                fontSize: "11px",
                                fontWeight: "bold",
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "4px",
                                boxShadow: "0 1px 2px rgba(0,0,0,0.03)",
                                whiteSpace: "nowrap",
                              }}
                              title="ดูประวัติการดำเนินการ (Audit Timeline Logs)"
                            >
                              📜 Timeline
                            </button>

                            {user?.role === "HUB_ADMIN" && (
                              <>
                                {(reqStatus === "submitted" ||
                                  reqStatus === "pending") && (
                                  <button
                                    onClick={() => {
                                      const reqId = req.id || req.Id;
                                      fetch(
                                        `${apiBaseUrl}/api/BloodBank/requests/acknowledge/${reqId}?userId=${uId}`,
                                        { method: "PUT" },
                                      )
                                        .then((res) => {
                                          if (!res.ok)
                                            throw new Error(
                                              "ไม่สามารถรับทราบคำขอได้",
                                            );
                                          return res.json().catch(() => ({}));
                                        })
                                        .then(() => {
                                          showToast("📌 บันทึกรับทราบคำขอแล้ว");
                                          if (soundEnabled)
                                            playNotificationSound("approved");
                                          setForceUpdateTick((p) => p + 1);
                                          if (
                                            typeof onRefreshHospitals ===
                                            "function"
                                          )
                                            onRefreshHospitals();
                                        })
                                        .catch((err) =>
                                          showToast(
                                            err.message ||
                                              "❌ ไม่สามารถรับทราบคำขอได้",
                                          ),
                                        );
                                    }}
                                    style={{
                                      height: "32px",
                                      padding: "0 10px",
                                      background: "#0284c7",
                                      color: "#fff",
                                      border: "none",
                                      borderRadius: "6px",
                                      cursor: "pointer",
                                      fontSize: "11px",
                                      fontWeight: "bold",
                                      display: "inline-flex",
                                      alignItems: "center",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    รับทราบ
                                  </button>
                                )}

                                {reqStatus === "acknowledged" && (
                                  <button
                                    onClick={() => openApproveModal(req)}
                                    style={{
                                      height: "32px",
                                      padding: "0 10px",
                                      background: "#10b981",
                                      color: "#fff",
                                      border: "none",
                                      borderRadius: "6px",
                                      cursor: "pointer",
                                      fontSize: "11px",
                                      fontWeight: "bold",
                                      display: "inline-flex",
                                      alignItems: "center",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    จ่ายโลหิต
                                  </button>
                                )}

                                {reqStatus === "approved" && (
                                  <button
                                    onClick={() =>
                                      handleDispatchShipping(req.id || req.Id)
                                    }
                                    style={{
                                      height: "32px",
                                      padding: "0 10px",
                                      background: "#0284c7",
                                      color: "#fff",
                                      border: "none",
                                      borderRadius: "6px",
                                      cursor: "pointer",
                                      fontSize: "11px",
                                      fontWeight: "bold",
                                      display: "inline-flex",
                                      alignItems: "center",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    🚚 ส่งขนส่ง
                                  </button>
                                )}

                                {isPendingState && (
                                  <button
                                    onClick={() => {
                                      setSelectedRejectReqId(req.id || req.Id);
                                      setRejectReasonInput("");
                                      setIsRejectModalOpen(true);
                                    }}
                                    style={{
                                      height: "32px",
                                      padding: "0 10px",
                                      background: "#ef4444",
                                      color: "#fff",
                                      border: "none",
                                      borderRadius: "6px",
                                      cursor: "pointer",
                                      fontSize: "11px",
                                      fontWeight: "bold",
                                      display: "inline-flex",
                                      alignItems: "center",
                                      whiteSpace: "nowrap",
                                    }}
                                  >
                                    ปฏิเสธ
                                  </button>
                                )}
                              </>
                            )}

                            {user?.role !== "HUB_ADMIN" &&
                              Number(
                                req.requestingHospitalId ||
                                  req.RequestingHospitalId ||
                                  0,
                              ) === Number(myHospitalId) &&
                              (reqStatus === "approved" ||
                                reqStatus === "outstanding" ||
                                reqStatus === "shipping") &&
                              Number(
                                req.approvedQuantity ||
                                  req.ApprovedQuantity ||
                                  0,
                              ) > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    handlePrintBloodRequestForDriver(req)
                                  }
                                  style={{
                                    height: "32px",
                                    padding: "0 10px",
                                    background: "#fef3c7",
                                    color: "#92400e",
                                    border: "1px solid #fcd34d",
                                    borderRadius: "6px",
                                    cursor: "pointer",
                                    fontSize: "11px",
                                    fontWeight: "bold",
                                    display: "inline-flex",
                                    alignItems: "center",
                                    whiteSpace: "nowrap",
                                  }}
                                  title="พิมพ์ใบเบิกเลือดสำหรับ พขร."
                                >
                                  🖨️ ใบเบิก พขร.
                                </button>
                              )}

                            {user?.role !== "HUB_ADMIN" &&
                              isMyHospital &&
                              isPendingState && (
                                <button
                                  onClick={() => {
                                    setSelectedCancelReqId(req.id || req.Id);
                                    setSelectedCancelReasonOption("");
                                    setCommunityCancelReasonInput("");
                                    setIsCommunityCancelModalOpen(true);
                                  }}
                                  style={{
                                    height: "32px",
                                    padding: "0 10px",
                                    background: "#dc2626",
                                    color: "#fff",
                                    border: "none",
                                    borderRadius: "6px",
                                    cursor: "pointer",
                                    fontSize: "11px",
                                    fontWeight: "bold",
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "4px",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  🚫 ยกเลิกคำขอ
                                </button>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {totalPages > 0 && (
                <div
                  style={{
                    padding: "14px 20px",
                    background: "#f8fafc",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    borderTop: "1px solid #e2e8f0",
                    flexWrap: "wrap",
                    gap: "10px",
                  }}
                >
                  <div
                    style={{
                      fontSize: "12px",
                      color: "#475569",
                      fontWeight: "500",
                    }}
                  >
                    แสดง{" "}
                    <strong>
                      {Math.min(
                        (currentPage - 1) * itemsPerPage + 1,
                        filteredRequests.length,
                      )}
                    </strong>{" "}
                    ถึง{" "}
                    <strong>
                      {Math.min(
                        currentPage * itemsPerPage,
                        filteredRequests.length,
                      )}
                    </strong>{" "}
                    จาก <strong>{filteredRequests.length}</strong> รายการ
                  </div>

                  <div>
                    <button
                      disabled={currentPage === 1}
                      onClick={() => setCurrentPage((p) => p - 1)}
                      style={{
                        padding: "6px 14px",
                        marginRight: "8px",
                        borderRadius: "6px",
                        border: "1px solid #cbd5e1",
                        background: currentPage === 1 ? "#e2e8f0" : "#fff",
                        cursor: currentPage === 1 ? "not-allowed" : "pointer",
                        fontSize: "12px",
                      }}
                    >
                      ก่อนหน้า
                    </button>
                    <span
                      style={{
                        fontSize: "12px",
                        fontWeight: "bold",
                        color: "#475569",
                        marginRight: "8px",
                      }}
                    >
                      หน้า {currentPage} จาก {totalPages || 1}
                    </span>
                    <button
                      disabled={currentPage === totalPages || totalPages === 0}
                      onClick={() => setCurrentPage((p) => p + 1)}
                      style={{
                        padding: "6px 14px",
                        borderRadius: "6px",
                        border: "1px solid #cbd5e1",
                        background:
                          currentPage === totalPages || totalPages === 0
                            ? "#e2e8f0"
                            : "#fff",
                        cursor:
                          currentPage === totalPages || totalPages === 0
                            ? "not-allowed"
                            : "pointer",
                        fontSize: "12px",
                      }}
                    >
                      ถัดไป
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* สลับแท็บให้ Approved Tracking & Logistics ขึ้นมาอยู่อันดับแรก */}
      <div
        id="bottomTabsSection"
        style={{
          display: "flex",
          gap: "10px",
          marginTop: "40px",
          marginBottom: "15px",
          borderBottom: "2px solid #e2e8f0",
          paddingBottom: "10px",
          flexWrap: "wrap",
        }}
      >
        <button
          onClick={() => setActiveBottomTab("tracking")}
          style={{
            padding: "10px 18px",
            borderRadius: "8px",
            border: "none",
            background: activeBottomTab === "tracking" ? "#0284c7" : "#f1f5f9",
            color: activeBottomTab === "tracking" ? "#fff" : "#475569",
            fontWeight: "bold",
            fontSize: "13px",
            cursor: "pointer",
            boxShadow:
              activeBottomTab === "tracking"
                ? "0 2px 4px rgba(2, 132, 199, 0.2)"
                : "none",
          }}
        >
          🚚 Approved Tracking & Logistics
        </button>
        <button
          onClick={() => setActiveBottomTab("outstanding")}
          style={{
            padding: "10px 18px",
            borderRadius: "8px",
            border: "none",
            background:
              activeBottomTab === "outstanding" ? "#c2410c" : "#f1f5f9",
            color: activeBottomTab === "outstanding" ? "#fff" : "#475569",
            fontWeight: "bold",
            fontSize: "13px",
            cursor: "pointer",
            boxShadow:
              activeBottomTab === "outstanding"
                ? "0 2px 4px rgba(194, 65, 12, 0.2)"
                : "none",
          }}
        >
          ⚠️ รายการค้างจ่าย (Outstanding Section)
        </button>
        <button
          onClick={() => setActiveBottomTab("cancelled")}
          style={{
            padding: "10px 18px",
            borderRadius: "8px",
            border: "none",
            background: activeBottomTab === "cancelled" ? "#dc2626" : "#f1f5f9",
            color: activeBottomTab === "cancelled" ? "#fff" : "#475569",
            fontWeight: "bold",
            fontSize: "13px",
            cursor: "pointer",
            boxShadow:
              activeBottomTab === "cancelled"
                ? "0 2px 4px rgba(220, 38, 38, 0.2)"
                : "none",
          }}
        >
          ❌ Cancelled History (ประวัติการยกเลิก)
        </button>
      </div>

      {activeBottomTab === "tracking" && (
        <div>
          <div
            style={{
              display: "flex",
              gap: "10px",
              marginBottom: "15px",
              background: "#f8fafc",
              padding: "12px",
              borderRadius: "8px",
              border: "1px solid #e2e8f0",
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            <input
              type="text"
              placeholder="🔍 ค้นหาผู้ป่วย..."
              value={trackingSearch}
              onChange={(e) => setTrackingSearch(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: "6px",
                border: "1px solid #cbd5e1",
                fontSize: "12px",
                width: "160px",
              }}
            />
            <select
              value={trackingHospital}
              onChange={(e) => setTrackingHospital(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: "6px",
                border: "1px solid #cbd5e1",
                fontSize: "12px",
              }}
            >
              <option value="all">🏥 โรงพยาบาลทั้งหมด</option>
              {hospitals.map((h) => (
                <option
                  key={h.hospitalId || h.id || h.HospitalId}
                  value={h.hospitalId || h.id || h.HospitalId}
                >
                  {h.name || h.hospitalName || h.HospitalName}
                </option>
              ))}
            </select>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                fontSize: "12px",
                color: "#475569",
              }}
            >
              <span>📅 จาก:</span>
              <input
                type="date"
                value={trackingDateFrom}
                onChange={(e) => setTrackingDateFrom(e.target.value)}
                style={{
                  padding: "5px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                }}
              />
              <span>ถึง:</span>
              <input
                type="date"
                value={trackingDateTo}
                onChange={(e) => setTrackingDateTo(e.target.value)}
                style={{
                  padding: "5px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                }}
              />
            </div>
          </div>

          <div
            ref={trackingTableRef}
            style={{
              background: "#fff",
              border: "1px solid #e2e8f0",
              borderRadius: "10px",
              overflow: "hidden",
              marginBottom: "20px",
              boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
            }}
          >
            <table className="modern-white-table" style={{ width: "100%" }}>
              <thead>
                <tr style={{ background: "#f0fdf4" }}>
                  <th style={{ padding: "12px 8px", color: "#15803d" }}>
                    รหัสคำขอ
                  </th>
                  <th style={{ padding: "12px 8px", color: "#15803d" }}>
                    ข้อมูลผู้ป่วย / รพ.
                  </th>
                  <th style={{ padding: "12px 8px", color: "#15803d" }}>
                    จำนวนจัดส่งจริง
                  </th>
                  <th style={{ padding: "12px 8px", color: "#15803d" }}>
                    🚚 Logistics Tracking Timeline
                  </th>
                  <th style={{ padding: "12px 8px", color: "#15803d" }}>
                    ถุงเลือดที่จัดจ่าย
                  </th>
                </tr>
              </thead>
              <tbody>
                {historyLogistics
                  .filter((item) => {
                    const st = (item.status || item.Status || "").toLowerCase();
                    const allowedStatuses = [
                      "approved",
                      "shipping",
                      "dispensed",
                      "received",
                      "outstanding",
                      "completed",
                    ];
                    if (!allowedStatuses.includes(st)) return false;

                    const pName = (
                      item.patientName ||
                      item.PatientName ||
                      ""
                    ).toLowerCase();
                    const hId =
                      item.hospitalId ||
                      item.HospitalId ||
                      item.requestingHospitalId ||
                      item.RequestingHospitalId;

                    if (
                      trackingSearch.trim() !== "" &&
                      !pName.includes(trackingSearch.trim().toLowerCase())
                    )
                      return false;
                    if (
                      trackingHospital !== "all" &&
                      String(hId) !== String(trackingHospital)
                    )
                      return false;

                    return true;
                  })
                  .map((item, idx) => {
                    const st = (item.status || item.Status || "").toLowerCase();

                    const approvedQty = Number(
                      item.approvedQuantity || item.ApprovedQuantity || 0,
                    );
                    const outstandingQty = Number(
                      item.outstandingQuantity ?? item.OutstandingQuantity ?? 0,
                    );
                    const actualReceivedQty = Number(
                      item.receivedQuantity ||
                        item.ReceivedQuantity ||
                        item.dispensedQuantity ||
                        item.DispensedQuantity ||
                        0,
                    );
                    const bagsList = item.bagNumbers || item.BagNumbers || [];

                    const displayTrackingQty =
                      actualReceivedQty > 0
                        ? actualReceivedQty
                        : approvedQty > 0
                          ? approvedQty
                          : bagsList.length;

                    // Tracking ต้องยึดเหตุการณ์จริงจาก Timeline ไม่ใช่ Status ของ Request เพียงอย่างเดียว
                    // เพื่อไม่ให้ใบที่เพิ่ง Approved ถูกแสดงว่า Shipping/Received/Completed ทันที
                    const hasShippingHistory = Boolean(
                      item.shippingDate || item.ShippingDate,
                    );
                    const hasReceiveHistory = Boolean(
                      item.receivedDate || item.ReceivedDate,
                    );

                    let step = 1;
                    if (hasShippingHistory) {
                      step = 2;
                    }
                    if (hasReceiveHistory) {
                      step = 3;
                    }

                    const targetHospId =
                      item.hospitalId ||
                      item.HospitalId ||
                      item.requestingHospitalId ||
                      item.RequestingHospitalId;

                    return (
                      <tr
                        key={idx}
                        style={{ borderBottom: "1px solid #f1f5f9" }}
                      >
                        <td
                          style={{
                            padding: "14px 8px",
                            fontSize: "12px",
                            fontWeight: "bold",
                          }}
                        >
                          #{item.requestId || item.id || item.Id}
                        </td>
                        <td style={{ padding: "14px 8px", fontSize: "12px" }}>
                          <div style={{ fontWeight: "bold" }}>
                            {item.patientName ||
                              item.PatientName ||
                              "สำรองคลัง"}
                          </div>
                          <div
                            style={{
                              fontSize: "11px",
                              color: "#0369a1",
                              marginTop: "2px",
                            }}
                          >
                            🏥 {getHospitalName(targetHospId)}
                          </div>
                        </td>
                        <td
                          style={{
                            padding: "14px 8px",
                            fontSize: "12px",
                            fontWeight: "bold",
                            color: "#15803d",
                          }}
                        >
                          {displayTrackingQty} ถุง
                          {outstandingQty > 0 && (
                            <span
                              style={{
                                marginLeft: "8px",
                                padding: "3px 8px",
                                borderRadius: "999px",
                                background: "#fff7ed",
                                color: "#c2410c",
                                fontWeight: "bold",
                                fontSize: "11px",
                                display: "inline-block",
                                border: "1px solid #fed7aa",
                              }}
                            >
                              ⚠️ ค้างจ่าย {outstandingQty} ถุง
                            </span>
                          )}
                        </td>
                        <td style={{ padding: "14px 8px" }}>
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "8px",
                              fontSize: "11px",
                            }}
                          >
                            <span
                              style={{
                                color: step >= 1 ? "#15803d" : "#94a3b8",
                                fontWeight: step >= 1 ? "bold" : "normal",
                              }}
                            >
                              {step >= 1 ? "✅" : "⚪"} อนุมัติแล้ว
                            </span>
                            <span
                              style={{
                                color: step >= 2 ? "#15803d" : "#cbd5e1",
                              }}
                            >
                              ➔
                            </span>
                            <span
                              style={{
                                color:
                                  step >= 2
                                    ? step === 2
                                      ? "#0284c7"
                                      : "#15803d"
                                    : "#94a3b8",
                                fontWeight: step >= 2 ? "bold" : "normal",
                              }}
                            >
                              {step >= 2 ? (step === 2 ? "🚚" : "✅") : "⚪"}{" "}
                              กำลังขนส่ง
                            </span>
                            <span
                              style={{
                                color: step >= 3 ? "#15803d" : "#cbd5e1",
                              }}
                            >
                              ➔
                            </span>
                            <span
                              style={{
                                color: step >= 3 ? "#166534" : "#94a3b8",
                                fontWeight: step >= 3 ? "bold" : "normal",
                              }}
                            >
                              {step >= 3 ? "🏥" : "⚪"} รับเข้าคลังปลายทาง
                            </span>
                          </div>
                        </td>
                        <td
                          style={{
                            padding: "14px 8px",
                            fontSize: "11px",
                            fontFamily: "monospace",
                            color: "#2563eb",
                            fontWeight: "bold",
                          }}
                        >
                          {Array.isArray(bagsList) && bagsList.length > 0
                            ? bagsList.join(", ")
                            : item.bagNumber || item.BagNumber || "-"}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeBottomTab === "outstanding" && (
        <div>
          <div
            style={{
              display: "flex",
              gap: "10px",
              marginBottom: "15px",
              background: "#f8fafc",
              padding: "12px",
              borderRadius: "8px",
              border: "1px solid #e2e8f0",
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            <input
              type="text"
              placeholder="🔍 ค้นหาผู้ป่วย..."
              value={outstandingSearch}
              onChange={(e) => setOutstandingSearch(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: "6px",
                border: "1px solid #cbd5e1",
                fontSize: "12px",
                width: "160px",
              }}
            />
            <select
              value={outstandingHospital}
              onChange={(e) => setOutstandingHospital(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: "6px",
                border: "1px solid #cbd5e1",
                fontSize: "12px",
              }}
            >
              <option value="all">🏥 โรงพยาบาลทั้งหมด</option>
              {hospitals.map((h) => (
                <option
                  key={h.hospitalId || h.id || h.HospitalId}
                  value={h.hospitalId || h.id || h.HospitalId}
                >
                  {h.name || h.hospitalName || h.HospitalName}
                </option>
              ))}
            </select>
            <select
              value={outstandingProduct}
              onChange={(e) => setOutstandingProduct(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: "6px",
                border: "1px solid #cbd5e1",
                fontSize: "12px",
              }}
            >
              <option value="all">🩸 ผลิตภัณฑ์ทั้งหมด</option>
              {allProducts.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <select
              value={outstandingBloodGroup}
              onChange={(e) => setOutstandingBloodGroup(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: "6px",
                border: "1px solid #cbd5e1",
                fontSize: "12px",
              }}
            >
              <option value="all">🩸 หมู่เลือดทั้งหมด</option>
              <option value="O">O</option>
              <option value="A">A</option>
              <option value="B">B</option>
              <option value="AB">AB</option>
            </select>
          </div>

          <div
            style={{
              background: "#fff",
              border: "1px solid #fed7aa",
              borderRadius: "10px",
              overflow: "hidden",
              marginBottom: "30px",
              boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
            }}
          >
            <table className="modern-white-table" style={{ width: "100%" }}>
              <thead>
                <tr style={{ background: "#fff7ed" }}>
                  <th style={{ padding: "12px 8px", color: "#c2410c" }}>
                    รหัสคำขอ
                  </th>
                  <th style={{ padding: "12px 8px", color: "#c2410c" }}>
                    โรงพยาบาล
                  </th>
                  <th style={{ padding: "12px 8px", color: "#c2410c" }}>
                    ผู้ป่วย / ผลิตภัณฑ์
                  </th>
                  <th style={{ padding: "12px 8px", color: "#c2410c" }}>
                    หมู่เลือด
                  </th>
                  <th style={{ padding: "12px 8px", color: "#c2410c" }}>
                    จำนวนค้างจ่าย
                  </th>
                  <th style={{ padding: "12px 8px", color: "#c2410c" }}>
                    หมายเหตุการแลกเปลี่ยนเลือด
                  </th>
                  <th style={{ padding: "12px 8px", color: "#c2410c", textAlign: "center" }}>
                    การดำเนินการ
                  </th>
                </tr>
              </thead>
              <tbody>
                {sortedPendingRequests
                  .filter((r) => {
                    const outstandingQty = Number(
                      r.outstandingQuantity ?? r.OutstandingQuantity ?? 0,
                    );

                    const isOut = outstandingQty > 0;
                    if (!isOut) return false;

                    const pName = (
                      r.patientName ||
                      r.PatientName ||
                      ""
                    ).toLowerCase();
                    const hId =
                      r.requestingHospitalId || r.RequestingHospitalId;
                    const pCode = (
                      r.productCode ||
                      r.ProductCode ||
                      ""
                    ).toUpperCase();
                    const bGrp = (
                      r.bloodType ||
                      r.BloodType ||
                      ""
                    ).toUpperCase();

                    if (
                      outstandingSearch.trim() !== "" &&
                      !pName.includes(outstandingSearch.trim().toLowerCase())
                    )
                      return false;
                    if (
                      outstandingHospital !== "all" &&
                      String(hId) !== String(outstandingHospital)
                    )
                      return false;
                    if (
                      outstandingProduct !== "all" &&
                      pCode !== outstandingProduct
                    )
                      return false;
                    if (
                      outstandingBloodGroup !== "all" &&
                      !bGrp.includes(outstandingBloodGroup)
                    )
                      return false;

                    return true;
                  })
                  .map((item, idx) => {
                    const reqAmt = getAmountFromReq(item);
                    const approvedQty = Number(
                      item.approvedQuantity || item.ApprovedQuantity || 0,
                    );
                    const outstandingQty = Number(
                      item.outstandingQuantity ?? item.OutstandingQuantity ?? 0,
                    );

                    return (
                      <tr
                        key={idx}
                        style={{ borderBottom: "1px solid #f1f5f9" }}
                      >
                        <td style={{ padding: "12px 8px", fontSize: "12px" }}>
                          #{item.id || item.Id}
                        </td>
                        <td
                          style={{
                            padding: "12px 8px",
                            fontSize: "12px",
                            fontWeight: "bold",
                            color: "#0f172a",
                          }}
                        >
                          {getHospitalName(
                            item.requestingHospitalId ||
                              item.RequestingHospitalId,
                          )}
                        </td>
                        <td style={{ padding: "12px 8px", fontSize: "12px" }}>
                          {item.patientName || item.PatientName || "สำรองคลัง"}{" "}
                          ({item.productCode || item.ProductCode})
                        </td>
                        <td style={{ padding: "12px 8px", fontSize: "12px" }}>
                          {item.bloodType || item.BloodType || "-"}
                        </td>
                        <td style={{ padding: "12px 8px", fontSize: "12px" }}>
                          <div>
                            ขอทั้งหมด: <strong>{reqAmt} ถุง</strong>
                          </div>
                          <div>
                            จ่ายแล้ว: <strong>{approvedQty} ถุง</strong>
                          </div>
                          <div
                            style={{
                              color: "#c2410c",
                              fontWeight: "bold",
                              marginTop: "2px",
                            }}
                          >
                            ค้างจ่าย: 🔴 {outstandingQty} ถุง
                          </div>
                        </td>
                        <td
                          style={{
                            padding: "12px 8px",
                            fontSize: "12px",
                            color: "#475569",
                          }}
                        >
                          {item.outstandingRemark ||
                            item.OutstandingRemark ||
                            "ญาติบริจาคแลกเปลี่ยน"}
                        </td>
                        <td
                          style={{
                            padding: "12px 8px",
                            textAlign: "center",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {user?.role === "HUB_ADMIN" && (
                            <button
                              type="button"
                              onClick={() => openApproveModal(item, "outstanding")}
                              style={{
                                height: "32px",
                                padding: "0 10px",
                                background: "#10b981",
                                color: "#fff",
                                border: "none",
                                borderRadius: "6px",
                                cursor: "pointer",
                                fontSize: "11px",
                                fontWeight: "bold",
                              }}
                              title={`จ่ายเพิ่ม ${outstandingQty} ถุง`}
                            >
                              🩸 จ่ายเพิ่ม {outstandingQty}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeBottomTab === "cancelled" && (
        <div>
          <div
            style={{
              display: "flex",
              gap: "10px",
              marginBottom: "15px",
              background: "#f8fafc",
              padding: "12px",
              borderRadius: "8px",
              border: "1px solid #e2e8f0",
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            <select
              value={cancelHospital}
              onChange={(e) => setCancelHospital(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: "6px",
                border: "1px solid #cbd5e1",
                fontSize: "12px",
              }}
            >
              <option value="all">🏥 โรงพยาบาลทั้งหมด</option>
              {hospitals.map((h) => (
                <option
                  key={h.hospitalId || h.id || h.HospitalId}
                  value={h.hospitalId || h.id || h.HospitalId}
                >
                  {h.name || h.hospitalName || h.HospitalName}
                </option>
              ))}
            </select>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                fontSize: "12px",
                color: "#475569",
              }}
            >
              <span>📅 จาก:</span>
              <input
                type="date"
                value={cancelDateFrom}
                onChange={(e) => setCancelDateFrom(e.target.value)}
                style={{
                  padding: "5px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                }}
              />
              <span>ถึง:</span>
              <input
                type="date"
                value={cancelDateTo}
                onChange={(e) => setCancelDateTo(e.target.value)}
                style={{
                  padding: "5px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                }}
              />
            </div>
          </div>

          <div
            style={{
              background: "#fff",
              border: "1px solid #fecaca",
              borderRadius: "10px",
              overflow: "hidden",
              boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
            }}
          >
            <table className="modern-white-table" style={{ width: "100%" }}>
              <thead>
                <tr style={{ background: "#fef2f2" }}>
                  <th style={{ padding: "12px 8px", color: "#dc2626" }}>
                    รหัสคำขอ
                  </th>
                  <th style={{ padding: "12px 8px", color: "#dc2626" }}>
                    โรงพยาบาล
                  </th>
                  <th style={{ padding: "12px 8px", color: "#dc2626" }}>
                    ผู้ป่วย
                  </th>
                  <th style={{ padding: "12px 8px", color: "#dc2626" }}>
                    สาเหตุการยกเลิก / ปฏิเสธ
                  </th>
                </tr>
              </thead>
              <tbody>
                {requests
                  .filter((r) => {
                    const st = (r.status || r.Status || "").toLowerCase();
                    if (st !== "rejected" && st !== "cancelled") return false;
                    const hId =
                      r.requestingHospitalId || r.RequestingHospitalId;
                    if (
                      cancelHospital !== "all" &&
                      String(hId) !== String(cancelHospital)
                    )
                      return false;
                    return true;
                  })
                  .map((item, idx) => {
                    const actualReason =
                      item.rejectionReason ??
                      item.RejectionReason ??
                      item.cancelReason ??
                      item.CancelReason ??
                      item.rejectReason ??
                      item.RejectReason ??
                      "-";

                    return (
                      <tr
                        key={idx}
                        style={{ borderBottom: "1px solid #f1f5f9" }}
                      >
                        <td style={{ padding: "12px 8px", fontSize: "12px" }}>
                          #{item.id || item.Id}
                        </td>
                        <td
                          style={{
                            padding: "12px 8px",
                            fontSize: "12px",
                            fontWeight: "bold",
                            color: "#0f172a",
                          }}
                        >
                          {getHospitalName(
                            item.requestingHospitalId ||
                              item.RequestingHospitalId,
                          )}
                        </td>
                        <td style={{ padding: "12px 8px", fontSize: "12px" }}>
                          {item.patientName || item.PatientName || "สำรองคลัง"}
                        </td>
                        <td
                          style={{
                            padding: "12px 8px",
                            fontSize: "12px",
                            color: "#dc2626",
                            fontWeight: "bold",
                          }}
                        >
                          {actualReason}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Donor Detail Modal */}
      {isDonorDetailModalOpen && (
        <div style={overlayStyle}>
          <div
            style={{
              background: "#fff",
              padding: "25px",
              borderRadius: "14px",
              width: "550px",
              maxHeight: "80vh",
              overflowY: "auto",
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.15)",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                borderBottom: "1px solid #e2e8f0",
                paddingBottom: "12px",
                marginBottom: "15px",
              }}
            >
              <h3 style={{ margin: 0, color: "#0f172a", fontSize: "16px" }}>
                👨‍👩‍👧‍👦 ข้อมูลญาติผู้บริจาคโลหิตทดแทน
              </h3>
              <button
                type="button"
                onClick={() => setIsDonorDetailModalOpen(false)}
                style={{
                  background: "none",
                  border: "none",
                  fontSize: "20px",
                  cursor: "pointer",
                  color: "#64748b",
                }}
              >
                ✕
              </button>
            </div>
            <div
              style={{ display: "flex", flexDirection: "column", gap: "12px" }}
            >
              {donorModalData.map((donor, idx) => {
                const relName =
                  donor.relativeName ||
                  donor.RelativeName ||
                  donor.name ||
                  donor.Name ||
                  "ไม่ระบุชื่อ";
                const relationship =
                  donor.relationship || donor.Relationship || "-";
                const telephone =
                  donor.telephone ||
                  donor.Telephone ||
                  donor.phone ||
                  donor.Phone ||
                  "-";
                const bagNum =
                  donor.donationBagNumber || donor.DonationBagNumber || "-";
                const remark = donor.remark || donor.Remark || "-";

                return (
                  <div
                    key={idx}
                    style={{
                      background: "#f8fafc",
                      border: "1px solid #e2e8f0",
                      borderRadius: "10px",
                      padding: "16px",
                    }}
                  >
                    <div
                      style={{
                        fontWeight: "bold",
                        fontSize: "14px",
                        color: "#0f172a",
                        marginBottom: "6px",
                      }}
                    >
                      👤 {relName}
                    </div>
                    <div
                      style={{
                        fontSize: "12px",
                        color: "#475569",
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr",
                        gap: "6px",
                      }}
                    >
                      <div>
                        <strong>ความสัมพันธ์:</strong> {relationship}
                      </div>
                      <div>
                        <strong>เบอร์โทรศัพท์:</strong> {telephone}
                      </div>
                      <div>
                        <strong>เลขถุงเลือด:</strong>{" "}
                        <span
                          style={{
                            fontFamily: "monospace",
                            color: "#2563eb",
                            fontWeight: "bold",
                          }}
                        >
                          {bagNum}
                        </span>
                      </div>
                      <div>
                        <strong>หมายเหตุ:</strong> {remark}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Approve Modal */}
      {isApproveModalOpen &&
        selectedRequest &&
        (() => {
          const requestedAmount = getAmountFromReq(selectedRequest);
          const outstandingAmount = Number(
            selectedRequest.outstandingQuantity ??
              selectedRequest.OutstandingQuantity ??
              0,
          );
          const isOutstandingMode = approveMode === "outstanding";
          const reqAmount = isOutstandingMode
            ? outstandingAmount
            : requestedAmount;
          return (
            <div style={overlayStyle}>
              <div
                style={{
                  background: "#fff",
                  padding: "25px",
                  borderRadius: "14px",
                  width: "520px",
                  textAlign: "center",
                  boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.15)",
                }}
              >
                <h3
                  style={{
                    margin: "0 0 8px 0",
                    color: "#0f172a",
                    fontSize: "16px",
                  }}
                >
                  {isOutstandingMode
                    ? "🩸 อนุมัติจ่าย Outstanding เพิ่ม"
                    : "⚡ อนุมัติจัดจ่ายโลหิต"}
                </h3>
                <div
                  style={{
                    marginBottom: "15px",
                    background: "#f8fafc",
                    padding: "16px",
                    borderRadius: "8px",
                    border: "1px solid #e2e8f0",
                    textAlign: "left",
                    display: "flex",
                    flexDirection: "column",
                    gap: "12px",
                  }}
                >
                  <div>
                    <label
                      style={{
                        fontSize: "11px",
                        fontWeight: "bold",
                        color: "#475569",
                        display: "block",
                        marginBottom: "4px",
                      }}
                    >
                      📌 Step 1:{" "}
                      {isOutstandingMode
                        ? `จำนวนค้างจ่าย (${reqAmount} ถุง)`
                        : `จำนวนที่ขอเบิก (${reqAmount} ถุง)`}
                    </label>
                    <input
                      type="number"
                      disabled
                      value={reqAmount}
                      style={{
                        width: "100%",
                        padding: "6px",
                        background: "#e2e8f0",
                        borderRadius: "6px",
                        border: "1px solid #cbd5e1",
                      }}
                    />
                  </div>
                  <div>
                    <label
                      style={{
                        fontSize: "11px",
                        fontWeight: "bold",
                        color: "#166534",
                        display: "block",
                        marginBottom: "4px",
                      }}
                    >
                      📌 Step 2:{" "}
                      {isOutstandingMode
                        ? "จำนวนที่จะจ่ายเพิ่ม"
                        : "อนุมัติจ่ายจริง & หมายเหตุ Outstanding"}
                    </label>
                    <input
                      type="number"
                      min="0"
                      max={reqAmount}
                      value={approvedQtyInput}
                      onChange={(e) =>
                        setApprovedQtyInput(
                          Math.min(reqAmount, parseInt(e.target.value) || 0),
                        )
                      }
                      style={{
                        width: "100%",
                        padding: "6px",
                        borderRadius: "6px",
                        border: "2px solid #10b981",
                        fontWeight: "bold",
                        marginBottom: "6px",
                      }}
                    />
                    {!isOutstandingMode && (
                      <input
                        type="text"
                        placeholder="หมายเหตุการแลกเปลี่ยน (เช่น ญาติบริจาคแลก O)"
                        value={outstandingRemark}
                        onChange={(e) => setOutstandingRemark(e.target.value)}
                        style={{
                          width: "100%",
                          padding: "6px",
                          borderRadius: "6px",
                          border: "1px solid #fdba74",
                          fontSize: "11px",
                        }}
                      />
                    )}
                  </div>
                  <div>
                    <label
                      style={{
                        fontSize: "11px",
                        fontWeight: "bold",
                        color: "#ef4444",
                        display: "block",
                        marginBottom: "4px",
                      }}
                    >
                      📌 Step 3: สแกนบาร์โค้ด ({scannedBags.length} /{" "}
                      {approvedQtyInput})
                    </label>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!currentBagInput.trim()) return;
                        const cleanBag = currentBagInput.trim();
                        if (scannedBags.includes(cleanBag)) {
                          showToast("⚠️ ซ้ำ");
                          setCurrentBagInput("");
                          return;
                        }
                        const updated = [...scannedBags, cleanBag];
                        setScannedBags(updated);
                        setCurrentBagInput("");
                        if (updated.length === parseInt(approvedQtyInput, 10)) {
                          const reqId =
                            selectedRequest.id || selectedRequest.Id;

                          if (isOutstandingMode) {
                            fetch(
                              `${apiBaseUrl}/api/BloodBank/requests/approve-outstanding/${reqId}`,
                              {
                                method: "POST",
                                headers: { "Content-Type": "application/json" },
                                body: JSON.stringify({ BagNumbers: updated }),
                              },
                            )
                              .then(async (res) => {
                                if (!res.ok) throw new Error(await res.text());
                                return res.json();
                              })
                              .then((data) => {
                                showToast(
                                  data.message ||
                                    "✅ อนุมัติจ่าย Outstanding เพิ่มสำเร็จ",
                                );
                                if (soundEnabled)
                                  playNotificationSound("approved");
                                setIsApproveModalOpen(false);
                                setApproveMode("normal");
                                setForceUpdateTick((p) => p + 1);
                                if (typeof onRefreshHospitals === "function") {
                                  onRefreshHospitals();
                                }
                              })
                              .catch((err) =>
                                showToast(
                                  err.message ||
                                    "❌ ไม่สามารถอนุมัติจ่าย Outstanding เพิ่มได้",
                                ),
                              );
                          } else {
                            handleApproveWithPayload(
                              reqId,
                              approvedQtyInput < reqAmount
                                ? {
                                    ApprovedQuantity: approvedQtyInput,
                                    OutstandingRemark: outstandingRemark,
                                    BagNumbers: updated,
                                  }
                                : { BagNumbers: updated, DeadlineHours: 48 },
                              approvedQtyInput < reqAmount,
                            );
                            setIsApproveModalOpen(false);
                          }
                        }
                      }}
                    >
                      <input
                        type="text"
                        ref={bagInputRef}
                        placeholder="ยิงบาร์โค้ดแล้วกด Enter..."
                        value={currentBagInput}
                        onChange={(e) => setCurrentBagInput(e.target.value)}
                        style={{
                          width: "100%",
                          padding: "8px",
                          borderRadius: "6px",
                          border: "2px solid #ef4444",
                          textAlign: "center",
                          fontWeight: "bold",
                        }}
                      />
                    </form>
                  </div>
                </div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "flex-end",
                    gap: "10px",
                  }}
                >
                  <button
                    onClick={() => {
                      setIsApproveModalOpen(false);
                      setApproveMode("normal");
                    }}
                    style={{
                      height: "36px",
                      padding: "0 16px",
                      background: "#f1f5f9",
                      border: "none",
                      borderRadius: "6px",
                      cursor: "pointer",
                      fontWeight: "bold",
                      color: "#475569",
                    }}
                  >
                    ปิด
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

      {/* HUB Reject Modal */}
      {isRejectModalOpen && (
        <div style={overlayStyle}>
          <div
            style={{
              background: "#fff",
              padding: "25px",
              borderRadius: "14px",
              width: "400px",
            }}
          >
            <h3
              style={{
                margin: "0 0 10px 0",
                color: "#dc2626",
                fontSize: "16px",
              }}
            >
              🛑 ระบุเหตุผลในการปฏิเสธคำขอ (สำหรับ HUB)
            </h3>
            <textarea
              rows="3"
              placeholder="ระบุเหตุผลในการปฏิเสธคำขอ..."
              value={rejectReasonInput}
              onChange={(e) => setRejectReasonInput(e.target.value)}
              style={{
                width: "100%",
                padding: "10px",
                borderRadius: "8px",
                border: "1px solid #cbd5e1",
                marginBottom: "15px",
              }}
            />
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "10px",
              }}
            >
              <button
                onClick={() => setIsRejectModalOpen(false)}
                style={{
                  height: "36px",
                  padding: "0 16px",
                  background: "#f1f5f9",
                  border: "none",
                  borderRadius: "6px",
                  cursor: "pointer",
                }}
              >
                ยกเลิก
              </button>
              <button
                onClick={() =>
                  handleRejectRequest(
                    selectedRejectReqId,
                    rejectReasonInput.trim(),
                  )
                }
                style={{
                  height: "36px",
                  padding: "0 16px",
                  background: "#dc2626",
                  color: "#fff",
                  border: "none",
                  borderRadius: "6px",
                  cursor: "pointer",
                  fontWeight: "bold",
                }}
              >
                ยืนยันปฏิเสธคำขอ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Community Hospital Cancel Modal */}
      {isCommunityCancelModalOpen && (
        <div style={overlayStyle}>
          <div
            style={{
              background: "#fff",
              padding: "25px",
              borderRadius: "14px",
              width: "460px",
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.15)",
            }}
          >
            <h3
              style={{
                margin: "0 0 8px 0",
                color: "#dc2626",
                fontSize: "16px",
              }}
            >
              ⚠️ คุณต้องการยกเลิกคำขอนี้ใช่หรือไม่ (#{selectedCancelReqId})
            </h3>
            <p
              style={{
                fontSize: "12px",
                color: "#b91c1c",
                marginTop: 0,
                marginBottom: "14px",
                fontWeight: "600",
              }}
            >
              * หลังจากยกเลิกแล้ว HUB จะได้รับการแจ้งเตือน (Notification) ทันที
            </p>

            <div style={{ marginBottom: "12px" }}>
              <label
                style={{
                  fontSize: "12px",
                  fontWeight: "bold",
                  color: "#334155",
                  display: "block",
                  marginBottom: "6px",
                }}
              >
                เลือกสาเหตุการยกเลิก *
              </label>
              <select
                value={selectedCancelReasonOption}
                onChange={(e) => {
                  setSelectedCancelReasonOption(e.target.value);
                  if (e.target.value !== "อื่นๆ") {
                    setCommunityCancelReasonInput(e.target.value);
                  } else {
                    setCommunityCancelReasonInput("");
                  }
                }}
                style={{
                  width: "100%",
                  padding: "8px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  fontSize: "13px",
                  marginBottom: "10px",
                }}
              >
                <option value="">-- กรุณาเลือกสาเหตุการยกเลิก --</option>
                <option value="ผู้ป่วยเสียชีวิต">ผู้ป่วยเสียชีวิต</option>
                <option value="ย้ายโรงพยาบาล">ย้ายโรงพยาบาล</option>
                <option value="ส่งข้อมูลผิด">ส่งข้อมูลผิด</option>
                <option value="แพทย์ยกเลิกการใช้เลือด">
                  แพทย์ยกเลิกการใช้เลือด
                </option>
                <option value="ผู้ป่วยปฏิเสธการรักษา">
                  ผู้ป่วยปฏิเสธการรักษา
                </option>
                <option value="ได้รับเลือดจากแหล่งอื่น">
                  ได้รับเลือดจากแหล่งอื่น
                </option>
                <option value="Duplicate Request">Duplicate Request</option>
                <option value="อื่นๆ">อื่น ๆ</option>
              </select>

              {selectedCancelReasonOption === "อื่นๆ" && (
                <textarea
                  rows="2"
                  placeholder="กรุณาระบุเหตุผลเพิ่มเติม..."
                  value={communityCancelReasonInput}
                  onChange={(e) =>
                    setCommunityCancelReasonInput(e.target.value)
                  }
                  style={{
                    width: "100%",
                    padding: "8px",
                    borderRadius: "6px",
                    border: "1px solid #cbd5e1",
                    fontSize: "13px",
                  }}
                />
              )}
            </div>

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "10px",
                marginTop: "15px",
              }}
            >
              <button
                onClick={() => setIsCommunityCancelModalOpen(false)}
                style={{
                  height: "36px",
                  padding: "0 16px",
                  background: "#f1f5f9",
                  border: "none",
                  borderRadius: "6px",
                  cursor: "pointer",
                  color: "#475569",
                  fontWeight: "bold",
                }}
              >
                ปิด
              </button>
              <button
                onClick={() => {
                  if (!communityCancelReasonInput.trim()) {
                    showToast("⚠️ กรุณาระบุหรือเลือกสาเหตุการยกเลิก");
                    return;
                  }
                  handleCommunityCancelRequest(
                    selectedCancelReqId,
                    communityCancelReasonInput.trim(),
                  );
                }}
                style={{
                  height: "36px",
                  padding: "0 16px",
                  background: "#dc2626",
                  color: "#fff",
                  border: "none",
                  borderRadius: "6px",
                  cursor: "pointer",
                  fontWeight: "bold",
                }}
              >
                ยืนยันยกเลิกคำขอ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: ตั้งค่ามุมมองแดชบอร์ด (โรงพยาบาล + ผลิตภัณฑ์เลือด) */}
      {isModalOpen && (
        <DashboardViewSettingModal
          hospitals={hospitals}
          allProducts={allProducts}
          visibleHospitals={visibleHospitals}
          setVisibleHospitals={setVisibleHospitals}
          visibleProducts={visibleProducts}
          setVisibleProducts={setVisibleProducts}
          onClose={() => setIsModalOpen(false)}
          apiBaseUrl={apiBaseUrl}
          uId={uId}
          showToast={showToast}
        />
      )}

      {/* Modal: อัปเดตคลังเลือดแบบกรอกตัวเลข */}
      {isUpdateStockModalOpen && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100vw",
            height: "100vh",
            background: "rgba(15, 23, 42, 0.6)",
            backdropFilter: "blur(4px)",
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            zIndex: 4000,
          }}
        >
          <div
            style={{
              background: "#ffffff",
              width: "700px",
              padding: "25px",
              borderRadius: "16px",
              maxHeight: "85vh",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                borderBottom: "1px solid #e2e8f0",
                paddingBottom: "15px",
                marginBottom: "15px",
              }}
            >
              <h3
                style={{
                  margin: 0,
                  fontSize: "16px",
                  color: "#0f172a",
                  fontWeight: "bold",
                }}
              >
                📝 อัปเดตปริมาณโลหิตคงคลัง (ระบุจำนวนถุง)
              </h3>
              <button
                onClick={() => setIsUpdateStockModalOpen(false)}
                style={{
                  background: "none",
                  border: "none",
                  fontSize: "22px",
                  cursor: "pointer",
                  color: "#94a3b8",
                }}
              >
                &times;
              </button>
            </div>

            <div style={{ overflowY: "auto", flex: 1, paddingRight: "10px" }}>
              {allProducts.map((pName) => (
                <div
                  key={pName}
                  style={{
                    background: "#f8fafc",
                    padding: "15px",
                    borderRadius: "10px",
                    border: "1px solid #e2e8f0",
                    marginBottom: "15px",
                  }}
                >
                  <h4
                    style={{
                      margin: "0 0 10px 0",
                      fontSize: "14px",
                      color: "#dc2626",
                    }}
                  >
                    🩸 {pName}
                  </h4>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(4, 1fr)",
                      gap: "15px",
                    }}
                  >
                    {["O", "A", "B", "AB"].map((bg) => (
                      <div key={bg} style={{ textAlign: "center" }}>
                        <div
                          style={{
                            fontSize: "13px",
                            fontWeight: "bold",
                            color: "#475569",
                            marginBottom: "5px",
                          }}
                        >
                          หมู่ {bg}
                        </div>
                        <input
                          type="number"
                          min="0"
                          value={
                            myStockData[pName]?.[bg] === 0
                              ? ""
                              : myStockData[pName]?.[bg]
                          }
                          placeholder="0"
                          onChange={(e) =>
                            handleMyStockChange(pName, bg, e.target.value)
                          }
                          style={{
                            width: "100%",
                            padding: "10px",
                            borderRadius: "8px",
                            border: "2px solid #cbd5e1",
                            textAlign: "center",
                            fontSize: "16px",
                            fontWeight: "bold",
                            boxSizing: "border-box",
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "10px",
                marginTop: "20px",
                paddingTop: "15px",
                borderTop: "1px solid #e2e8f0",
              }}
            >
              <button
                onClick={() => setIsUpdateStockModalOpen(false)}
                style={{
                  padding: "10px 20px",
                  background: "#f1f5f9",
                  color: "#475569",
                  borderRadius: "8px",
                  border: "none",
                  cursor: "pointer",
                  fontWeight: "bold",
                }}
              >
                ยกเลิก
              </button>
              <button
                onClick={saveUpdateStock}
                style={{
                  padding: "10px 20px",
                  background: "#2563eb",
                  color: "#fff",
                  borderRadius: "8px",
                  border: "none",
                  cursor: "pointer",
                  fontWeight: "bold",
                }}
              >
                💾 บันทึกยอดคลัง
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: กำหนดเกณฑ์ขั้นต่ำ (Min Stock) */}
      {isMinStockModalOpen && (
        <div style={overlayStyle}>
          <div
            style={{
              background: "#fff",
              padding: "25px",
              borderRadius: "14px",
              width: "850px",
              maxHeight: "85vh",
              overflowY: "auto",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                borderBottom: "1px solid #e2e8f0",
                paddingBottom: "12px",
                marginBottom: "15px",
              }}
            >
              <h3 style={{ margin: 0, color: "#dc2626", fontSize: "16px" }}>
                ⚙️ ตั้งค่าเกณฑ์ขั้นต่ำ (Min Stock / Limit) สำหรับแต่ละ รพ.
              </h3>
              <button
                type="button"
                onClick={() => setIsMinStockModalOpen(false)}
                style={{
                  background: "none",
                  border: "none",
                  fontSize: "20px",
                  cursor: "pointer",
                  color: "#64748b",
                }}
              >
                ✕
              </button>
            </div>

            <div
              style={{ display: "flex", flexDirection: "column", gap: "12px" }}
            >
              {editingMinStocks.map((item, idx) => (
                <div
                  key={idx}
                  style={{
                    background: "#f8fafc",
                    border: "1px solid #cbd5e1",
                    borderRadius: "8px",
                    padding: "12px",
                    fontSize: "12px",
                  }}
                >
                  <div
                    style={{
                      fontWeight: "bold",
                      marginBottom: "8px",
                      color: "#0f172a",
                    }}
                  >
                    🏥 {item.hospitalName} - 🩸 {item.productCode}
                  </div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(4, 1fr)",
                      gap: "10px",
                    }}
                  >
                    {["O", "A", "B", "Ab"].map((grp) => {
                      const minKey = `min${grp}`;
                      const limitKey = `limit${grp}`;
                      return (
                        <div
                          key={grp}
                          style={{
                            background: "#fff",
                            padding: "8px",
                            borderRadius: "6px",
                            border: "1px solid #e2e8f0",
                          }}
                        >
                          <div
                            style={{
                              fontWeight: "bold",
                              textAlign: "center",
                              marginBottom: "4px",
                            }}
                          >
                            หมู่ {grp.toUpperCase()}
                          </div>
                          <div
                            style={{
                              display: "flex",
                              gap: "4px",
                              alignItems: "center",
                            }}
                          >
                            <span
                              style={{ fontSize: "10px", color: "#dc2626" }}
                            >
                              Min:
                            </span>
                            <input
                              type="number"
                              value={item[minKey]}
                              onChange={(e) => {
                                const val = parseInt(e.target.value) || 0;
                                setEditingMinStocks((prev) => {
                                  const copy = [...prev];
                                  copy[idx][minKey] = val;
                                  return copy;
                                });
                              }}
                              style={{
                                width: "100%",
                                padding: "4px",
                                borderRadius: "4px",
                                border: "1px solid #cbd5e1",
                              }}
                            />
                            <span
                              style={{ fontSize: "10px", color: "#b7791f" }}
                            >
                              Limit:
                            </span>
                            <input
                              type="number"
                              value={item[limitKey]}
                              onChange={(e) => {
                                const val = parseInt(e.target.value) || 0;
                                setEditingMinStocks((prev) => {
                                  const copy = [...prev];
                                  copy[idx][limitKey] = val;
                                  return copy;
                                });
                              }}
                              style={{
                                width: "100%",
                                padding: "4px",
                                borderRadius: "4px",
                                border: "1px solid #cbd5e1",
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "10px",
                marginTop: "20px",
              }}
            >
              <button
                onClick={() => setIsMinStockModalOpen(false)}
                style={{
                  padding: "8px 16px",
                  background: "#f1f5f9",
                  border: "none",
                  borderRadius: "6px",
                  cursor: "pointer",
                }}
              >
                ยกเลิก
              </button>
              <button
                onClick={saveMinStock}
                style={{
                  padding: "8px 16px",
                  background: "#dc2626",
                  color: "#fff",
                  border: "none",
                  borderRadius: "6px",
                  fontWeight: "bold",
                  cursor: "pointer",
                }}
              >
                💾 บันทึกเกณฑ์ขั้นต่ำ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 🎯 [จุดที่ 4] เพิ่ม Modal Timeline ไว้ท้ายสุดของ Dashboard */}
      <RequestTimelineModal
        isOpen={isTimelineModalOpen}
        onClose={() => setIsTimelineModalOpen(false)}
        requestId={selectedRequestIdForTimeline}
        apiBaseUrl={apiBaseUrl}
      />
    </div>
  );
}

function DashboardViewSettingModal({
  hospitals,
  allProducts,
  visibleHospitals,
  setVisibleHospitals,
  visibleProducts,
  setVisibleProducts,
  onClose,
  apiBaseUrl,
  uId,
  showToast,
}) {
  const [activeSettingTab, setActiveSettingTab] = useState("hospitals");
  const [selectedHospForProducts, setSelectedHospForProducts] = useState(
    hospitals[0]?.hospitalId ||
      hospitals[0]?.id ||
      hospitals[0]?.HospitalId ||
      "",
  );

  const handleSavePreferences = () => {
    if (!apiBaseUrl || !uId) {
      onClose();
      return;
    }

    const hiddenHospitalIds = Object.keys(visibleHospitals || {})
      .filter((hId) => visibleHospitals[hId] === true)
      .map((hId) => Number(hId));

    const hiddenProductNames = {};
    Object.keys(visibleProducts || {}).forEach((hId) => {
      const prodsObj = visibleProducts[hId] || {};
      const hiddenList = Object.keys(prodsObj).filter(
        (p) => prodsObj[p] === false,
      );
      if (hiddenList.length > 0) {
        hiddenProductNames[hId] = hiddenList;
      }
    });

    const payload = {
      userId: Number(uId),
      hiddenHospitalIds,
      hiddenProductNames,
    };

    // แก้ไข Endpoint ให้ตรงกับ Controller (save-dashboard-view)
    fetch(`${apiBaseUrl}/api/BloodBank/user/save-dashboard-view`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then((res) => {
        if (!res.ok) throw new Error("ไม่สามารถบันทึกการตั้งค่ามุมมองได้");
        return res.json().catch(() => ({}));
      })
      .then(() => {
        if (showToast) showToast("👁️ บันทึกการตั้งค่ามุมมองเรียบร้อยแล้ว");
        onClose();
      })
      .catch((err) => {
        if (showToast) showToast(`❌ ${err.message}`);
        onClose();
      });
  };

  return (
    <div
      style={{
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
      }}
    >
      <div
        style={{
          background: "#fff",
          padding: "25px",
          borderRadius: "14px",
          width: "650px",
          maxHeight: "85vh",
          display: "flex",
          flexDirection: "column",
          boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.15)",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderBottom: "1px solid #e2e8f0",
            paddingBottom: "12px",
            marginBottom: "15px",
          }}
        >
          <h3 style={{ margin: 0, color: "#0f172a", fontSize: "16px" }}>
            👁️ ตั้งค่าการแสดงผลบนแดชบอร์ด
          </h3>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: "none",
              border: "none",
              fontSize: "20px",
              cursor: "pointer",
              color: "#64748b",
            }}
          >
            ✕
          </button>
        </div>

        <div
          style={{
            display: "flex",
            gap: "8px",
            marginBottom: "15px",
            borderBottom: "2px solid #f1f5f9",
            paddingBottom: "8px",
          }}
        >
          <button
            type="button"
            onClick={() => setActiveSettingTab("hospitals")}
            style={{
              padding: "8px 16px",
              borderRadius: "6px",
              border: "none",
              background:
                activeSettingTab === "hospitals" ? "#2563eb" : "#f1f5f9",
              color: activeSettingTab === "hospitals" ? "#fff" : "#475569",
              fontWeight: "bold",
              fontSize: "12px",
              cursor: "pointer",
            }}
          >
            🏥 ซ่อน/แสดง โรงพยาบาล
          </button>
          <button
            type="button"
            onClick={() => setActiveSettingTab("products")}
            style={{
              padding: "8px 16px",
              borderRadius: "6px",
              border: "none",
              background:
                activeSettingTab === "products" ? "#2563eb" : "#f1f5f9",
              color: activeSettingTab === "products" ? "#fff" : "#475569",
              fontWeight: "bold",
              fontSize: "12px",
              cursor: "pointer",
            }}
          >
            🩸 ซ่อน/แสดง ผลิตภัณฑ์เลือด
          </button>
        </div>

        {activeSettingTab === "hospitals" && (
          <div style={{ overflowY: "auto", flex: 1, paddingRight: "5px" }}>
            <p style={{ fontSize: "12px", color: "#64748b", marginTop: 0 }}>
              ติ๊กถูกโรงพยาบาลที่ต้องการให้แสดงผลในหน้า Dashboard
            </p>
            <div
              style={{ display: "flex", flexDirection: "column", gap: "8px" }}
            >
              {hospitals.map((h) => {
                const hId = h.hospitalId || h.id || h.HospitalId;
                const hName = h.hospitalName || h.name || h.HospitalName;
                const isHidden = (visibleHospitals || {})[hId] === true;
                return (
                  <label
                    key={hId}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "10px 14px",
                      background: "#f8fafc",
                      borderRadius: "8px",
                      border: "1px solid #e2e8f0",
                      cursor: "pointer",
                    }}
                  >
                    <span
                      style={{
                        fontSize: "13px",
                        fontWeight: "bold",
                        color: "#1e293b",
                      }}
                    >
                      {hName}
                    </span>
                    <input
                      type="checkbox"
                      checked={!isHidden}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        if (setVisibleHospitals) {
                          setVisibleHospitals((prev) => ({
                            ...prev,
                            [hId]: !checked,
                          }));
                        }
                      }}
                      style={{
                        width: "18px",
                        height: "18px",
                        cursor: "pointer",
                      }}
                    />
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {activeSettingTab === "products" && (
          <div style={{ overflowY: "auto", flex: 1, paddingRight: "5px" }}>
            <div style={{ marginBottom: "12px" }}>
              <label
                style={{
                  fontSize: "12px",
                  fontWeight: "bold",
                  color: "#475569",
                  display: "block",
                  marginBottom: "4px",
                }}
              >
                เลือกโรงพยาบาลที่ต้องการตั้งค่าผลิตภัณฑ์:
              </label>
              <select
                value={selectedHospForProducts}
                onChange={(e) => setSelectedHospForProducts(e.target.value)}
                style={{
                  width: "100%",
                  padding: "8px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  fontSize: "13px",
                  background: "#f8fafc",
                  fontWeight: "bold",
                }}
              >
                {hospitals.map((h) => {
                  const hId = h.hospitalId || h.id || h.HospitalId;
                  return (
                    <option key={hId} value={hId}>
                      🏥 {h.hospitalName || h.name || h.HospitalName}
                    </option>
                  );
                })}
              </select>
            </div>

            <p style={{ fontSize: "12px", color: "#64748b" }}>
              เลือกผลิตภัณฑ์เลือดที่ต้องการให้แสดงของโรงพยาบาลนี้:
            </p>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "10px",
              }}
            >
              {allProducts.map((pName) => {
                const isVisible =
                  (visibleProducts[selectedHospForProducts] || {})[pName] !==
                  false;

                return (
                  <label
                    key={pName}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "10px 14px",
                      background: "#f8fafc",
                      borderRadius: "8px",
                      border: "1px solid #e2e8f0",
                      cursor: "pointer",
                    }}
                  >
                    <span
                      style={{
                        fontSize: "13px",
                        fontWeight: "bold",
                        color: "#dc2626",
                      }}
                    >
                      🩸 {pName}
                    </span>
                    <input
                      type="checkbox"
                      checked={isVisible}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setVisibleProducts((prev) => ({
                          ...prev,
                          [selectedHospForProducts]: {
                            ...(prev[selectedHospForProducts] || {}),
                            [pName]: checked,
                          },
                        }));
                      }}
                      style={{
                        width: "18px",
                        height: "18px",
                        cursor: "pointer",
                      }}
                    />
                  </label>
                );
              })}
            </div>
          </div>
        )}

        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            gap: "10px",
            marginTop: "20px",
            paddingTop: "15px",
            borderTop: "1px solid #e2e8f0",
          }}
        >
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: "9px 18px",
              background: "#f1f5f9",
              color: "#475569",
              borderRadius: "8px",
              border: "none",
              cursor: "pointer",
              fontWeight: "bold",
            }}
          >
            ยกเลิก
          </button>
          <button
            type="button"
            onClick={handleSavePreferences}
            style={{
              padding: "9px 20px",
              background: "#2563eb",
              color: "#fff",
              borderRadius: "8px",
              border: "none",
              cursor: "pointer",
              fontWeight: "bold",
            }}
          >
            💾 บันทึกการตั้งค่า
          </button>
        </div>
      </div>
    </div>
  );
}

export default Dashboard;
