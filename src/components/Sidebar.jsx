import React from "react";

function Sidebar({
  currentTab,
  setCurrentTab,
  refillUnreadCount,
  exchangeBadgeCount,
}) {
  return (
    <aside className="left-sidebar">
      <ul className="sidebar-menu-list">
        <li
          className={`menu-item ${currentTab === "dashboard" ? "active" : ""}`}
          onClick={() => setCurrentTab("dashboard")}
        >
          📊 แดชบอร์ดคิวและติดตามสถานะ
        </li>
        <li
          className={`menu-item ${currentTab === "create-request" ? "active" : ""}`}
          onClick={() => setCurrentTab("create-request")}
        >
          📩 ส่งแบบฟอร์มขอเบิกโลหิต
        </li>

        {/* 📦 เมนูกล่องคลังเลือด + Badge เตือนกระดานแลกเปลี่ยน */}
        <li
          className={`menu-item ${currentTab === "inventory" ? "active" : ""}`}
          onClick={() => setCurrentTab("inventory")}
          style={{
            position: "relative",
            display: "flex",
            justify: "space-between",
            alignItems: "center",
          }}
        >
          <span>📦 จัดการคลังและลงทะเบียนรายถุง</span>
          {exchangeBadgeCount > 0 && (
            <span
              style={{
                background: "#f59e0b",
                color: "#fff",
                fontSize: "11px",
                fontWeight: "bold",
                padding: "2px 7px",
                borderRadius: "9999px",
                boxShadow: "0 2px 4px rgba(245, 158, 11, 0.4)",
              }}
            >
              {exchangeBadgeCount}
            </span>
          )}
        </li>

        {/* 🚑 เพิ่มเมนูส่งต่อเติมเลือด พร้อม Badge ตัวเลขแจ้งเตือนสีแดง */}
        <li
          className={`menu-item ${currentTab === "patient-refill" ? "active" : ""}`}
          onClick={() => setCurrentTab("patient-refill")}
          style={{
            position: "relative",
            display: "flex",
            justify: "space-between",
            alignItems: "center",
          }}
        >
          <span>🚑 ส่งต่อผู้ป่วยเติมเลือด</span>
          {refillUnreadCount > 0 && (
            <span
              style={{
                background: "#ef4444",
                color: "#fff",
                fontSize: "11px",
                fontWeight: "bold",
                padding: "2px 7px",
                borderRadius: "9999px",
                boxShadow: "0 2px 4px rgba(239, 68, 68, 0.4)",
              }}
            >
              {refillUnreadCount}
            </span>
          )}
        </li>

        <li
          className={`menu-item ${currentTab === "reports" ? "active" : ""}`}
          onClick={() => setCurrentTab("reports")}
        >
          📊 รายงานต่างๆ
        </li>

        <li
          className={`menu-item ${currentTab === "users" ? "active" : ""}`}
          onClick={() => setCurrentTab("users")}
        >
          👥 บริหารจัดการบัญชีเจ้าหน้าที่
        </li>
      </ul>
    </aside>
  );
}

export default Sidebar;
