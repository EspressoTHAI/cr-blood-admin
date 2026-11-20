import { Fragment, useState, useEffect, useRef } from "react";
import RequestTimelineModal from "./RequestTimelineModal"; // ปรับ Path ตามโครงสร้างโฟลเดอร์ของคุณ
import { apiFetch } from "../api/apiClient";
import {
  fetchBloodSourceCatalog,
  fetchHospitalBloodSources,
  getBloodSourceLabel,
} from "../api/bloodSourcesApi";
//import Icon from "./Icon";
import Icon from "../components/Icon";
import { APP_VERSION } from "../data/changelog";

function BottomTabPagination({
  page,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
}) {
  const start = totalItems === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(page * pageSize, totalItems);
  const buttonStyle = {
    padding: "7px 12px",
    border: "1px solid #cbd5e1",
    borderRadius: "6px",
    fontSize: "12px",
    fontWeight: 600,
  };
  return (
    <div
      style={{
        padding: "12px 16px",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: "10px",
        flexWrap: "wrap",
        borderTop: "1px solid #e2e8f0",
        background: "#f8fafc",
      }}
    >
      <span style={{ fontSize: "12px", color: "#475569" }}>
        แสดง {start}–{end} จาก {totalItems} รายการ
      </span>
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(Math.max(1, page - 1))}
          style={{
            ...buttonStyle,
            background: page <= 1 ? "#e2e8f0" : "#fff",
            color: page <= 1 ? "#94a3b8" : "#334155",
            cursor: page <= 1 ? "not-allowed" : "pointer",
          }}
        >
          ก่อนหน้า
        </button>
        <span
          style={{ fontSize: "12px", fontWeight: "bold", color: "#334155" }}
        >
          หน้า {page} / {totalPages || 1}
        </span>
        <button
          type="button"
          disabled={totalPages === 0 || page >= totalPages}
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          style={{
            ...buttonStyle,
            background:
              totalPages === 0 || page >= totalPages ? "#e2e8f0" : "#fff",
            color:
              totalPages === 0 || page >= totalPages ? "#94a3b8" : "#334155",
            cursor:
              totalPages === 0 || page >= totalPages
                ? "not-allowed"
                : "pointer",
          }}
        >
          ถัดไป
        </button>
      </div>
    </div>
  );
}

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

// Pickup Deadline มีผลเฉพาะใบที่ยัง Approved และยังไม่เริ่มขนส่งเท่านั้น
function isPickupDeadlinePassed(status, deadlineStr) {
  const rawStatus = String(status || "")
    .trim()
    .toLowerCase();
  if (rawStatus !== "approved" || !deadlineStr) return false;
  const deadline = new Date(deadlineStr);
  return !Number.isNaN(deadline.getTime()) && deadline.getTime() <= Date.now();
}
function getEffectiveRequestStatus(status, deadlineStr) {
  const rawStatus = String(status || "")
    .trim()
    .toLowerCase();
  if (
    [
      "shipping",
      "dispensed",
      "received",
      "completed",
      "cancelled",
      "rejected",
    ].includes(rawStatus)
  )
    return rawStatus;
  if (
    rawStatus === "approved" &&
    isPickupDeadlinePassed(rawStatus, deadlineStr)
  )
    return "expired";
  return rawStatus;
}
function StatusChip({ status, deadlineStr, approvedDateStr }) {
  const st = getEffectiveRequestStatus(status, deadlineStr);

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
      {["approved", "outstanding"].includes(st) &&
        (deadlineStr || approvedDateStr) && (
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
          <>
            <Icon
              name="alarmClock"
              size={14}
              style={{
                display: "inline-block",
                verticalAlign: "middle",
                marginRight: "4px",
              }}
            />
            เลยเวลา (คืนสต็อก)
          </>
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
  const normalizeStatus = (value) =>
    String(value || "")
      .trim()
      .toLowerCase();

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
      else if (status === "shipping" || status === "received")
        acc.tracking += 1;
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
      icon: "clipboard",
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
      icon: "hourglass",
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
      icon: "warning",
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
      icon: "deliveryTruck",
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
      icon: "check",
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
            transition:
              "transform 0.16s ease, box-shadow 0.16s ease, border-color 0.16s ease",
            overflow: "hidden",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.transform = "translateY(-2px)";
            e.currentTarget.style.boxShadow =
              "0 8px 22px rgba(15, 23, 42, 0.09)";
            e.currentTarget.style.borderColor = card.accent;
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.transform = "translateY(0)";
            e.currentTarget.style.boxShadow =
              "0 4px 14px rgba(15, 23, 42, 0.05)";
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
              <Icon name={card.icon} size={30} />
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
  setCurrentTab,
}) {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [sortBy, setSortBy] = useState("urgency");
  // เก็บเฉพาะคำขอที่เข้ามาหลังจาก Dashboard โหลดครั้งแรก เพื่อไม่ติดป้าย NEW ให้รายการเก่า
  const initialRequestIdsRef = useRef(null);
  const [newRequestIds, setNewRequestIds] = useState(() => new Set());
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

  // 📢 State สำหรับแถบประกาศแลกเปลี่ยนเลือด
  const [exchangeAnnouncement, setExchangeAnnouncement] = useState(null);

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
  const [showRequestFilters, setShowRequestFilters] = useState(false);
  const [filterHospital, setFilterHospital] = useState("all");
  const [filterStatus, setFilterStatus] = useState("all");
  const [requestDateFrom, setRequestDateFrom] = useState("");
  const [requestDateTo, setRequestDateTo] = useState("");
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

  // Pagination แยกอิสระสำหรับแท็บด้านล่าง
  const [trackingPage, setTrackingPage] = useState(1);
  const [outstandingPage, setOutstandingPage] = useState(1);
  const [cancelPage, setCancelPage] = useState(1);
  const [completedPage, setCompletedPage] = useState(1);
  const bottomTabPageSize = 10;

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
  // โครงสร้าง: { [productCode]: { [SOURCE]: { O, A, B, AB } } } แยกตามแหล่งที่มาจริงใน DB
  const [myStockData, setMyStockData] = useState({});
  // ค่าตั้งต้นตอนเปิด Modal ใช้เทียบว่าช่องไหนถูกแก้ เพื่อส่งเฉพาะช่องที่เปลี่ยน
  const [myStockOriginal, setMyStockOriginal] = useState({});
  const [myStockSources, setMyStockSources] = useState([]);
  const [myStockSourceCatalog, setMyStockSourceCatalog] = useState([]);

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

  // ตรวจจับคำขอที่เพิ่งปรากฏหลังจากโหลดข้อมูลครั้งแรก
  useEffect(() => {
    const currentIds = new Set(
      (requests || []).map((r) => String(r.id ?? r.Id ?? "")).filter(Boolean),
    );
    if (initialRequestIdsRef.current === null) {
      // รอจนโหลดรายการครั้งแรกที่มีข้อมูลจริง เพื่อไม่ติด NEW ให้ข้อมูลเก่าทั้งหมด
      if (currentIds.size === 0) return;
      initialRequestIdsRef.current = currentIds;
      return;
    }
    const addedIds = [...currentIds].filter(
      (id) => !initialRequestIdsRef.current.has(id),
    );
    if (addedIds.length) {
      setNewRequestIds((prev) => {
        const next = new Set(prev);
        addedIds.forEach((id) => next.add(id));
        return next;
      });
      initialRequestIdsRef.current = new Set([
        ...initialRequestIdsRef.current,
        ...currentIds,
      ]);
    }
  }, [requests]);

  useEffect(() => {
    if (!apiBaseUrl || !uId) return;
    apiFetch(`${apiBaseUrl}/api/BloodBank/requests/read-ids/${uId}`)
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
        const res = await apiFetch(
          `${apiBaseUrl}/api/BloodBank/notifications/${encodeURIComponent(myHospitalId)}?userId=${encodeURIComponent(uId || "")}`,
        );
        if (!res.ok) throw new Error("Failed to fetch notifications");
        const data = await res.json();
        if (cancelled) return;

        const rawList = Array.isArray(data?.notifications)
          ? data.notifications
          : [];
        // Guard against repeated rows returned by legacy API/data.
        const seenNotificationIds = new Set();
        const list = rawList.filter((item, index) => {
          const id = item?.id ?? item?.Id;
          if (id == null) return true;
          const key = String(id);
          if (seenNotificationIds.has(key)) return false;
          seenNotificationIds.add(key);
          return true;
        });
        const unread = list.filter(
          (item) => !Boolean(item?.isRead ?? item?.IsRead),
        ).length;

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

  // Receive workflow: scan multiple bags, then confirm receipt once.
  const [receivePendingRequests, setReceivePendingRequests] = useState([]);
  const [receiveLoading, setReceiveLoading] = useState(false);
  const [receiveSelectedRequest, setReceiveSelectedRequest] = useState(null);
  const [receiveScannedBags, setReceiveScannedBags] = useState([]);
  const [receiveExpiryDates, setReceiveExpiryDates] = useState({});
  const [receiveBagInput, setReceiveBagInput] = useState("");
  const [isReceivingBags, setIsReceivingBags] = useState(false);
  const receiveBagInputRef = useRef(null);

  const fetchReceivePendingRequests = async () => {
    if (!apiBaseUrl || String(user?.role || "").toUpperCase() === "HUB_ADMIN")
      return;
    setReceiveLoading(true);
    try {
      const res = await apiFetch(
        `${apiBaseUrl}/api/BloodBank/requests/receive-pending`,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok)
        throw new Error(data.message || "ไม่สามารถโหลดรายการรอตรวจรับได้");
      setReceivePendingRequests(Array.isArray(data) ? data : []);
    } catch (err) {
      showToast(`❌ ${err.message}`);
    } finally {
      setReceiveLoading(false);
    }
  };

  useEffect(() => {
    if (activeBottomTab === "receive") fetchReceivePendingRequests();
  }, [activeBottomTab, apiBaseUrl, forceUpdateTick]);

  useEffect(() => {
    if (receiveSelectedRequest && receiveBagInputRef.current)
      receiveBagInputRef.current.focus();
  }, [receiveSelectedRequest, receiveScannedBags]);

  const addReceiveScannedBag = (event) => {
    event.preventDefault();
    const bagNumber = receiveBagInput.trim().toUpperCase();
    if (!bagNumber || !receiveSelectedRequest) return;
    const matchingUnit = (receiveSelectedRequest.units || []).find(
      (unit) =>
        String(unit.bagNumber || unit.BagNumber || "")
          .trim()
          .toUpperCase() === bagNumber,
    );
    if (!matchingUnit) {
      showToast(
        `⚠️ ไม่พบถุง ${bagNumber} ในใบจ่ายนี้ หรือถุงนี้รับเข้าคลังแล้ว`,
      );
      setReceiveBagInput("");
      return;
    }
    if (receiveScannedBags.includes(bagNumber)) {
      showToast(`⚠️ ถุง ${bagNumber} ถูกสแกนแล้ว`);
      setReceiveBagInput("");
      return;
    }
    setReceiveScannedBags((previous) => [...previous, bagNumber]);
    setReceiveBagInput("");
  };

  const confirmReceiveScannedBags = async () => {
    if (
      !receiveSelectedRequest ||
      receiveScannedBags.length === 0 ||
      isReceivingBags
    )
      return;
    const requestId =
      receiveSelectedRequest.requestId ||
      receiveSelectedRequest.id ||
      receiveSelectedRequest.Id;
    if (!requestId) return showToast("❌ ไม่พบเลขที่ใบจ่ายเลือด");
    const scannedUnits = (receiveSelectedRequest.units || []).filter((unit) =>
      receiveScannedBags.includes(
        String(unit.bagNumber || unit.BagNumber || "")
          .trim()
          .toUpperCase(),
      ),
    );
    const missingExpiry = scannedUnits.find((unit) => {
      const bag = String(unit.bagNumber || unit.BagNumber || "")
        .trim()
        .toUpperCase();
      return !unit.expiryDateVerified && !receiveExpiryDates[bag];
    });
    if (missingExpiry)
      return showToast(
        `⚠️ กรุณากรอกวันหมดอายุตามฉลากจริงของถุง ${missingExpiry.bagNumber || missingExpiry.BagNumber}`,
      );
    if (
      !window.confirm(
        `ยืนยันรับเลือด ${receiveScannedBags.length} ถุง จากใบจ่าย #${requestId} หรือไม่?`,
      )
    )
      return;
    setIsReceivingBags(true);
    try {
      const res = await apiFetch(
        `${apiBaseUrl}/api/BloodBank/requests/${requestId}/receive`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            BagNumbers: receiveScannedBags,
            ExpiryDates: receiveExpiryDates,
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "ยืนยันรับเลือดไม่สำเร็จ");
      showToast(
        data.message ||
          `✅ ยืนยันรับเลือด ${receiveScannedBags.length} ถุงเรียบร้อย`,
      );
      setReceiveSelectedRequest(null);
      setReceiveScannedBags([]);
      setReceiveExpiryDates({});
      setReceiveBagInput("");
      await fetchReceivePendingRequests();
      setForceUpdateTick((value) => value + 1);
      if (typeof onRefreshHospitals === "function") onRefreshHospitals();
    } catch (err) {
      showToast(`❌ ${err.message}`);
    } finally {
      setIsReceivingBags(false);
    }
  };

  const [currentTime, setCurrentTime] = useState(new Date());
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!apiBaseUrl) return;
    apiFetch(`${apiBaseUrl}/api/BloodBank/products`)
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

    apiFetch(`${apiBaseUrl}/api/BloodBank/user/dashboard-view/${uId}`)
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

  // App.jsx polling ข้อมูลคลังทุก 5 วินาที ทำให้ `hospitals` เป็น array ใหม่ทุกรอบ
  // จึงใช้ "รายการ id โรงพยาบาล" เป็น dependency แทน เพื่อไม่ให้ค่าการแสดงผลถูกรีเซ็ตทุก 5 วินาที
  const hospitalIdsKey = (hospitals || [])
    .map((h) => h.hospitalId || h.HospitalId || h.id)
    .join(",");

  useEffect(() => {
    if (!rawPreferences || !hospitalIdsKey || allProducts?.length === 0)
      return;

    const hiddenProdsMapping = rawPreferences.hiddenProductNames || {};
    const initialVisibleProducts = {};

    hospitalIdsKey.split(",").forEach((hId) => {
      initialVisibleProducts[hId] = {};
      const currentHiddenList = hiddenProdsMapping[hId] || [];
      allProducts.forEach((p) => {
        initialVisibleProducts[hId][p] = !currentHiddenList.includes(p);
      });
    });

    setVisibleProducts(initialVisibleProducts);
  }, [rawPreferences, allProducts, hospitalIdsKey]);

  useEffect(() => {
    if (!apiBaseUrl) return;

    apiFetch(`${apiBaseUrl}/api/BloodBank/stock/summary`)
      .then((res) => res.json())
      .then((data) => setStockSummaries(data))
      .catch((err) => console.error("Fetch Stock Error:", err));

    const trackingUrl =
      user?.role === "HUB_ADMIN"
        ? `${apiBaseUrl}/api/BloodBank/requests/tracking`
        : `${apiBaseUrl}/api/BloodBank/requests/tracking?hospitalId=${encodeURIComponent(
            myHospitalId,
          )}`;

    apiFetch(trackingUrl)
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
        apiFetch(historyUrl)
          .then((res) => res.json())
          .then((data) => setHistoryLogistics(Array.isArray(data) ? data : []))
          .catch(() => setHistoryLogistics([]));
      });
  }, [apiBaseUrl, forceUpdateTick]);

  useEffect(() => {
    if (isApproveModalOpen && bagInputRef.current) bagInputRef.current.focus();
  }, [isApproveModalOpen, scannedBags]);

  // 📢 ดึงข้อมูลประกาศแลกเปลี่ยนเลือดที่ยังมีผลอยู่ เพื่อแสดงแถบประกาศบน Dashboard
  useEffect(() => {
    if (!apiBaseUrl) return;

    let isMounted = true;

    const fetchExchangeAnnouncementData = async () => {
      try {
        const safeFetchJson = async (url) => {
          try {
            const res = await apiFetch(url);
            if (!res.ok) return [];
            return await res.json();
          } catch {
            return [];
          }
        };

        const hospId = myHospitalId || 1;

        const [feedRes, myPostsRes, inventoryRes] = await Promise.all([
          safeFetchJson(`${apiBaseUrl}/api/BloodBank/exchange/feed/${hospId}`),
          safeFetchJson(
            `${apiBaseUrl}/api/BloodBank/exchange/my-posts/${hospId}`,
          ),
          safeFetchJson(`${apiBaseUrl}/api/BloodBank/inventory`),
        ]);

        if (!isMounted) return;

        const feedList = Array.isArray(feedRes) ? feedRes : [];
        const myList = Array.isArray(myPostsRes) ? myPostsRes : [];
        const inventoryList = Array.isArray(inventoryRes) ? inventoryRes : [];

        // รวมประกาศที่สถานะยังเปิดอยู่ (Status === "OPEN")
        const allPosts = [...feedList, ...myList];
        const openPostsMap = new Map();
        for (const post of allPosts) {
          const postId = post.id ?? post.Id;
          const status = String(post.status ?? post.Status ?? "").toUpperCase();
          if (
            status === "OPEN" &&
            postId != null &&
            !openPostsMap.has(postId)
          ) {
            openPostsMap.set(postId, post);
          }
        }

        const openPosts = Array.from(openPostsMap.values());

        if (openPosts.length === 0) {
          setExchangeAnnouncement(null);
          return;
        }

        // ค้นหาถุงเลือดที่เกี่ยวข้องและตรวจสอบวันหมดอายุ
        const candidates = [];

        for (const post of openPosts) {
          const rawBagNumber = post.bagNumber ?? post.BagNumber;
          const cleanBag = rawBagNumber
            ? String(rawBagNumber).trim().toUpperCase()
            : "";

          // ค้นหาถุงเลือดใน Inventory
          const matchedUnit = cleanBag
            ? inventoryList.find((u) => {
                const uBag = String(u.bagNumber ?? u.BagNumber ?? "")
                  .trim()
                  .toUpperCase();
                return uBag === cleanBag;
              })
            : null;

          // ดึงข้อมูลหมู่เลือด
          const rawBloodType =
            post.bloodType ??
            post.BloodType ??
            post.bloodGroup ??
            post.BloodGroup ??
            matchedUnit?.bloodType ??
            matchedUnit?.BloodType ??
            "";

          const bloodGroup = String(rawBloodType)
            .replace(/^หมู่\s*/i, "")
            .trim();

          // แปลงปีต้นทางให้เป็น ค.ศ. สำหรับ JS Date อย่างถูกต้อง
          const toCeYear = (rawYear) => {
            if (rawYear > 2943) return rawYear - 1086; // กรณีบวก 543 ซ้ำซ้อน (เช่น 3112)
            if (rawYear > 2400) return rawYear - 543; // ปี พ.ศ. (เช่น 2569)
            return rawYear; // ปี ค.ศ. (เช่น 2026)
          };

          // ฟังก์ชันตรวจสอบรูปแบบวันที่ต้นทาง (พ.ศ. หรือ ค.ศ.) และแปลงเป็น JS Date ให้ถูกต้อง
          const parseSafeExpiryDate = (val) => {
            if (!val) return null;
            if (val instanceof Date) {
              if (isNaN(val.getTime())) return null;
              const year = val.getFullYear();
              const ceYear = toCeYear(year);
              if (ceYear !== year) {
                const normalized = new Date(val.getTime());
                normalized.setFullYear(ceYear);
                return isNaN(normalized.getTime()) ? null : normalized;
              }
              return val;
            }

            const str = String(val).trim();
            // ตรวจสอบรูปแบบข้อความ dd/MM/yyyy หรือ [PRC] Exp: dd/MM/yyyy
            const dmyMatch =
              str.match(/Exp:\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i) ||
              str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
            if (dmyMatch) {
              const day = parseInt(dmyMatch[1], 10);
              const month = parseInt(dmyMatch[2], 10) - 1;
              const rawYear = parseInt(dmyMatch[3], 10);
              const ceYear = toCeYear(rawYear);
              const parsed = new Date(ceYear, month, day);
              return isNaN(parsed.getTime()) ? null : parsed;
            }

            // ตรวจสอบกรณีเป็น ISO Date String เช่น "2026-08-31T00:00:00"
            const isoParsed = new Date(str);
            if (!isNaN(isoParsed.getTime())) {
              const year = isoParsed.getFullYear();
              const ceYear = toCeYear(year);
              if (ceYear !== year) {
                isoParsed.setFullYear(ceYear);
              }
              return isNaN(isoParsed.getTime()) ? null : isoParsed;
            }

            return null;
          };

          // ตรวจสอบวันหมดอายุตามลำดับความสัมพันธ์ของระบบเดิม
          let expiryDateObj =
            parseSafeExpiryDate(
              matchedUnit?.expiryDate ?? matchedUnit?.ExpiryDate,
            ) ||
            parseSafeExpiryDate(post.expiryDate ?? post.ExpiryDate) ||
            parseSafeExpiryDate(post.note ?? post.Note);

          if (expiryDateObj && !isNaN(expiryDateObj.getTime()) && bloodGroup) {
            candidates.push({
              post,
              bloodGroup,
              expiryDate: expiryDateObj,
            });
          }
        }

        if (candidates.length === 0) {
          setExchangeAnnouncement(null);
          return;
        }

        // เลือกถุงที่หมดอายุเร็วที่สุด
        candidates.sort(
          (a, b) => a.expiryDate.getTime() - b.expiryDate.getTime(),
        );
        const earliest = candidates[0];

        setExchangeAnnouncement({
          bloodGroup: earliest.bloodGroup,
          expiryDate: earliest.expiryDate,
          formattedExpiryDate: earliest.expiryDate.toLocaleDateString("th-TH"),
        });
      } catch (err) {
        console.error(
          "Error fetching exchange announcements for Dashboard:",
          err,
        );
        if (isMounted) setExchangeAnnouncement(null);
      }
    };

    fetchExchangeAnnouncementData();
    const intervalId = setInterval(fetchExchangeAnnouncementData, 5000);

    return () => {
      isMounted = false;
      clearInterval(intervalId);
    };
  }, [apiBaseUrl, myHospitalId, forceUpdateTick]);

  const handleApproveWithPayload = (requestId, payloadData, isV2 = false) => {
    const endpoint = isV2
      ? `${apiBaseUrl}/api/BloodBank/requests/approve-v2/${requestId}`
      : `${apiBaseUrl}/api/BloodBank/requests/approve/${requestId}`;

    const method = isV2 ? "PUT" : "POST";

    apiFetch(endpoint, {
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

  // HUB_ADMIN คืนสต๊อกเฉพาะใบที่ Approved และเลย Pickup Deadline
  const handleCancelExpiredRequest = async (request) => {
    const requestId = request?.id || request?.Id;
    const rawStatus = request?.status || request?.Status;
    const deadline =
      request?.pickupDeadline ||
      request?.PickupDeadline ||
      request?.pickup_deadline;
    if (
      !requestId ||
      getEffectiveRequestStatus(rawStatus, deadline) !== "expired"
    ) {
      showToast(
        "⚠️ คืนสต๊อกได้เฉพาะใบที่เลย Pickup Deadline และยังไม่ได้เริ่มขนส่ง",
      );
      return;
    }
    if (
      !window.confirm(
        `ใบคำขอ #${requestId} เลยกำหนดรับเลือดแล้ว\n\nระบบจะคืนเฉพาะถุงที่ยังอยู่สถานะ Approved กลับเข้าคลัง HUB\nถุงที่เริ่มขนส่งหรือรับเข้าปลายทางแล้วจะไม่ถูกคืน\n\nยืนยันคืนสต๊อกหรือไม่?`,
      )
    )
      return;
    try {
      const res = await apiFetch(
        `${apiBaseUrl}/api/BloodBank/requests/cancel-expired/${requestId}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            UserId: Number(uId),
            HospitalId: Number(myHospitalId),
            Reason: "เลย Pickup Deadline และโรงพยาบาลปลายทางยังไม่มารับเลือด",
          }),
        },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "ไม่สามารถคืนสต๊อกได้");
      showToast(data.message || "♻️ คืนเลือดเข้าคลัง HUB สำเร็จ");
      setForceUpdateTick((p) => p + 1);
      if (typeof onRefreshHospitals === "function") onRefreshHospitals();
      window.setTimeout(() => window.location.reload(), 500);
    } catch (err) {
      console.error("Cancel expired blood request error:", err);
      showToast(`❌ ${err.message || "ไม่สามารถคืนสต๊อกได้"}`);
    }
  };

  const handleDispatchShipping = (requestId) => {
    apiFetch(`${apiBaseUrl}/api/BloodBank/requests/shipping/${requestId}`, {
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
    const requestType = (
      req?.requestType ||
      req?.RequestType ||
      "Patient"
    ).toLowerCase();
    const bloodType = req?.bloodType || req?.BloodType || "-";
    const productCode = req?.productCode || req?.ProductCode || "-";
    const amount = Number(req?.approvedQuantity || req?.ApprovedQuantity || 0);
    const rawBags = req?.bagNumbers || req?.BagNumbers || [];
    const bagNumbers = Array.isArray(rawBags)
      ? rawBags
      : String(rawBags)
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean);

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
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

    const rows = bagNumbers.length
      ? bagNumbers
          .map(
            (bag, index) => `
          <tr><td>${index + 1}</td><td>${escapeHtml(bag)}</td></tr>
        `,
          )
          .join("")
      : `<tr><td colspan="2">ระบบไม่มีเลขถุงในข้อมูลใบคำขอนี้</td></tr>`;

    const deadline = req?.pickupDeadline || req?.PickupDeadline;
    const deadlineText = deadline
      ? new Date(deadline).toLocaleString("th-TH")
      : "-";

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

  const getMyStockSourceLabel = (src) =>
    getBloodSourceLabel(src, myStockSourceCatalog);

  const handleMyStockChange = (productCode, source, bg, val) => {
    const numVal = val === "" ? 0 : Math.max(0, parseInt(val, 10) || 0);
    setMyStockData((prev) => {
      const product = prev[productCode] || {};
      return {
        ...prev,
        [productCode]: {
          ...product,
          [source]: {
            ...(product[source] || { O: 0, A: 0, B: 0, AB: 0 }),
            [bg]: numVal,
          },
        },
      };
    });
  };

  const saveUpdateStock = () => {
    if (!apiBaseUrl || !myHospitalId) return;

    // ส่งเฉพาะช่อง (ผลิตภัณฑ์ + แหล่ง + หมู่) ที่ผู้ใช้แก้จริง พร้อมระบุ source
    // เพื่อให้ update-quantity เขียนทับเฉพาะแถวของแหล่งนั้น ไม่กระทบแหล่งอื่น
    // และไม่ทับยอดที่ระบบตัดจ่ายไปในระหว่างที่เปิด Modal ค้างไว้
    const payload = [];
    Object.keys(myStockData).forEach((productCode) => {
      const sources = myStockData[productCode] || {};
      Object.keys(sources).forEach((source) => {
        const groups = sources[source] || {};
        const originalGroups = myStockOriginal[productCode]?.[source] || {};
        ["O", "A", "B", "AB"].forEach((bloodGroup) => {
          const rawValue = groups[bloodGroup];
          const quantity =
            rawValue === "" || rawValue === null || rawValue === undefined
              ? 0
              : Math.max(0, Number(rawValue) || 0);
          const originalQuantity = Math.max(
            0,
            Number(originalGroups[bloodGroup]) || 0,
          );

          if (quantity === originalQuantity) return;

          payload.push({
            hospitalId: Number(myHospitalId),
            productType: productCode,
            bloodGroup,
            source,
            quantity,
          });
        });
      });
    });

    if (payload.length === 0) {
      showToast("ℹ️ ไม่มีการเปลี่ยนแปลงยอดคลัง");
      return;
    }

    apiFetch(`${apiBaseUrl}/api/BloodBank/inventory/update-quantity`, {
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
        const res = await apiFetch(`${apiBaseUrl}/api/BloodBank/stock/summary`);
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
        const productCode = String(product || "")
          .trim()
          .toUpperCase();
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
          limitO: Number(raw?.LimitO ?? raw?.limitO ?? raw?.LimitOValue ?? 0),
          minA: Number(raw?.A ?? raw?.a ?? raw?.MinA ?? raw?.minA ?? 0),
          limitA: Number(raw?.LimitA ?? raw?.limitA ?? raw?.LimitAValue ?? 0),
          minB: Number(raw?.B ?? raw?.b ?? raw?.MinB ?? raw?.minB ?? 0),
          limitB: Number(raw?.LimitB ?? raw?.limitB ?? raw?.LimitBValue ?? 0),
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
  const saveMinStock = () => {
    if (!apiBaseUrl) return;

    apiFetch(`${apiBaseUrl}/api/BloodBank/minstock/update`, {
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
      const res = await apiFetch(`${apiBaseUrl}/api/BloodBank/stock/summary`);
      if (!res.ok)
        throw new Error(`โหลดคลังเลือดไม่สำเร็จ (Error ${res.status})`);

      const summaries = await res.json();
      setStockSummaries(summaries);

      const summary = summaries.find(
        (s) => Number(s.hospitalId || s.HospitalId) === Number(myHospitalId),
      );

      const currentStockObj =
        summary?.currentStock || summary?.CurrentStock || {};

      // API ปัจจุบันจัด CurrentStock เป็น Product -> Source -> BloodGroup
      // แยกยอดตาม Source จริงใน DB (ไม่รวมเป็นยอดเดียว) เพื่อให้แก้ไข/ลดยอดได้ตรงแหล่ง
      const readGroups = (src) => {
        const groups = { O: 0, A: 0, B: 0, AB: 0 };
        ["O", "A", "B", "AB"].forEach((bg) => {
          const value = src?.[bg] ?? src?.[bg.toLowerCase()] ?? 0;
          groups[bg] = Math.max(0, Number(value) || 0);
        });
        return groups;
      };

      const isBloodGroupMap = (obj) =>
        obj &&
        typeof obj === "object" &&
        ["O", "A", "B", "AB"].some((bg) =>
          Object.prototype.hasOwnProperty.call(obj, bg),
        );

      // แปลงข้อมูลแต่ละผลิตภัณฑ์เป็น { SOURCE: {O,A,B,AB} }
      const productSourceMaps = {};
      allProducts.forEach((pName) => {
        const productKey = Object.keys(currentStockObj).find(
          (key) => key.toUpperCase() === String(pName).toUpperCase(),
        );
        const rawProduct = productKey ? currentStockObj[productKey] : {};
        const bySource = {};

        if (isBloodGroupMap(rawProduct)) {
          // รูปแบบเก่าที่ไม่มีระดับ Source ให้ถือเป็น CENTER (ตรงกับค่า default ฝั่ง API)
          bySource.CENTER = readGroups(rawProduct);
        } else if (rawProduct && typeof rawProduct === "object") {
          Object.entries(rawProduct).forEach(([srcKey, srcVal]) => {
            if (!srcVal || typeof srcVal !== "object" || Array.isArray(srcVal))
              return;
            const key = String(srcKey).toUpperCase();
            const groups = readGroups(srcVal);
            if (bySource[key]) {
              ["O", "A", "B", "AB"].forEach((bg) => {
                bySource[key][bg] += groups[bg];
              });
            } else {
              bySource[key] = groups;
            }
          });
        }

        productSourceMaps[pName] = bySource;
      });

      // รายชื่อแหล่ง: แหล่งที่โรงพยาบาลเลือกแสดง (ค่าเริ่มต้น CENTER + RED_CROSS)
      // + ทุกแหล่งอื่นที่ยังมียอดอยู่ใน DB ของโรงพยาบาลนี้ (เพื่อไม่ให้ยอดเดิมถูกซ่อน)
      const [catalog, hospitalSourceResult] = await Promise.all([
        fetchBloodSourceCatalog(apiBaseUrl),
        fetchHospitalBloodSources(apiBaseUrl, myHospitalId),
      ]);
      setMyStockSourceCatalog(catalog || []);
      const sourceList = hospitalSourceResult.sources.map((s) => s.code);
      Object.values(productSourceMaps).forEach((bySource) => {
        Object.keys(bySource).forEach((key) => {
          if (!sourceList.includes(key)) sourceList.push(key);
        });
      });

      const initialStock = {};
      const originalStock = {};
      allProducts.forEach((pName) => {
        initialStock[pName] = {};
        originalStock[pName] = {};
        sourceList.forEach((src) => {
          const groups = productSourceMaps[pName]?.[src] || {
            O: 0,
            A: 0,
            B: 0,
            AB: 0,
          };
          initialStock[pName][src] = { ...groups };
          originalStock[pName][src] = { ...groups };
        });
      });

      setMyStockSources(sourceList);
      setMyStockData(initialStock);
      setMyStockOriginal(originalStock);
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

  // ระบุคำขอใหม่จากเวลา CreatedAt เพื่อให้ทุกบัญชีเห็น NEW ตรงกัน
  // และคงการตรวจจับคำขอที่เข้ามาระหว่างเปิด Dashboard ไว้ด้วย
  const isNewRequest = (request) => {
    const requestId = String(request?.id ?? request?.Id ?? "");
    const status = String(
      request?.status ?? request?.Status ?? "",
    ).toLowerCase();
    if (!["submitted", "pending", "acknowledged"].includes(status))
      return false;
    if (requestId && newRequestIds.has(requestId)) return true;

    const createdAt =
      request?.createdAt ??
      request?.CreatedAt ??
      request?.requestedAt ??
      request?.RequestedAt ??
      request?.requestDate ??
      request?.RequestDate;
    if (!createdAt) return false;
    const createdTime = new Date(createdAt).getTime();
    const ageMs = Date.now() - createdTime;
    return (
      Number.isFinite(createdTime) && ageMs >= 0 && ageMs <= 10 * 60 * 1000
    );
  };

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
      // คำขอใหม่ที่ยังรอดำเนินการต้องอยู่บนสุด ไม่ว่าผู้ใช้เลือก sort แบบใด
      const statusA = String(a.status || a.Status || "").toLowerCase();
      const statusB = String(b.status || b.Status || "").toLowerCase();
      const isNewA = isNewRequest(a);
      const isNewB = isNewRequest(b);
      if (isNewA !== isNewB) return isNewA ? -1 : 1;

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
      if (
        sortBy === "time" ||
        sortBy === "oldest-first" ||
        sortBy === "newest-first"
      ) {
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

        const direction = sortBy === "newest-first" ? -1 : 1;
        if (Number.isFinite(dateA) && Number.isFinite(dateB)) {
          return (dateA - dateB) * direction;
        }

        // fallback กรณีไม่มีวันที่
        return (
          (Number(a.id || a.Id || 0) - Number(b.id || b.Id || 0)) * direction
        );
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
    // นับเฉพาะถุงที่ยังอยู่ระหว่างขนส่งจริง
    const allowedStatuses = ["shipping", "dispensed"];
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
    apiFetch(`${apiBaseUrl}/api/BloodBank/requests/reject/${requestId}`, {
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
    apiFetch(`${apiBaseUrl}/api/BloodBank/requests/cancel/${requestId}`, {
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
      mode === "outstanding" ? Math.max(1, outstandingAmount) : requestAmount,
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

  // ---------- Bottom tabs: filter first, paginate second ----------
  const getRowStatus = (row) =>
    String(row?.status ?? row?.Status ?? "")
      .trim()
      .toLowerCase();
  const getRowHospitalId = (row) =>
    row?.hospitalId ??
    row?.HospitalId ??
    row?.requestingHospitalId ??
    row?.RequestingHospitalId;
  const getRowPatientName = (row) =>
    String(row?.patientName ?? row?.PatientName ?? "").toLowerCase();
  const getRowDate = (row, kind) => {
    const keys =
      kind === "cancelled"
        ? [
            "cancelledAt",
            "CancelledAt",
            "rejectedAt",
            "RejectedAt",
            "updatedAt",
            "UpdatedAt",
            "createdAt",
            "CreatedAt",
            "requestedAt",
            "RequestedAt",
          ]
        : [
            "receivedDate",
            "ReceivedDate",
            "shippingDate",
            "ShippingDate",
            "approvedDate",
            "ApprovedDate",
            "updatedAt",
            "UpdatedAt",
            "createdAt",
            "CreatedAt",
            "requestedAt",
            "RequestedAt",
          ];
    for (const key of keys) if (row?.[key]) return row[key];
    return null;
  };
  const matchesDateRange = (row, from, to, kind) => {
    if (!from && !to) return true;
    const raw = getRowDate(row, kind);
    if (!raw) return false;
    const date = new Date(raw);
    if (Number.isNaN(date.getTime())) return false;
    const day = date.toISOString().slice(0, 10);
    return (!from || day >= from) && (!to || day <= to);
  };

  const filteredTrackingItems = historyLogistics.filter((item) => {
    const status = getRowStatus(item);
    if (
      ![
        "approved",
        "shipping",
        "dispensed",
        "received",
        "outstanding",
      ].includes(status)
    )
      return false;
    if (
      trackingSearch.trim() &&
      !getRowPatientName(item).includes(trackingSearch.trim().toLowerCase())
    )
      return false;
    const hospitalId = getRowHospitalId(item);
    if (
      trackingHospital !== "all" &&
      String(hospitalId) !== String(trackingHospital)
    )
      return false;
    return matchesDateRange(item, trackingDateFrom, trackingDateTo, "tracking");
  });
  const filteredCompletedItems = historyLogistics.filter((item) => {
    // ใช้สถานะ Completed จาก Backend เป็นแหล่งอ้างอิงว่าขนส่งสำเร็จแล้ว
    if (getRowStatus(item) !== "completed") return false;
    if (
      trackingSearch.trim() &&
      !getRowPatientName(item).includes(trackingSearch.trim().toLowerCase())
    )
      return false;
    const hospitalId = getRowHospitalId(item);
    if (
      trackingHospital !== "all" &&
      String(hospitalId) !== String(trackingHospital)
    )
      return false;
    return matchesDateRange(item, trackingDateFrom, trackingDateTo, "tracking");
  });
  const filteredOutstandingItems = sortedPendingRequests.filter((row) => {
    const outstandingQty = Number(
      row?.outstandingQuantity ?? row?.OutstandingQuantity ?? 0,
    );
    if (outstandingQty <= 0) return false;
    if (
      outstandingSearch.trim() &&
      !getRowPatientName(row).includes(outstandingSearch.trim().toLowerCase())
    )
      return false;
    const hospitalId = row?.requestingHospitalId ?? row?.RequestingHospitalId;
    if (
      outstandingHospital !== "all" &&
      String(hospitalId) !== String(outstandingHospital)
    )
      return false;
    const product = String(
      row?.productCode ?? row?.ProductCode ?? "",
    ).toUpperCase();
    if (
      outstandingProduct !== "all" &&
      product !== String(outstandingProduct).toUpperCase()
    )
      return false;
    const bloodGroup = String(
      row?.bloodType ?? row?.BloodType ?? "",
    ).toUpperCase();
    if (
      outstandingBloodGroup !== "all" &&
      !bloodGroup.includes(outstandingBloodGroup)
    )
      return false;
    return true;
  });
  const filteredCancelledItems = requests.filter((row) => {
    if (!["rejected", "cancelled"].includes(getRowStatus(row))) return false;
    const hospitalId = row?.requestingHospitalId ?? row?.RequestingHospitalId;
    if (
      cancelHospital !== "all" &&
      String(hospitalId) !== String(cancelHospital)
    )
      return false;
    return matchesDateRange(row, cancelDateFrom, cancelDateTo, "cancelled");
  });

  const paginatedTrackingItems = filteredTrackingItems.slice(
    (trackingPage - 1) * bottomTabPageSize,
    trackingPage * bottomTabPageSize,
  );
  const paginatedCompletedItems = filteredCompletedItems.slice(
    (completedPage - 1) * bottomTabPageSize,
    completedPage * bottomTabPageSize,
  );
  const paginatedOutstandingItems = filteredOutstandingItems.slice(
    (outstandingPage - 1) * bottomTabPageSize,
    outstandingPage * bottomTabPageSize,
  );
  const paginatedCancelledItems = filteredCancelledItems.slice(
    (cancelPage - 1) * bottomTabPageSize,
    cancelPage * bottomTabPageSize,
  );
  const trackingTotalPages = Math.ceil(
    filteredTrackingItems.length / bottomTabPageSize,
  );
  const completedTotalPages = Math.ceil(
    filteredCompletedItems.length / bottomTabPageSize,
  );
  const outstandingTotalPages = Math.ceil(
    filteredOutstandingItems.length / bottomTabPageSize,
  );
  const cancelTotalPages = Math.ceil(
    filteredCancelledItems.length / bottomTabPageSize,
  );

  const handleOpenNotification = async (notification) => {
    const notificationId = notification?.id ?? notification?.Id;
    const requestId = notification?.referenceId ?? notification?.ReferenceId;

    if (!notification?.isRead && !notification?.IsRead && notificationId) {
      try {
        await apiFetch(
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
      setUnreadNotificationCount((prev) =>
        Math.max(
          0,
          prev - (notification?.isRead || notification?.IsRead ? 0 : 1),
        ),
      );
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
      <style>{`
        .dashboard-date-range { flex-wrap: wrap; }
        .dashboard-date-input { display: block; }
        @media (max-width: 600px) {
          .dashboard-date-range {
            width: 100%;
            align-items: center;
            row-gap: 8px;
          }
          .dashboard-date-input {
            width: min(140px, 100%);
            max-width: 100%;
          }
        }
      `}</style>
      <style>{`
        @keyframes crhrbuNewRequestPulse {
          0%, 100% { box-shadow: inset 4px 0 0 #dc2626; }
          50% { box-shadow: inset 4px 0 0 #fca5a5; }
        }
        .crhrbu-new-request-row { animation: crhrbuNewRequestPulse 1.8s ease-in-out infinite; }
        @media (prefers-reduced-motion: reduce) { .crhrbu-new-request-row { animation: none; box-shadow: inset 4px 0 0 #dc2626; } }

        /* Responsive-only rules for the existing Dashboard layout and dialogs. */
        .tab-core { width: 100%; max-width: 100%; min-width: 0; box-sizing: border-box; }
        .tab-core > * { min-width: 0; }
        .tab-core table.modern-white-table { max-width: 100%; }
        .tab-core input, .tab-core select, .tab-core textarea, .tab-core button { max-width: 100%; box-sizing: border-box; }

        @media (max-width: 1024px) {
          .tab-core [style*="width: 900px"],
          .tab-core [style*="width: 850px"],
          .tab-core [style*="width: 700px"],
          .tab-core [style*="width: 650px"],
          .tab-core [style*="width: 550px"],
          .tab-core [style*="width: 460px"],
          .tab-core [style*="width: 400px"] {
            width: calc(100vw - 40px) !important;
            max-width: calc(100vw - 40px) !important;
          }
          .tab-core [style*="grid-template-columns: 350px 1fr"] {
            grid-template-columns: minmax(220px, 0.85fr) minmax(0, 1.15fr) !important;
          }
          .tab-core [style*="grid-template-columns: repeat(4, 1fr)"] {
            grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
          }
          .tab-core [style*="grid-template-columns: repeat(auto-fill, minmax(330px, 1fr))"] {
            grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr)) !important;
          }
          .tab-core [style*="grid-template-columns: repeat(auto-fit, minmax(280px, 1fr))"] {
            grid-template-columns: repeat(auto-fit, minmax(min(100%, 230px), 1fr)) !important;
          }
        }

        @media (max-width: 640px) {
          .tab-core [style*="width: 900px"],
          .tab-core [style*="width: 850px"],
          .tab-core [style*="width: 700px"],
          .tab-core [style*="width: 650px"],
          .tab-core [style*="width: 550px"],
          .tab-core [style*="width: 460px"],
          .tab-core [style*="width: 400px"] {
            width: calc(100vw - 20px) !important;
            max-width: calc(100vw - 20px) !important;
            max-height: calc(100dvh - 20px) !important;
            padding: 16px !important;
            border-radius: 12px !important;
          }
          .tab-core [style*="grid-template-columns: 350px 1fr"] {
            grid-template-columns: minmax(0, 1fr) !important;
            height: auto !important;
            max-height: calc(100dvh - 150px) !important;
            overflow-y: auto !important;
          }
          .tab-core [style*="grid-template-columns: repeat(4, 1fr)"],
          .tab-core [style*="grid-template-columns: 1fr 1fr"] {
            grid-template-columns: minmax(0, 1fr) !important;
          }
          .tab-core [style*="grid-template-columns: repeat(auto-fill, minmax(330px, 1fr))"],
          .tab-core [style*="grid-template-columns: repeat(auto-fit, minmax(280px, 1fr))"] {
            grid-template-columns: minmax(0, 1fr) !important;
          }
          .tab-core [style*="height: 100vh"] {
            height: 100dvh !important;
            min-height: 100svh !important;
          }
        }
      `}</style>
      {/* 🆕 ปุ่มมีอะไรใหม่ → ไปหน้าประวัติเวอร์ชัน (ข้อมูลอยู่ที่ src/data/changelog.js) */}
      <div
        style={{
          display: "flex",
          justifyContent: "flex-end",
          alignItems: "center",
          gap: 8,
          marginBottom: 8,
        }}
      >
        <button
          type="button"
          onClick={() => setCurrentTab?.("version-history")}
          title="ดูประวัติการอัปเดตระบบ"
          style={{
            border: "1px solid #cbd5e1",
            background: "#fff",
            color: "#475569",
            borderRadius: 999,
            padding: "4px 10px",
            fontSize: 11,
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          CRHRBU v{APP_VERSION} · มีอะไรใหม่
        </button>
      </div>

      {/* 📢 แถบประกาศแลกเปลี่ยนเลือดเมื่อมีประกาศที่ยังมีผลอยู่ */}
      {exchangeAnnouncement && (
        <div
          role="alert"
          aria-live="polite"
          className="dashboard-exchange-announcement-banner"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
            background: "linear-gradient(90deg, #fffbeb 0%, #fef3c7 100%)",
            border: "1px solid #fcd34d",
            borderLeft: "5px solid #f59e0b",
            borderRadius: "8px",
            padding: "12px 16px",
            marginBottom: "16px",
            boxShadow: "0 1px 3px rgba(0, 0, 0, 0.05)",
            fontSize: "14px",
            color: "#92400e",
            flexWrap: "wrap",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "10px",
              flex: 1,
              minWidth: "260px",
            }}
          >
            <span
              style={{
                display: "inline-flex",
                color: "#d97706",
                flexShrink: 0,
              }}
            >
              <Icon name="warning" size={20} />
            </span>
            <span style={{ lineHeight: 1.6, fontWeight: 500 }}>
              ขณะนี้มีการประกาศแลกเปลี่ยนเลือด โดยถุงที่จะหมดอายุเร็วที่สุดคือ หมู่{" "}
              {exchangeAnnouncement.bloodGroup} หมดอายุวันที่{" "}
              {exchangeAnnouncement.formattedExpiryDate} กรุณาอ่านรายละเอียดเพิ่มเติมที่
              {typeof setCurrentTab === "function" ? (
                <button
                  type="button"
                  onClick={() => setCurrentTab("inventory")}
                  style={{
                    background: "none",
                    border: "none",
                    padding: "0 4px",
                    margin: 0,
                    font: "inherit",
                    color: "#b45309",
                    textDecoration: "underline",
                    fontWeight: 700,
                    cursor: "pointer",
                    display: "inline",
                  }}
                >
                  หน้ากระดานแลกเปลี่ยนหมู่เลือด
                </button>
              ) : (
                "หน้ากระดานแลกเปลี่ยนหมู่เลือด"
              )}
            </span>
          </div>
          {typeof setCurrentTab === "function" && (
            <button
              type="button"
              onClick={() => setCurrentTab("inventory")}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                background: "#f59e0b",
                color: "#ffffff",
                border: "none",
                padding: "7px 14px",
                borderRadius: "6px",
                fontWeight: 600,
                fontSize: "13px",
                cursor: "pointer",
                flexShrink: 0,
                transition: "background 0.15s ease-in-out",
              }}
              onMouseEnter={(e) =>
                (e.currentTarget.style.background = "#d97706")
              }
              onMouseLeave={(e) =>
                (e.currentTarget.style.background = "#f59e0b")
              }
            >
              <Icon name="package" size={15} /> ไปยังกระดานแลกเปลี่ยน
            </button>
          )}
        </div>
      )}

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
          <Icon
            name="bloodDrop"
            size={18}
            style={{
              display: "inline-block",
              verticalAlign: "middle",
              marginRight: "6px",
            }}
          />
          ปริมาณโลหิตสำรองรวมสะสม เครือข่ายจังหวัดเชียงราย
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
            {soundEnabled ? (
              <>
                <Icon
                  name="bell"
                  size={16}
                  style={{
                    display: "inline-block",
                    verticalAlign: "middle",
                    marginRight: "5px",
                  }}
                />
                เปิดเสียงเตือน
              </>
            ) : (
              <>
                <Icon
                  name="bellOff"
                  size={16}
                  style={{
                    display: "inline-block",
                    verticalAlign: "middle",
                    marginRight: "5px",
                  }}
                />
                ปิดเสียงเตือน
              </>
            )}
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
            <Icon
              name="note"
              size={17}
              style={{
                display: "inline-block",
                verticalAlign: "middle",
                marginRight: "6px",
              }}
            />
            อัปเดตคลังเลือดของฉัน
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
            <Icon
              name="refresh"
              size={17}
              style={{
                display: "inline-block",
                verticalAlign: "middle",
                marginRight: "6px",
              }}
            />
            รีเฟรชข้อมูล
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
            <Icon
              name="eye"
              size={17}
              style={{
                display: "inline-block",
                verticalAlign: "middle",
                marginRight: "6px",
              }}
            />
            ตั้งค่ามุมมองแดชบอร์ด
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
                      <Icon
                        name="bloodDrop"
                        size={15}
                        style={{
                          display: "inline-block",
                          verticalAlign: "middle",
                          marginRight: "4px",
                        }}
                      />
                      {pName}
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
                <Icon
                  name="inbox"
                  size={17}
                  style={{
                    display: "inline-block",
                    verticalAlign: "middle",
                    marginRight: "5px",
                  }}
                />
                ข้อความ{" "}
                {unreadMessageCount > 0 ? `(${unreadMessageCount})` : ""}
              </button>
            </div>
            <div
              style={{ fontSize: "12px", color: "#64748b", marginTop: "4px" }}
            >
              <Icon
                name="calendar"
                size={14}
                style={{
                  display: "inline-block",
                  verticalAlign: "middle",
                  marginRight: "4px",
                }}
              />
              วันนี้{" "}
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
                  <Icon
                    name="inbox"
                    size={18}
                    style={{
                      display: "inline-block",
                      verticalAlign: "middle",
                      marginRight: "6px",
                    }}
                  />
                  Blood Message Center (ยังไม่เปิดอ่าน {unreadMessageCount}{" "}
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
                    const notificationId =
                      notification?.id ?? notification?.Id ?? idx;
                    const isRead = Boolean(
                      notification?.isRead ?? notification?.IsRead,
                    );
                    const title =
                      notification?.title ?? notification?.Title ?? "แจ้งเตือน";
                    const message =
                      notification?.message ?? notification?.Message ?? "";
                    const createdAt =
                      notification?.createdAt ?? notification?.CreatedAt;
                    return (
                      <div
                        key={`notification-${notificationId}`}
                        onClick={() => handleOpenNotification(notification)}
                        style={{
                          padding: "11px 14px",
                          borderBottom: "1px solid #e2e8f0",
                          cursor: "pointer",
                          background: isRead ? "#fff" : "#eff6ff",
                          borderLeft: isRead
                            ? "4px solid transparent"
                            : "4px solid #2563eb",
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
                            {!isRead && (
                              <Icon
                                name="dot"
                                size={9}
                                style={{
                                  display: "inline-block",
                                  verticalAlign: "middle",
                                  marginRight: "6px",
                                }}
                              />
                            )}
                            {title}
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
                          <div
                            style={{
                              fontSize: "9px",
                              color: "#94a3b8",
                              marginTop: "4px",
                            }}
                          >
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
                                await apiFetch(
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
                      <Icon
                        name="arrowLeft"
                        size={15}
                        style={{
                          display: "inline-block",
                          verticalAlign: "middle",
                          marginRight: "5px",
                        }}
                      />
                      คลิกเลือกข้อความจากรายการด้านซ้ายเพื่อดูรายละเอียด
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
                      <div
                        style={{
                          display: "flex",
                          gap: "10px",
                          flexWrap: "wrap",
                          justifyContent: "flex-end",
                        }}
                      >
                        {["submitted", "pending"].includes(
                          String(
                            selectedMessageItem.status ||
                              selectedMessageItem.Status ||
                              "",
                          ).toLowerCase(),
                        ) && (
                          <button
                            onClick={async () => {
                              const reqId =
                                selectedMessageItem.id ||
                                selectedMessageItem.Id;
                              try {
                                const response = await apiFetch(
                                  `${apiBaseUrl}/api/BloodBank/requests/acknowledge/${reqId}?userId=${uId}`,
                                  { method: "PUT" },
                                );
                                if (!response.ok) {
                                  const detail = await response
                                    .text()
                                    .catch(() => "");
                                  throw new Error(
                                    detail || "ไม่สามารถรับทราบคำขอได้",
                                  );
                                }
                                setSelectedMessageItem((current) =>
                                  current
                                    ? {
                                        ...current,
                                        status: "Acknowledged",
                                        Status: "Acknowledged",
                                      }
                                    : current,
                                );
                                showToast("รับทราบคำขอเรียบร้อยแล้ว");
                                if (soundEnabled)
                                  playNotificationSound("approved");
                                setForceUpdateTick((value) => value + 1);
                                if (typeof onRefreshHospitals === "function")
                                  onRefreshHospitals();
                              } catch (err) {
                                showToast(
                                  err?.message || "ไม่สามารถรับทราบคำขอได้",
                                );
                              }
                            }}
                            style={{
                              height: "36px",
                              padding: "0 14px",
                              background: "#0284c7",
                              color: "#fff",
                              border: "none",
                              borderRadius: "6px",
                              fontWeight: "bold",
                              cursor: "pointer",
                              fontSize: "12px",
                            }}
                          >
                            รับทราบคำขอ
                          </button>
                        )}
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
            display: "flex",
            justifyContent: "flex-end",
            alignItems: "center",
            gap: "10px",
            marginBottom: showRequestFilters ? "10px" : "14px",
          }}
        >
          <button
            type="button"
            aria-expanded={showRequestFilters}
            onClick={() => setShowRequestFilters((visible) => !visible)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
              padding: "9px 15px",
              borderRadius: "9px",
              border: showRequestFilters
                ? "1px solid #2563eb"
                : "1px solid #cbd5e1",
              background: showRequestFilters ? "#eff6ff" : "#ffffff",
              color: showRequestFilters ? "#1d4ed8" : "#334155",
              fontSize: "12px",
              fontWeight: 700,
              cursor: "pointer",
              boxShadow: "0 1px 2px rgba(15, 23, 42, 0.04)",
            }}
          >
            <span aria-hidden="true">⚙️</span>
            {showRequestFilters ? "ซ่อนตัวกรอง" : "ตัวกรอง"}
            {(() => {
              const activeCount = [
                searchPatient.trim() !== "",
                filterHospital !== "all",
                filterStatus !== "all",
                requestDateFrom !== "",
                requestDateTo !== "",
                onlyHasDonor,
                onlyEmergency,
              ].filter(Boolean).length;
              return activeCount > 0 ? (
                <span
                  style={{
                    minWidth: "18px",
                    height: "18px",
                    padding: "0 5px",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: "999px",
                    background: "#2563eb",
                    color: "#ffffff",
                    fontSize: "10px",
                  }}
                >
                  {activeCount}
                </span>
              ) : null;
            })()}
            <span aria-hidden="true">{showRequestFilters ? "▴" : "▾"}</span>
          </button>
        </div>

        {showRequestFilters && (
          <div
            style={{
              background: "#ffffff",
              padding: "18px 20px",
              borderRadius: "12px",
              border: "1px solid #e2e8f0",
              boxShadow: "0 1px 3px rgba(0, 0, 0, 0.04)",
              display: "flex",
              flexDirection: "column",
              gap: "16px",
              marginBottom: "14px",
            }}
          >
            {/* Row 1: patient search */}
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "7px",
                maxWidth: "520px",
                width: "100%",
              }}
            >
              <label
                htmlFor="request-patient-search"
                style={{ fontSize: "12px", fontWeight: 700, color: "#334155" }}
              >
                🔎 ค้นหาผู้ป่วย
              </label>
              <input
                id="request-patient-search"
                type="text"
                placeholder="ค้นหาชื่อผู้ป่วย / รหัสคำขอ..."
                value={searchPatient}
                onChange={(e) => setSearchPatient(e.target.value)}
                style={{
                  boxSizing: "border-box",
                  width: "100%",
                  minHeight: "40px",
                  padding: "9px 12px",
                  borderRadius: "8px",
                  border: "1px solid #cbd5e1",
                  fontSize: "13px",
                  outline: "none",
                  backgroundColor: "#f8fafc",
                  color: "#334155",
                }}
              />
            </div>

            {/* Row 2: hospital, status and sorting */}
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
                gap: "12px",
                alignItems: "end",
              }}
            >
              <div
                style={{ display: "flex", flexDirection: "column", gap: "7px" }}
              >
                <label
                  htmlFor="request-hospital-filter"
                  style={{
                    fontSize: "12px",
                    fontWeight: 700,
                    color: "#334155",
                  }}
                >
                  🏥 โรงพยาบาล
                </label>
                <select
                  id="request-hospital-filter"
                  value={filterHospital}
                  onChange={(e) => setFilterHospital(e.target.value)}
                  style={{
                    width: "100%",
                    boxSizing: "border-box",
                    minHeight: "40px",
                    padding: "9px 12px",
                    borderRadius: "8px",
                    fontSize: "13px",
                    border: "1px solid #cbd5e1",
                    backgroundColor: "#f8fafc",
                    color: "#334155",
                    fontWeight: 500,
                    cursor: "pointer",
                    outline: "none",
                  }}
                >
                  <option value="all">โรงพยาบาลทั้งหมด</option>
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
              </div>

              <div
                style={{ display: "flex", flexDirection: "column", gap: "7px" }}
              >
                <label
                  htmlFor="request-status-filter"
                  style={{
                    fontSize: "12px",
                    fontWeight: 700,
                    color: "#334155",
                  }}
                >
                  📋 สถานะ
                </label>
                <select
                  id="request-status-filter"
                  value={filterStatus}
                  onChange={(e) => {
                    setFilterStatus(e.target.value);
                    setCurrentPage(1);
                  }}
                  style={{
                    width: "100%",
                    boxSizing: "border-box",
                    minHeight: "40px",
                    padding: "9px 12px",
                    borderRadius: "8px",
                    fontSize: "13px",
                    border: "1px solid #cbd5e1",
                    backgroundColor: "#f8fafc",
                    color: "#334155",
                    fontWeight: 600,
                    cursor: "pointer",
                    outline: "none",
                  }}
                >
                  <option value="all">สถานะทั้งหมด</option>
                  <option value="pending">⏳ รอจ่าย</option>
                  <option value="approved">✅ อนุมัติแล้ว</option>
                  <option value="shipping">🚚 กำลังขนส่ง</option>
                  <option value="rejected">❌ ปฏิเสธ</option>
                  <option value="outstanding">⚠️ ค้างจ่าย</option>
                  <option value="expired">⌛ หมดอายุ (Expired)</option>
                </select>
              </div>

              <div
                style={{ display: "flex", flexDirection: "column", gap: "7px" }}
              >
                <label
                  htmlFor="request-sort-filter"
                  style={{
                    fontSize: "12px",
                    fontWeight: 700,
                    color: "#334155",
                  }}
                >
                  ↕️ เรียงลำดับ
                </label>
                <select
                  id="request-sort-filter"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  style={{
                    width: "100%",
                    boxSizing: "border-box",
                    minHeight: "40px",
                    padding: "9px 12px",
                    borderRadius: "8px",
                    border: "1px solid #cbd5e1",
                    fontSize: "13px",
                    background: "#f8fafc",
                    fontWeight: 600,
                    color: "#334155",
                    cursor: "pointer",
                  }}
                >
                  <option value="urgency">ความเร่งด่วน</option>
                  <option value="oldest-first">
                    เก่าที่สุด → ใหม่ที่สุด (FIFO)
                  </option>
                  <option value="newest-first">ใหม่ที่สุด → เก่าที่สุด</option>
                  <option value="hb">Hb วิกฤต</option>
                </select>
              </div>
            </div>

            {/* Row 3: request date range */}
            <div
              style={{ display: "flex", flexDirection: "column", gap: "8px" }}
            >
              <div
                style={{ fontSize: "12px", fontWeight: 700, color: "#334155" }}
              >
                📅 ช่วงวันที่ขอเลือด
              </div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  flexWrap: "wrap",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "5px",
                    width: "min(100%, 220px)",
                  }}
                >
                  <label
                    htmlFor="request-date-from"
                    style={{ fontSize: "11px", color: "#64748b" }}
                  >
                    วันที่เริ่มต้น
                  </label>
                  <input
                    id="request-date-from"
                    type="date"
                    aria-label="วันที่ขอเลือดเริ่มต้น"
                    value={requestDateFrom}
                    max={requestDateTo || undefined}
                    onChange={(e) => {
                      setRequestDateFrom(e.target.value);
                      setCurrentPage(1);
                    }}
                    style={{
                      boxSizing: "border-box",
                      width: "100%",
                      minHeight: "40px",
                      padding: "9px 10px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                      fontSize: "13px",
                      backgroundColor: "#f8fafc",
                      color: "#334155",
                    }}
                  />
                </div>
                <span
                  style={{
                    color: "#64748b",
                    fontSize: "12px",
                    paddingTop: "17px",
                  }}
                >
                  ถึง
                </span>
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "5px",
                    width: "min(100%, 220px)",
                  }}
                >
                  <label
                    htmlFor="request-date-to"
                    style={{ fontSize: "11px", color: "#64748b" }}
                  >
                    วันที่สิ้นสุด
                  </label>
                  <input
                    id="request-date-to"
                    type="date"
                    aria-label="วันที่ขอเลือดสิ้นสุด"
                    value={requestDateTo}
                    min={requestDateFrom || undefined}
                    onChange={(e) => {
                      setRequestDateTo(e.target.value);
                      setCurrentPage(1);
                    }}
                    style={{
                      boxSizing: "border-box",
                      width: "100%",
                      minHeight: "40px",
                      padding: "9px 10px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                      fontSize: "13px",
                      backgroundColor: "#f8fafc",
                      color: "#334155",
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Row 4: quick filters and clear */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "10px",
                flexWrap: "wrap",
                borderTop: "1px solid #f1f5f9",
                paddingTop: "14px",
              }}
            >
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
                    padding: "9px 14px",
                    minHeight: "38px",
                    borderRadius: "999px",
                    fontSize: "12px",
                    fontWeight: 600,
                    cursor: "pointer",
                    border: onlyHasDonor
                      ? "1px solid #2563eb"
                      : "1px solid #cbd5e1",
                    background: onlyHasDonor ? "#eff6ff" : "#ffffff",
                    color: onlyHasDonor ? "#1d4ed8" : "#475569",
                  }}
                >
                  <Icon
                    name="family"
                    size={16}
                    style={{
                      display: "inline-block",
                      verticalAlign: "middle",
                      marginRight: "5px",
                    }}
                  />
                  ญาติบริจาค {onlyHasDonor && "✓"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOnlyEmergency(!onlyEmergency);
                    setCurrentPage(1);
                  }}
                  style={{
                    padding: "9px 14px",
                    minHeight: "38px",
                    borderRadius: "999px",
                    fontSize: "12px",
                    fontWeight: 600,
                    cursor: "pointer",
                    border: onlyEmergency
                      ? "1px solid #dc2626"
                      : "1px solid #cbd5e1",
                    background: onlyEmergency ? "#fff5f5" : "#ffffff",
                    color: onlyEmergency ? "#b91c1c" : "#475569",
                  }}
                >
                  <Icon
                    name="alarmClock"
                    size={16}
                    style={{
                      display: "inline-block",
                      verticalAlign: "middle",
                      marginRight: "5px",
                    }}
                  />
                  ด่วนมาก {onlyEmergency && "✓"}
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSearchPatient("");
                  setFilterHospital("all");
                  setFilterStatus("all");
                  setRequestDateFrom("");
                  setRequestDateTo("");
                  setOnlyHasDonor(false);
                  setOnlyEmergency(false);
                  setCurrentPage(1);
                }}
                style={{
                  padding: "9px 14px",
                  minHeight: "38px",
                  borderRadius: "8px",
                  fontSize: "12px",
                  fontWeight: 700,
                  cursor: "pointer",
                  border: "1px solid #cbd5e1",
                  background: "#f8fafc",
                  color: "#475569",
                }}
              >
                ↺ ล้างตัวกรอง
              </button>
            </div>
          </div>
        )}

        {(() => {
          const filteredRequests = sortedPendingRequests.filter((req) => {
            const hId = req.requestingHospitalId || req.RequestingHospitalId;
            const pName = (
              req.patientName ||
              req.PatientName ||
              ""
            ).toLowerCase();
            const reqStatus = (req.status || req.Status || "").toLowerCase();
            const rawRequestDate =
              req.requestDate ||
              req.RequestDate ||
              req.requestedAt ||
              req.RequestedAt ||
              req.createdAt ||
              req.CreatedAt ||
              req.createdDate ||
              req.CreatedDate;
            if (requestDateFrom || requestDateTo) {
              if (!rawRequestDate) return false;
              const parsedRequestDate = new Date(rawRequestDate);
              if (Number.isNaN(parsedRequestDate.getTime())) return false;
              const requestDate = `${parsedRequestDate.getFullYear()}-${String(parsedRequestDate.getMonth() + 1).padStart(2, "0")}-${String(parsedRequestDate.getDate()).padStart(2, "0")}`;
              if (requestDateFrom && requestDate < requestDateFrom)
                return false;
              if (requestDateTo && requestDate > requestDateTo) return false;
            }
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
              req.amount || req.Amount || req.quantity || req.Quantity || 0,
            );
            const approvedForFilter = Number(
              req.approvedQuantity ?? req.ApprovedQuantity ?? 0,
            );
            const outstandingForFilter = Number(
              req.outstandingQuantity ??
                req.OutstandingQuantity ??
                (approvedForFilter > 0
                  ? Math.max(0, reqAmtForFilter - approvedForFilter)
                  : 0),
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
                      <Icon
                        name="hospital"
                        size={15}
                        style={{
                          display: "inline-block",
                          verticalAlign: "middle",
                          marginRight: "4px",
                        }}
                      />
                      ต้นทาง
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
                      <Icon
                        name="family"
                        size={16}
                        style={{
                          display: "inline-block",
                          verticalAlign: "middle",
                          marginRight: "5px",
                        }}
                      />
                      ญาติบริจาค
                    </th>
                    <th
                      style={{
                        padding: "14px 10px",
                        fontSize: "12px",
                        color: "#475569",
                        textAlign: "center",
                      }}
                    >
                      <Icon
                        name="clipboard"
                        size={15}
                        style={{
                          display: "inline-block",
                          verticalAlign: "middle",
                          marginRight: "4px",
                        }}
                      />
                      สถานะ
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
                    const reqPickupDeadline =
                      req.pickupDeadline ||
                      req.PickupDeadline ||
                      req.pickup_deadline;
                    const isExpiredForReturn =
                      user?.role === "HUB_ADMIN" &&
                      getEffectiveRequestStatus(
                        reqStatus,
                        reqPickupDeadline,
                      ) === "expired";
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
                      background: "#ffffff", // O: สีขาว
                      color: "#334155",
                      border: "1px solid #cbd5e1",
                    };
                    if (bType === "A" || bType.startsWith("A "))
                      bgBadgeStyle = {
                        background: "#dbeafe",
                        color: "#1d4ed8",
                        border: "1px solid #93c5fd",
                      };
                    else if (bType === "B" || bType.startsWith("B "))
                      bgBadgeStyle = {
                        background: "#fef3c7",
                        color: "#92400e",
                        border: "1px solid #fcd34d",
                      };
                    else if (bType.includes("AB"))
                      bgBadgeStyle = {
                        background: "#fce7f3",
                        color: "#9d174d",
                        border: "1px solid #f9a8d4",
                      };

                    const reqAmt = getAmountFromReq(req);
                    const appQty = Number(
                      req.approvedQuantity || req.ApprovedQuantity || reqAmt,
                    );
                    const reqOutstandingQty = Number(
                      req.outstandingQuantity ?? req.OutstandingQuantity ?? 0,
                    );
                    const isOutstanding =
                      (reqStatus === "outstanding" ||
                        ((reqStatus === "approved" ||
                          reqStatus === "shipping") &&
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
                        className={
                          isNewRequest(req) && isPendingState
                            ? "crhrbu-new-request-row"
                            : undefined
                        }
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
                          {isNewRequest(req) && isPendingState && (
                            <span
                              style={{
                                marginLeft: 6,
                                display: "inline-block",
                                padding: "2px 5px",
                                borderRadius: 4,
                                background: "#dc2626",
                                color: "#fff",
                                fontSize: 9,
                                fontWeight: 800,
                                letterSpacing: "0.3px",
                              }}
                            >
                              NEW
                            </span>
                          )}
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
                                <Icon
                                  name="package"
                                  size={15}
                                  style={{
                                    display: "inline-block",
                                    verticalAlign: "middle",
                                    marginRight: "4px",
                                  }}
                                />
                                ขอเติมคลังสำรอง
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
                            <Icon
                              name="bloodDrop"
                              size={15}
                              style={{
                                display: "inline-block",
                                verticalAlign: "middle",
                                marginRight: "4px",
                              }}
                            />
                            {bType || "-"}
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
                          <Icon
                            name="bloodDrop"
                            size={15}
                            style={{
                              display: "inline-block",
                              verticalAlign: "middle",
                              marginRight: "4px",
                            }}
                          />
                          {req.productCode || req.ProductCode || "-"}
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
                              <Icon
                                name="family"
                                size={14}
                                style={{
                                  display: "inline-block",
                                  verticalAlign: "middle",
                                  marginRight: "4px",
                                }}
                              />
                              {reqDonors.length} คน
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
                              <Icon
                                name="clipboard"
                                size={15}
                                style={{
                                  display: "inline-block",
                                  verticalAlign: "middle",
                                  marginRight: "4px",
                                }}
                              />
                              Timeline
                            </button>

                            {user?.role === "HUB_ADMIN" && (
                              <>
                                {(reqStatus === "submitted" ||
                                  reqStatus === "pending") && (
                                  <button
                                    onClick={() => {
                                      const reqId = req.id || req.Id;
                                      apiFetch(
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

                                {isExpiredForReturn && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleCancelExpiredRequest(req)
                                    }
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
                                      whiteSpace: "nowrap",
                                    }}
                                    title="คืนถุงเลือดที่เลยกำหนดรับกลับเข้าคลัง HUB"
                                  >
                                    ♻️ คืนสต๊อก
                                  </button>
                                )}

                                {reqStatus === "approved" &&
                                  !isExpiredForReturn && (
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
                                      <Icon
                                        name="deliveryTruck"
                                        size={15}
                                        style={{
                                          display: "inline-block",
                                          verticalAlign: "middle",
                                          marginRight: "4px",
                                        }}
                                      />
                                      ส่งขนส่ง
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
                                  <Icon
                                    name="printer"
                                    size={15}
                                    style={{
                                      display: "inline-block",
                                      verticalAlign: "middle",
                                      marginRight: "4px",
                                    }}
                                  />
                                  ใบเบิก พขร.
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
                                  <Icon
                                    name="close"
                                    size={15}
                                    style={{
                                      display: "inline-block",
                                      verticalAlign: "middle",
                                      marginRight: "4px",
                                    }}
                                  />
                                  ยกเลิกคำขอ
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
          <Icon
            name="deliveryTruck"
            size={18}
            style={{
              display: "inline-block",
              verticalAlign: "middle",
              marginRight: "6px",
            }}
          />
          Approved Tracking & Logistics
        </button>
        <button
          onClick={() => {
            setActiveBottomTab("completed");
            setCompletedPage(1);
          }}
          style={{
            padding: "10px 18px",
            borderRadius: "8px",
            border: "none",
            background: activeBottomTab === "completed" ? "#15803d" : "#f1f5f9",
            color: activeBottomTab === "completed" ? "#fff" : "#475569",
            fontWeight: "bold",
            fontSize: "13px",
            cursor: "pointer",
          }}
        >
          <Icon
            name="check"
            size={18}
            style={{
              display: "inline-block",
              verticalAlign: "middle",
              marginRight: "6px",
            }}
          />
          Completed Tracking ({filteredCompletedItems.length})
        </button>
        {String(user?.role || "").toUpperCase() !== "HUB_ADMIN" && (
          <button
            onClick={() => setActiveBottomTab("receive")}
            style={{
              padding: "10px 18px",
              borderRadius: "8px",
              border: "none",
              background: activeBottomTab === "receive" ? "#15803d" : "#f1f5f9",
              color: activeBottomTab === "receive" ? "#fff" : "#475569",
              fontWeight: "bold",
              fontSize: "13px",
              cursor: "pointer",
            }}
          >
            <Icon
              name="camera"
              size={18}
              style={{
                display: "inline-block",
                verticalAlign: "middle",
                marginRight: "6px",
              }}
            />
            รอตรวจรับเลือด{" "}
            {receivePendingRequests.length > 0
              ? `(${receivePendingRequests.length})`
              : ""}
          </button>
        )}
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

      {activeBottomTab === "receive" &&
        String(user?.role || "").toUpperCase() !== "HUB_ADMIN" && (
          <div
            style={{
              background: "#f0fdf4",
              border: "1px solid #bbf7d0",
              borderRadius: "12px",
              padding: "18px",
              marginBottom: "20px",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "10px",
                flexWrap: "wrap",
                marginBottom: "14px",
              }}
            >
              <div>
                <h3 style={{ margin: 0, color: "#166534" }}>
                  รับเลือดเข้าคลังโรงพยาบาล
                </h3>
                <div
                  style={{
                    fontSize: "12px",
                    color: "#166534",
                    marginTop: "4px",
                  }}
                >
                  เลือกใบจ่าย แล้วสแกนถุงเลือดต่อเนื่อง ก่อนยืนยันรับเป็นชุด
                </div>
              </div>
              <button
                onClick={fetchReceivePendingRequests}
                disabled={receiveLoading}
                style={{
                  padding: "8px 12px",
                  border: "1px solid #86efac",
                  borderRadius: "7px",
                  background: "#fff",
                  cursor: "pointer",
                }}
              >
                {receiveLoading ? "กำลังโหลด..." : "รีเฟรชรายการ"}
              </button>
            </div>
            {receiveLoading ? (
              <p>กำลังโหลดรายการรอตรวจรับ...</p>
            ) : receivePendingRequests.length === 0 ? (
              <div
                style={{
                  background: "#fff",
                  borderRadius: "8px",
                  padding: "18px",
                  color: "#64748b",
                  textAlign: "center",
                }}
              >
                ไม่มีรายการรอตรวจรับเลือด
              </div>
            ) : (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                  gap: "12px",
                }}
              >
                {receivePendingRequests.map((item) => (
                  <div
                    key={item.requestId}
                    style={{
                      background: "#fff",
                      border: "1px solid #d1fae5",
                      borderRadius: "9px",
                      padding: "14px",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: "8px",
                        alignItems: "center",
                      }}
                    >
                      <strong>ใบจ่าย #{item.requestId}</strong>
                      <span
                        style={{
                          background: "#fef3c7",
                          color: "#92400e",
                          padding: "3px 7px",
                          borderRadius: "5px",
                          fontSize: "11px",
                        }}
                      >
                        รอตรวจรับ
                      </span>
                    </div>
                    <div style={{ marginTop: "8px", fontSize: "13px" }}>
                      ต้นทาง:{" "}
                      {item.sourceHospitalName ||
                        `รพ. #${item.sourceHospitalId || 1}`}
                    </div>
                    <div style={{ fontSize: "13px" }}>
                      ชนิดเลือด: {item.bloodType || "-"} /{" "}
                      {item.productCode || "-"}
                    </div>
                    <div style={{ fontSize: "13px" }}>
                      ถุงที่รอตรวจรับ:{" "}
                      <strong>{(item.units || []).length}</strong> ถุง
                    </div>
                    <button
                      onClick={() => {
                        setReceiveSelectedRequest(item);
                        setReceiveScannedBags([]);
                        setReceiveExpiryDates({});
                        setReceiveBagInput("");
                      }}
                      style={{
                        marginTop: "12px",
                        width: "100%",
                        padding: "9px",
                        background: "#16a34a",
                        color: "#fff",
                        border: "none",
                        borderRadius: "7px",
                        fontWeight: "bold",
                        cursor: "pointer",
                      }}
                    >
                      เปิดตรวจรับ / สแกนถุง
                    </button>
                  </div>
                ))}
              </div>
            )}
            {receiveSelectedRequest && (
              <div
                style={{
                  marginTop: "18px",
                  background: "#fff",
                  border: "1px solid #86efac",
                  borderRadius: "10px",
                  padding: "16px",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: "8px",
                    flexWrap: "wrap",
                    alignItems: "center",
                  }}
                >
                  <h4 style={{ margin: 0 }}>
                    ตรวจรับใบจ่าย #{receiveSelectedRequest.requestId}
                  </h4>
                  <span style={{ fontWeight: "bold", color: "#15803d" }}>
                    {receiveScannedBags.length} /{" "}
                    {(receiveSelectedRequest.units || []).length} ถุงที่สแกน
                  </span>
                </div>
                <form
                  onSubmit={addReceiveScannedBag}
                  style={{ display: "flex", gap: "8px", marginTop: "12px" }}
                >
                  <input
                    ref={receiveBagInputRef}
                    value={receiveBagInput}
                    onChange={(e) => setReceiveBagInput(e.target.value)}
                    placeholder="สแกนบาร์โค้ดถุงเลือดแล้วกด Enter"
                    style={{
                      flex: 1,
                      minWidth: 0,
                      padding: "11px",
                      border: "2px solid #22c55e",
                      borderRadius: "7px",
                      fontWeight: "bold",
                    }}
                  />
                  <button
                    type="submit"
                    style={{
                      padding: "0 16px",
                      border: "none",
                      borderRadius: "7px",
                      background: "#15803d",
                      color: "#fff",
                      fontWeight: "bold",
                    }}
                  >
                    เพิ่ม
                  </button>
                </form>
                <div
                  style={{
                    marginTop: "8px",
                    color: "#92400e",
                    fontSize: "11px",
                  }}
                >
                  หากวันหมดอายุยังไม่เคยยืนยันในคลังต้นทาง
                  ให้กรอกวันหมดอายุตามฉลากจริงของถุงนั้นก่อนยืนยันรับ
                </div>
                <div style={{ marginTop: "12px", overflowX: "auto" }}>
                  <table
                    style={{
                      width: "100%",
                      borderCollapse: "collapse",
                      fontSize: "12px",
                    }}
                  >
                    <thead>
                      <tr style={{ background: "#f0fdf4", textAlign: "left" }}>
                        <th style={{ padding: "8px" }}>หมายเลขถุง</th>
                        <th style={{ padding: "8px" }}>ผลิตภัณฑ์</th>
                        <th style={{ padding: "8px" }}>หมู่เลือด</th>
                        <th style={{ padding: "8px" }}>วันหมดอายุ</th>
                        <th style={{ padding: "8px" }}>ผลตรวจ</th>
                        <th style={{ padding: "8px" }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {(receiveSelectedRequest.units || []).map((unit) => {
                        const bag = String(
                          unit.bagNumber || unit.BagNumber || "",
                        )
                          .trim()
                          .toUpperCase();
                        const scanned = receiveScannedBags.includes(bag);
                        return (
                          <tr
                            key={bag}
                            style={{ borderBottom: "1px solid #e2e8f0" }}
                          >
                            <td
                              style={{
                                padding: "8px",
                                fontFamily: "monospace",
                                fontWeight: "bold",
                              }}
                            >
                              {bag}
                            </td>
                            <td style={{ padding: "8px" }}>
                              {unit.productCode || "-"}
                            </td>
                            <td style={{ padding: "8px" }}>
                              {unit.bloodType || "-"}
                            </td>
                            <td style={{ padding: "8px" }}>
                              {unit.expiryDateVerified ? (
                                unit.expiryDate ? (
                                  new Date(unit.expiryDate).toLocaleDateString(
                                    "th-TH",
                                  )
                                ) : (
                                  "ไม่ระบุ"
                                )
                              ) : (
                                <input
                                  type="date"
                                  aria-label={`วันหมดอายุ ${bag}`}
                                  value={receiveExpiryDates[bag] || ""}
                                  onChange={(e) =>
                                    setReceiveExpiryDates((prev) => ({
                                      ...prev,
                                      [bag]: e.target.value,
                                    }))
                                  }
                                  style={{
                                    padding: "5px",
                                    border: "1px solid #f59e0b",
                                    borderRadius: "5px",
                                    minWidth: "135px",
                                  }}
                                />
                              )}
                            </td>
                            <td
                              style={{
                                padding: "8px",
                                color: scanned ? "#15803d" : "#64748b",
                                fontWeight: "bold",
                              }}
                            >
                              {scanned ? "สแกนแล้ว" : "รอสแกน"}
                            </td>
                            <td style={{ padding: "8px" }}>
                              {scanned ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setReceiveScannedBags((prev) =>
                                      prev.filter((value) => value !== bag),
                                    )
                                  }
                                  style={{
                                    border: "none",
                                    background: "#fee2e2",
                                    color: "#b91c1c",
                                    padding: "4px 7px",
                                    borderRadius: "4px",
                                    cursor: "pointer",
                                  }}
                                >
                                  ยกเลิก
                                </button>
                              ) : null}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: "10px",
                    flexWrap: "wrap",
                    marginTop: "14px",
                  }}
                >
                  <button
                    onClick={() => {
                      setReceiveSelectedRequest(null);
                      setReceiveScannedBags([]);
                      setReceiveBagInput("");
                    }}
                    style={{
                      padding: "9px 14px",
                      border: "1px solid #cbd5e1",
                      background: "#fff",
                      borderRadius: "7px",
                      cursor: "pointer",
                    }}
                  >
                    ปิดรายการ
                  </button>
                  <button
                    onClick={confirmReceiveScannedBags}
                    disabled={
                      receiveScannedBags.length === 0 || isReceivingBags
                    }
                    style={{
                      padding: "10px 16px",
                      border: "none",
                      background:
                        receiveScannedBags.length > 0 && !isReceivingBags
                          ? "#16a34a"
                          : "#cbd5e1",
                      color: "#fff",
                      borderRadius: "7px",
                      fontWeight: "bold",
                      cursor:
                        receiveScannedBags.length > 0 && !isReceivingBags
                          ? "pointer"
                          : "not-allowed",
                    }}
                  >
                    {isReceivingBags
                      ? "กำลังบันทึก..."
                      : `ยืนยันรับเลือด ${receiveScannedBags.length} ถุง`}
                  </button>
                </div>
                <div
                  style={{
                    marginTop: "8px",
                    color: "#64748b",
                    fontSize: "11px",
                  }}
                >
                  สามารถรับบางส่วนได้
                  ระบบจะตัดยอดเฉพาะถุงที่สแกนและยืนยันเท่านั้น
                </div>
              </div>
            )}
          </div>
        )}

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
              placeholder="ค้นหาผู้ป่วย..."
              value={trackingSearch}
              onChange={(e) => {
                setTrackingSearch(e.target.value);
                setTrackingPage(1);
                setCompletedPage(1);
              }}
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
              onChange={(e) => {
                setTrackingHospital(e.target.value);
                setTrackingPage(1);
                setCompletedPage(1);
              }}
              style={{
                padding: "6px 10px",
                borderRadius: "6px",
                border: "1px solid #cbd5e1",
                fontSize: "12px",
                maxWidth: "100%",
                minWidth: 0,
                boxSizing: "border-box",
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
              className="dashboard-date-range"
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                fontSize: "12px",
                color: "#475569",
                flexWrap: "wrap",
                minWidth: 0,
                maxWidth: "100%",
              }}
            >
              <span style={{ flex: "0 0 auto" }}>
                <Icon
                  name="calendar"
                  size={14}
                  style={{
                    display: "inline-block",
                    verticalAlign: "middle",
                    marginRight: "4px",
                  }}
                />
                จาก:
              </span>
              <input
                type="date"
                value={trackingDateFrom}
                onChange={(e) => {
                  setTrackingDateFrom(e.target.value);
                  setTrackingPage(1);
                  setCompletedPage(1);
                }}
                className="dashboard-date-input"
                style={{
                  padding: "5px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  width: "140px",
                  maxWidth: "100%",
                  minWidth: 0,
                  boxSizing: "border-box",
                  fontSize: "12px",
                }}
              />
              <span>ถึง:</span>
              <input
                type="date"
                value={trackingDateTo}
                onChange={(e) => {
                  setTrackingDateTo(e.target.value);
                  setTrackingPage(1);
                  setCompletedPage(1);
                }}
                className="dashboard-date-input"
                style={{
                  padding: "5px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  width: "140px",
                  maxWidth: "100%",
                  minWidth: 0,
                  boxSizing: "border-box",
                  fontSize: "12px",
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
              overflowX: "auto",
              overflowY: "visible",
              marginBottom: "20px",
              boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
            }}
          >
            <table
              className="modern-white-table"
              style={{ width: "100%", minWidth: "900px" }}
            >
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
                    <Icon
                      name="deliveryTruck"
                      size={18}
                      style={{
                        display: "inline-block",
                        verticalAlign: "middle",
                        marginRight: "6px",
                      }}
                    />
                    Logistics Tracking Timeline
                  </th>
                  <th style={{ padding: "12px 8px", color: "#15803d" }}>
                    ถุงเลือดที่จัดจ่าย
                  </th>
                </tr>
              </thead>
              <tbody>
                {paginatedTrackingItems.map((item, idx) => {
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
                    <tr key={idx} style={{ borderBottom: "1px solid #f1f5f9" }}>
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
                          {item.patientName || item.PatientName || "สำรองคลัง"}
                        </div>
                        <div
                          style={{
                            fontSize: "11px",
                            color: "#0369a1",
                            marginTop: "2px",
                          }}
                        >
                          <Icon
                            name="hospital"
                            size={15}
                            style={{
                              display: "inline-block",
                              verticalAlign: "middle",
                              marginRight: "4px",
                            }}
                          />
                          {getHospitalName(targetHospId)}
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
                            {step >= 2 ? (
                              step === 2 ? (
                                <Icon name="deliveryTruck" size={14} />
                              ) : (
                                <Icon name="check" size={14} />
                              )
                            ) : (
                              <span
                                aria-hidden="true"
                                style={{
                                  width: "11px",
                                  height: "11px",
                                  border: "1px solid #cbd5e1",
                                  borderRadius: "50%",
                                  display: "inline-block",
                                }}
                              />
                            )}{" "}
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
                            {step >= 3 ? (
                              <Icon name="hospital" size={14} />
                            ) : (
                              <span
                                aria-hidden="true"
                                style={{
                                  width: "11px",
                                  height: "11px",
                                  border: "1px solid #cbd5e1",
                                  borderRadius: "50%",
                                  display: "inline-block",
                                }}
                              />
                            )}{" "}
                            รับเข้าคลังปลายทาง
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
            <BottomTabPagination
              page={trackingPage}
              totalPages={trackingTotalPages}
              totalItems={filteredTrackingItems.length}
              pageSize={bottomTabPageSize}
              onPageChange={setTrackingPage}
            />
          </div>
        </div>
      )}

      {activeBottomTab === "completed" && (
        <div
          style={{
            background: "#fff",
            border: "1px solid #bbf7d0",
            borderRadius: "10px",
            overflow: "hidden",
            marginBottom: "20px",
            boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
          }}
        >
          <div
            style={{
              padding: "14px 16px",
              background: "#f0fdf4",
              borderBottom: "1px solid #bbf7d0",
              color: "#166534",
              fontWeight: "bold",
            }}
          >
            ประวัติการขนส่งสำเร็จและรับเข้าคลังปลายทางครบแล้ว
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="modern-white-table" style={{ width: "100%" }}>
              <thead>
                <tr style={{ background: "#f0fdf4" }}>
                  <th style={{ padding: "12px 8px", color: "#166534" }}>
                    รหัสคำขอ
                  </th>
                  <th style={{ padding: "12px 8px", color: "#166534" }}>
                    ข้อมูลผู้ป่วย / รพ.
                  </th>
                  <th style={{ padding: "12px 8px", color: "#166534" }}>
                    จำนวนรับเข้าคลัง
                  </th>
                  <th style={{ padding: "12px 8px", color: "#166534" }}>
                    ถุงเลือด
                  </th>
                  <th style={{ padding: "12px 8px", color: "#166534" }}>
                    วันที่รับเข้า
                  </th>
                  <th style={{ padding: "12px 8px", color: "#166534" }}>
                    สถานะ
                  </th>
                </tr>
              </thead>
              <tbody>
                {paginatedCompletedItems.map((item) => {
                  const id =
                    item.requestId ?? item.RequestId ?? item.id ?? item.Id;
                  const bags =
                    item.bagNumbers ??
                    item.BagNumbers ??
                    item.dispensedUnits ??
                    item.DispensedUnits ??
                    [];
                  const bagList = Array.isArray(bags)
                    ? bags
                        .map((b) =>
                          typeof b === "string"
                            ? b
                            : (b?.bagNumber ?? b?.BagNumber ?? ""),
                        )
                        .filter(Boolean)
                    : [];
                  const receivedQty = Number(
                    item.receivedQuantity ??
                      item.ReceivedQuantity ??
                      bagList.length ??
                      0,
                  );
                  const receivedDate =
                    item.receivedDate ??
                    item.ReceivedDate ??
                    item.updatedAt ??
                    item.UpdatedAt;
                  const hospitalId = getRowHospitalId(item);
                  return (
                    <tr key={id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                      <td
                        style={{
                          padding: "12px 8px",
                          fontSize: "12px",
                          fontWeight: "bold",
                        }}
                      >
                        #{id}
                      </td>
                      <td style={{ padding: "12px 8px", fontSize: "12px" }}>
                        <div style={{ fontWeight: "bold" }}>
                          {item.patientName ?? item.PatientName ?? "สำรองคลัง"}
                        </div>
                        <div
                          style={{
                            fontSize: "11px",
                            color: "#0369a1",
                            marginTop: "2px",
                          }}
                        >
                          {getHospitalName(hospitalId)}
                        </div>
                      </td>
                      <td
                        style={{
                          padding: "12px 8px",
                          fontSize: "12px",
                          color: "#166534",
                          fontWeight: "bold",
                        }}
                      >
                        {receivedQty} ถุง
                      </td>
                      <td
                        style={{
                          padding: "12px 8px",
                          fontSize: "11px",
                          fontFamily: "monospace",
                          color: "#2563eb",
                          fontWeight: "bold",
                        }}
                      >
                        {bagList.length
                          ? bagList.join(", ")
                          : (item.bagNumber ?? item.BagNumber ?? "-")}
                      </td>
                      <td style={{ padding: "12px 8px", fontSize: "12px" }}>
                        {receivedDate
                          ? new Date(receivedDate).toLocaleString("th-TH")
                          : "-"}
                      </td>
                      <td style={{ padding: "12px 8px" }}>
                        <span
                          style={{
                            display: "inline-block",
                            padding: "4px 8px",
                            borderRadius: "6px",
                            background: "#dcfce7",
                            color: "#166534",
                            fontSize: "11px",
                            fontWeight: "bold",
                          }}
                        >
                          <Icon
                            name="check"
                            size={13}
                            style={{
                              display: "inline-block",
                              verticalAlign: "middle",
                              marginRight: "4px",
                            }}
                          />
                          Completed
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {paginatedCompletedItems.length === 0 && (
                  <tr>
                    <td
                      colSpan={6}
                      style={{
                        padding: "28px",
                        textAlign: "center",
                        color: "#64748b",
                      }}
                    >
                      ยังไม่มีประวัติการขนส่งที่สถานะ Completed
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <BottomTabPagination
            page={completedPage}
            totalPages={completedTotalPages}
            totalItems={filteredCompletedItems.length}
            pageSize={bottomTabPageSize}
            onPageChange={setCompletedPage}
          />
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
              placeholder="ค้นหาผู้ป่วย..."
              value={outstandingSearch}
              onChange={(e) => {
                setOutstandingSearch(e.target.value);
                setOutstandingPage(1);
              }}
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
              onChange={(e) => {
                setOutstandingHospital(e.target.value);
                setOutstandingPage(1);
              }}
              style={{
                padding: "6px 10px",
                borderRadius: "6px",
                border: "1px solid #cbd5e1",
                fontSize: "12px",
                maxWidth: "100%",
                minWidth: 0,
                boxSizing: "border-box",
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
              onChange={(e) => {
                setOutstandingProduct(e.target.value);
                setOutstandingPage(1);
              }}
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
              onChange={(e) => {
                setOutstandingBloodGroup(e.target.value);
                setOutstandingPage(1);
              }}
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
              marginBottom: "30px",
              boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
              minWidth: 0,
            }}
          >
            <div
              style={{
                width: "100%",
                maxWidth: "100%",
                overflowX: "auto",
                WebkitOverflowScrolling: "touch",
              }}
            >
              <table
                className="modern-white-table"
                style={{ width: "100%", minWidth: "900px" }}
              >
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
                    <th
                      style={{
                        padding: "12px 8px",
                        color: "#c2410c",
                        textAlign: "center",
                      }}
                    >
                      การดำเนินการ
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedOutstandingItems.map((item, idx) => {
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
                            ค้างจ่าย:{" "}
                            <Icon
                              name="warning"
                              size={13}
                              style={{
                                display: "inline-block",
                                verticalAlign: "middle",
                                marginRight: "3px",
                              }}
                            />
                            {outstandingQty} ถุง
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
                              onClick={() =>
                                openApproveModal(item, "outstanding")
                              }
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
                              <Icon
                                name="bloodDrop"
                                size={15}
                                style={{
                                  display: "inline-block",
                                  verticalAlign: "middle",
                                  marginRight: "4px",
                                }}
                              />
                              จ่ายเพิ่ม {outstandingQty}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <BottomTabPagination
              page={outstandingPage}
              totalPages={outstandingTotalPages}
              totalItems={filteredOutstandingItems.length}
              pageSize={bottomTabPageSize}
              onPageChange={setOutstandingPage}
            />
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
              onChange={(e) => {
                setCancelHospital(e.target.value);
                setCancelPage(1);
              }}
              style={{
                padding: "6px 10px",
                borderRadius: "6px",
                border: "1px solid #cbd5e1",
                fontSize: "12px",
                maxWidth: "100%",
                minWidth: 0,
                boxSizing: "border-box",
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
              className="dashboard-date-range"
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                fontSize: "12px",
                color: "#475569",
                flexWrap: "wrap",
                minWidth: 0,
                maxWidth: "100%",
              }}
            >
              <span style={{ flex: "0 0 auto" }}>
                <Icon
                  name="calendar"
                  size={14}
                  style={{
                    display: "inline-block",
                    verticalAlign: "middle",
                    marginRight: "4px",
                  }}
                />
                จาก:
              </span>
              <input
                type="date"
                value={cancelDateFrom}
                onChange={(e) => {
                  setCancelDateFrom(e.target.value);
                  setCancelPage(1);
                }}
                className="dashboard-date-input"
                style={{
                  padding: "5px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  width: "140px",
                  maxWidth: "100%",
                  minWidth: 0,
                  boxSizing: "border-box",
                  fontSize: "12px",
                }}
              />
              <span>ถึง:</span>
              <input
                type="date"
                value={cancelDateTo}
                onChange={(e) => {
                  setCancelDateTo(e.target.value);
                  setCancelPage(1);
                }}
                className="dashboard-date-input"
                style={{
                  padding: "5px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  width: "140px",
                  maxWidth: "100%",
                  minWidth: 0,
                  boxSizing: "border-box",
                  fontSize: "12px",
                }}
              />
            </div>
          </div>

          <div
            style={{
              background: "#fff",
              border: "1px solid #fecaca",
              borderRadius: "10px",
              overflowX: "auto",
              overflowY: "visible",
              boxShadow: "0 1px 3px rgba(0,0,0,0.02)",
            }}
          >
            <table
              className="modern-white-table"
              style={{ width: "100%", minWidth: "900px" }}
            >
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
                {paginatedCancelledItems.map((item, idx) => {
                  const actualReason =
                    item.rejectionReason ??
                    item.RejectionReason ??
                    item.cancelReason ??
                    item.CancelReason ??
                    item.rejectReason ??
                    item.RejectReason ??
                    "-";

                  return (
                    <tr key={idx} style={{ borderBottom: "1px solid #f1f5f9" }}>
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
            <BottomTabPagination
              page={cancelPage}
              totalPages={cancelTotalPages}
              totalItems={filteredCancelledItems.length}
              pageSize={bottomTabPageSize}
              onPageChange={setCancelPage}
            />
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
                <Icon
                  name="family"
                  size={17}
                  style={{
                    display: "inline-block",
                    verticalAlign: "middle",
                    marginRight: "6px",
                  }}
                />
                ข้อมูลญาติผู้บริจาคโลหิตทดแทน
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
                      <Icon
                        name="user"
                        size={14}
                        style={{
                          display: "inline-block",
                          verticalAlign: "middle",
                          marginRight: "4px",
                        }}
                      />
                      {relName}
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
            <div
              style={{
                ...overlayStyle,
                padding: "16px",
                boxSizing: "border-box",
                background: "rgba(15, 23, 42, 0.68)",
                backdropFilter: "blur(3px)",
              }}
            >
              <div
                style={{
                  background: "#ffffff",
                  padding: "24px",
                  borderRadius: "20px",
                  width: "min(640px, calc(100vw - 32px))",
                  maxHeight: "calc(100vh - 32px)",
                  overflowY: "auto",
                  boxSizing: "border-box",
                  textAlign: "left",
                  border: "1px solid rgba(226, 232, 240, 0.9)",
                  boxShadow:
                    "0 28px 80px rgba(15, 23, 42, 0.28), 0 8px 24px rgba(15, 23, 42, 0.12)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    marginBottom: "18px",
                    paddingBottom: "16px",
                    borderBottom: "1px solid #e2e8f0",
                  }}
                >
                  <div
                    style={{
                      width: "44px",
                      height: "44px",
                      flex: "0 0 44px",
                      borderRadius: "14px",
                      display: "grid",
                      placeItems: "center",
                      color: "#ffffff",
                      background: "linear-gradient(135deg, #2563eb, #1d4ed8)",
                      boxShadow: "0 6px 14px rgba(37, 99, 235, 0.22)",
                    }}
                  >
                    <Icon name="droplet" size={22} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <h3
                      style={{
                        margin: "0 0 4px 0",
                        color: "#0f172a",
                        fontSize: "19px",
                        lineHeight: 1.3,
                        fontWeight: 800,
                        letterSpacing: "-0.2px",
                      }}
                    >
                      {isOutstandingMode ? (
                        <>
                          <Icon
                            name="bloodDrop"
                            size={15}
                            style={{
                              display: "inline-block",
                              verticalAlign: "middle",
                              marginRight: "4px",
                            }}
                          />
                          อนุมัติจ่าย Outstanding เพิ่ม
                        </>
                      ) : (
                        <>
                          <Icon
                            name="bolt"
                            size={15}
                            style={{
                              display: "inline-block",
                              verticalAlign: "middle",
                              marginRight: "4px",
                            }}
                          />
                          อนุมัติจัดจ่ายเลือด
                        </>
                      )}
                    </h3>
                    <div
                      style={{
                        color: "#64748b",
                        fontSize: "12px",
                        lineHeight: 1.5,
                      }}
                    >
                      ตรวจสอบจำนวน ระบุจำนวนที่จะจ่าย
                      และสแกนถุงเลือดให้ครบก่อนยืนยัน
                    </div>
                  </div>
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "12px",
                    marginBottom: "12px",
                  }}
                >
                  <div
                    style={{
                      fontSize: "12px",
                      fontWeight: 800,
                      color: "#334155",
                    }}
                  >
                    ขั้นตอนการจ่ายเลือด
                  </div>
                  <div
                    style={{
                      fontSize: "11px",
                      color: "#1d4ed8",
                      background: "#eff6ff",
                      border: "1px solid #bfdbfe",
                      borderRadius: "999px",
                      padding: "5px 10px",
                      fontWeight: 700,
                    }}
                  >
                    สแกนต่อเนื่อง · บันทึกครั้งเดียว
                  </div>
                </div>
                <div
                  style={{
                    marginBottom: "16px",
                    background: "#f8fafc",
                    padding: "16px",
                    borderRadius: "14px",
                    border: "1px solid #e2e8f0",
                    textAlign: "left",
                    display: "flex",
                    flexDirection: "column",
                    gap: "16px",
                  }}
                >
                  <div>
                    <label
                      style={{
                        fontSize: "12px",
                        fontWeight: 800,
                        color: "#475569",
                        display: "block",
                        marginBottom: "4px",
                      }}
                    >
                      <Icon
                        name="clipboard"
                        size={14}
                        style={{
                          display: "inline-block",
                          verticalAlign: "middle",
                          marginRight: "4px",
                        }}
                      />
                      Step 1:{" "}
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
                        fontSize: "12px",
                        fontWeight: 800,
                        color: "#166534",
                        display: "block",
                        marginBottom: "4px",
                      }}
                    >
                      <Icon
                        name="clipboard"
                        size={14}
                        style={{
                          display: "inline-block",
                          verticalAlign: "middle",
                          marginRight: "4px",
                        }}
                      />
                      Step 2:{" "}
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
                          padding: "10px 12px",
                          borderRadius: "9px",
                          border: "1px solid #fdba74",
                          fontSize: "12px",
                          boxSizing: "border-box",
                        }}
                      />
                    )}
                  </div>
                  <div>
                    <label
                      style={{
                        fontSize: "12px",
                        fontWeight: 800,
                        color: "#ef4444",
                        display: "block",
                        marginBottom: "4px",
                      }}
                    >
                      <Icon
                        name="clipboard"
                        size={14}
                        style={{
                          display: "inline-block",
                          verticalAlign: "middle",
                          marginRight: "4px",
                        }}
                      />
                      Step 3: สแกนบาร์โค้ด ({scannedBags.length} /{" "}
                      {approvedQtyInput})
                    </label>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!currentBagInput.trim()) return;
                        const cleanBag = currentBagInput.trim().toUpperCase();
                        if (scannedBags.includes(cleanBag)) {
                          showToast(`⚠️ ถุง ${cleanBag} ถูกสแกนแล้ว`);
                          setCurrentBagInput("");
                          return;
                        }
                        if (scannedBags.length >= Number(approvedQtyInput)) {
                          showToast(
                            "⚠️ สแกนครบจำนวนแล้ว กรุณาตรวจสอบและกดยืนยันบันทึก",
                          );
                          setCurrentBagInput("");
                          return;
                        }
                        setScannedBags((previous) => [...previous, cleanBag]);
                        setCurrentBagInput("");
                      }}
                    >
                      <input
                        type="text"
                        ref={bagInputRef}
                        placeholder="ยิงบาร์โค้ดต่อเนื่อง แล้วกด Enter..."
                        value={currentBagInput}
                        disabled={
                          scannedBags.length >= Number(approvedQtyInput)
                        }
                        onChange={(e) => setCurrentBagInput(e.target.value)}
                        style={{
                          width: "100%",
                          padding: "8px",
                          borderRadius: "10px",
                          border: "2px solid #cbd5e1",
                          textAlign: "center",
                          fontWeight: 800,
                          fontSize: "14px",
                          padding: "12px",
                          boxSizing: "border-box",
                        }}
                      />
                    </form>
                    <div
                      style={{
                        marginTop: "10px",
                        maxHeight: "160px",
                        overflowY: "auto",
                        border: "1px solid #dbe3ef",
                        borderRadius: "10px",
                        padding: "10px 12px",
                        background: "#ffffff",
                      }}
                    >
                      {scannedBags.length === 0 ? (
                        <span style={{ color: "#64748b", fontSize: "11px" }}>
                          ยังไม่มีถุงเลือดที่สแกน
                        </span>
                      ) : (
                        scannedBags.map((bag, index) => (
                          <div
                            key={`${bag}-${index}`}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              padding: "4px 0",
                              fontSize: "12px",
                              borderBottom:
                                index === scannedBags.length - 1
                                  ? "none"
                                  : "1px solid #f1f5f9",
                            }}
                          >
                            <span
                              style={{
                                fontFamily: "monospace",
                                fontWeight: "bold",
                              }}
                            >
                              {index + 1}. {bag}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setScannedBags((previous) =>
                                  previous.filter((item) => item !== bag),
                                )
                              }
                              style={{
                                border: "none",
                                background: "#fee2e2",
                                color: "#b91c1c",
                                borderRadius: "4px",
                                padding: "3px 7px",
                                cursor: "pointer",
                              }}
                            >
                              ลบ
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                    <div
                      style={{
                        marginTop: "8px",
                        fontSize: "11px",
                        color:
                          scannedBags.length === Number(approvedQtyInput)
                            ? "#15803d"
                            : "#64748b",
                        fontWeight: "bold",
                      }}
                    >
                      {scannedBags.length === Number(approvedQtyInput)
                        ? "สแกนครบแล้ว — ตรวจสอบรายการและกดยืนยันบันทึก"
                        : `สแกนแล้ว ${scannedBags.length} จาก ${approvedQtyInput} ถุง`}
                    </div>
                  </div>
                </div>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "12px",
                    paddingTop: "4px",
                  }}
                >
                  <button
                    disabled={
                      scannedBags.length !== Number(approvedQtyInput) ||
                      Number(approvedQtyInput) <= 0
                    }
                    onClick={async () => {
                      if (scannedBags.length !== Number(approvedQtyInput))
                        return showToast(
                          "⚠️ กรุณาสแกนให้ครบตามจำนวนก่อนยืนยัน",
                        );
                      const reqId = selectedRequest.id || selectedRequest.Id;
                      try {
                        if (isOutstandingMode) {
                          const res = await apiFetch(
                            `${apiBaseUrl}/api/BloodBank/requests/approve-outstanding/${reqId}`,
                            {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ BagNumbers: scannedBags }),
                            },
                          );
                          const data = await res.json().catch(() => ({}));
                          if (!res.ok)
                            throw new Error(
                              data.message ||
                                "ไม่สามารถอนุมัติจ่าย Outstanding เพิ่มได้",
                            );
                          showToast(
                            data.message ||
                              "✅ อนุมัติจ่าย Outstanding เพิ่มสำเร็จ",
                          );
                        } else {
                          const isPartial =
                            Number(approvedQtyInput) < Number(reqAmount);
                          const endpoint = isPartial
                            ? `${apiBaseUrl}/api/BloodBank/requests/approve-v2/${reqId}`
                            : `${apiBaseUrl}/api/BloodBank/requests/approve/${reqId}`;
                          const res = await apiFetch(endpoint, {
                            method: isPartial ? "PUT" : "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify(
                              isPartial
                                ? {
                                    ApprovedQuantity: Number(approvedQtyInput),
                                    OutstandingRemark: outstandingRemark,
                                    BagNumbers: scannedBags,
                                  }
                                : {
                                    BagNumbers: scannedBags,
                                    DeadlineHours: 48,
                                  },
                            ),
                          });
                          const data = await res.json().catch(() => ({}));
                          if (!res.ok)
                            throw new Error(
                              data.message || "เกิดข้อผิดพลาดในการจ่ายเลือด",
                            );
                          showToast(
                            data.message || "✅ บันทึกการจ่ายเลือดสำเร็จ",
                          );
                        }
                        if (soundEnabled) playNotificationSound("approved");
                        setIsApproveModalOpen(false);
                        setApproveMode("normal");
                        setScannedBags([]);
                        setCurrentBagInput("");
                        setForceUpdateTick((p) => p + 1);
                        if (typeof onRefreshHospitals === "function")
                          onRefreshHospitals();
                      } catch (err) {
                        showToast(`❌ ${err.message}`);
                      }
                    }}
                    style={{
                      height: "36px",
                      padding: "0 16px",
                      background:
                        scannedBags.length === Number(approvedQtyInput) &&
                        Number(approvedQtyInput) > 0
                          ? "#16a34a"
                          : "#cbd5e1",
                      border: "none",
                      borderRadius: "6px",
                      cursor:
                        scannedBags.length === Number(approvedQtyInput) &&
                        Number(approvedQtyInput) > 0
                          ? "pointer"
                          : "not-allowed",
                      fontWeight: "bold",
                      color: "#fff",
                    }}
                  >
                    ยืนยันบันทึกการจ่าย
                  </button>
                  <button
                    onClick={() => {
                      setIsApproveModalOpen(false);
                      setApproveMode("normal");
                      setScannedBags([]);
                      setCurrentBagInput("");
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
              <Icon
                name="warning"
                size={17}
                style={{
                  display: "inline-block",
                  verticalAlign: "middle",
                  marginRight: "6px",
                }}
              />
              ระบุเหตุผลในการปฏิเสธคำขอ (สำหรับ HUB)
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
          onSaved={setRawPreferences}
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
                <Icon
                  name="clipboard"
                  size={17}
                  style={{
                    display: "inline-block",
                    verticalAlign: "middle",
                    marginRight: "6px",
                  }}
                />
                อัปเดตปริมาณโลหิตคงคลัง (ระบุจำนวนถุง)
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
                    <Icon
                      name="bloodDrop"
                      size={15}
                      style={{
                        display: "inline-block",
                        verticalAlign: "middle",
                        marginRight: "4px",
                      }}
                    />
                    {pName}
                  </h4>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "minmax(120px, 1.4fr) repeat(4, 1fr)",
                      gap: "8px",
                      alignItems: "center",
                    }}
                  >
                    <div
                      style={{
                        fontSize: "12px",
                        fontWeight: "bold",
                        color: "#64748b",
                      }}
                    >
                      แหล่งที่มา
                    </div>
                    {["O", "A", "B", "AB"].map((bg) => (
                      <div
                        key={bg}
                        style={{
                          textAlign: "center",
                          fontSize: "13px",
                          fontWeight: "bold",
                          color: "#475569",
                        }}
                      >
                        หมู่ {bg}
                      </div>
                    ))}

                    {myStockSources.map((src) => (
                      <Fragment key={src}>
                        <div
                          style={{
                            fontSize: "13px",
                            fontWeight: "bold",
                            color: "#334155",
                            lineHeight: 1.3,
                          }}
                        >
                          {getMyStockSourceLabel(src)}
                          <div
                            style={{
                              fontSize: "11px",
                              fontWeight: "normal",
                              color: "#94a3b8",
                            }}
                          >
                            {src}
                          </div>
                        </div>
                        {["O", "A", "B", "AB"].map((bg) => {
                          const value = myStockData[pName]?.[src]?.[bg];
                          const changed =
                            (Number(value) || 0) !==
                            (Number(myStockOriginal[pName]?.[src]?.[bg]) || 0);
                          return (
                            <input
                              key={bg}
                              type="number"
                              min="0"
                              value={value === 0 ? "" : (value ?? "")}
                              placeholder="0"
                              onChange={(e) =>
                                handleMyStockChange(
                                  pName,
                                  src,
                                  bg,
                                  e.target.value,
                                )
                              }
                              style={{
                                width: "100%",
                                padding: "8px",
                                borderRadius: "8px",
                                border: changed
                                  ? "2px solid #2563eb"
                                  : "2px solid #cbd5e1",
                                background: changed ? "#eff6ff" : "#ffffff",
                                textAlign: "center",
                                fontSize: "15px",
                                fontWeight: "bold",
                                boxSizing: "border-box",
                              }}
                            />
                          );
                        })}
                      </Fragment>
                    ))}

                    <div
                      style={{
                        fontSize: "13px",
                        fontWeight: "bold",
                        color: "#0f172a",
                        borderTop: "1px solid #e2e8f0",
                        paddingTop: "8px",
                      }}
                    >
                      รวมทุกแหล่ง
                    </div>
                    {["O", "A", "B", "AB"].map((bg) => (
                      <div
                        key={bg}
                        style={{
                          textAlign: "center",
                          fontSize: "15px",
                          fontWeight: "bold",
                          color: "#0f172a",
                          borderTop: "1px solid #e2e8f0",
                          paddingTop: "8px",
                        }}
                      >
                        {myStockSources.reduce(
                          (sum, src) =>
                            sum +
                            (Number(myStockData[pName]?.[src]?.[bg]) || 0),
                          0,
                        )}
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
                <Icon
                  name="save"
                  size={16}
                  style={{
                    display: "inline-block",
                    verticalAlign: "middle",
                    marginRight: "5px",
                  }}
                />
                บันทึกยอดคลัง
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
                    <Icon
                      name="hospital"
                      size={14}
                      style={{
                        display: "inline-block",
                        verticalAlign: "middle",
                        marginRight: "3px",
                      }}
                    />
                    {item.hospitalName} -{" "}
                    <Icon
                      name="bloodDrop"
                      size={14}
                      style={{
                        display: "inline-block",
                        verticalAlign: "middle",
                        marginRight: "3px",
                      }}
                    />
                    {item.productCode}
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
                <Icon
                  name="save"
                  size={16}
                  style={{
                    display: "inline-block",
                    verticalAlign: "middle",
                    marginRight: "5px",
                  }}
                />
                บันทึกเกณฑ์ขั้นต่ำ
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
  onSaved,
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

  // แก้ไขในแบบร่างภายใน Modal ก่อน (ไม่ถูก polling ของ Dashboard เขียนทับ)
  // กดบันทึกสำเร็จจึงนำไปใช้กับ Dashboard / กดปิดหรือยกเลิก = ทิ้งแบบร่าง
  const [draftHospitals, setDraftHospitals] = useState(() => ({
    ...(visibleHospitals || {}),
  }));
  const [draftProducts, setDraftProducts] = useState(() => {
    const copy = {};
    Object.keys(visibleProducts || {}).forEach((hId) => {
      copy[hId] = { ...(visibleProducts[hId] || {}) };
    });
    return copy;
  });
  const [isSaving, setIsSaving] = useState(false);

  const handleSavePreferences = () => {
    if (isSaving) return;
    if (!apiBaseUrl || !uId) {
      onClose();
      return;
    }

    const hiddenHospitalIds = Object.keys(draftHospitals || {})
      .filter((hId) => draftHospitals[hId] === true)
      .map((hId) => Number(hId));

    const hiddenProductNames = {};
    Object.keys(draftProducts || {}).forEach((hId) => {
      const prodsObj = draftProducts[hId] || {};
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

    setIsSaving(true);
    // แก้ไข Endpoint ให้ตรงกับ Controller (save-dashboard-view)
    apiFetch(`${apiBaseUrl}/api/BloodBank/user/save-dashboard-view`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then((res) => {
        if (!res.ok) throw new Error("ไม่สามารถบันทึกการตั้งค่ามุมมองได้");
        return res.json().catch(() => ({}));
      })
      .then(() => {
        // นำค่าไปใช้กับ Dashboard ทันที และอัปเดตค่าอ้างอิงที่บันทึกแล้ว
        // เพื่อไม่ให้การรีเฟรช/polling ดึงค่าเก่ากลับมาแสดง
        if (setVisibleHospitals) setVisibleHospitals(draftHospitals);
        if (setVisibleProducts) setVisibleProducts(draftProducts);
        if (onSaved) onSaved({ hiddenHospitalIds, hiddenProductNames });
        if (showToast) showToast("👁️ บันทึกการตั้งค่ามุมมองเรียบร้อยแล้ว");
        onClose();
      })
      .catch((err) => {
        // คงหน้าต่างและค่าที่แก้ไว้ เพื่อให้กดบันทึกซ้ำได้
        if (showToast) showToast(`❌ ${err.message}`);
      })
      .finally(() => setIsSaving(false));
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
            <Icon
              name="eye"
              size={17}
              style={{
                display: "inline-block",
                verticalAlign: "middle",
                marginRight: "6px",
              }}
            />
            ตั้งค่าการแสดงผลบนแดชบอร์ด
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
            <Icon
              name="hospital"
              size={16}
              style={{
                display: "inline-block",
                verticalAlign: "middle",
                marginRight: "5px",
              }}
            />
            ซ่อน/แสดง โรงพยาบาล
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
            <Icon
              name="bloodDrop"
              size={16}
              style={{
                display: "inline-block",
                verticalAlign: "middle",
                marginRight: "5px",
              }}
            />
            ซ่อน/แสดง ผลิตภัณฑ์เลือด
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
                const isHidden = (draftHospitals || {})[hId] === true;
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
                        setDraftHospitals((prev) => ({
                          ...prev,
                          [hId]: !checked,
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
                      <Icon
                        name="hospital"
                        size={14}
                        style={{
                          display: "inline-block",
                          verticalAlign: "middle",
                          marginRight: "4px",
                        }}
                      />
                      {h.hospitalName || h.name || h.HospitalName}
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
                  (draftProducts[selectedHospForProducts] || {})[pName] !==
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
                      <Icon
                        name="bloodDrop"
                        size={15}
                        style={{
                          display: "inline-block",
                          verticalAlign: "middle",
                          marginRight: "4px",
                        }}
                      />
                      {pName}
                    </span>
                    <input
                      type="checkbox"
                      checked={isVisible}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setDraftProducts((prev) => ({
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
            disabled={isSaving}
            style={{
              padding: "9px 20px",
              background: "#2563eb",
              color: "#fff",
              borderRadius: "8px",
              border: "none",
              cursor: isSaving ? "wait" : "pointer",
              fontWeight: "bold",
              opacity: isSaving ? 0.7 : 1,
            }}
          >
            <Icon
              name="save"
              size={16}
              style={{
                display: "inline-block",
                verticalAlign: "middle",
                marginRight: "5px",
              }}
            />
            {isSaving ? "กำลังบันทึก..." : "บันทึกการตั้งค่า"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default Dashboard;
