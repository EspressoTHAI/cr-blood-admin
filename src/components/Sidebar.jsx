import React from "react";
import Icon from "../components/Icon";

function Sidebar({
  currentTab,
  setCurrentTab,
  refillUnreadCount,
  exchangeBadgeCount,
  isHubAdmin = false,
}) {
  const menuItems = [
    {
      id: "dashboard",
      label: "แดชบอร์ดคิวและติดตามสถานะ",
      icon: "chart",
    },
    {
      id: "create-request",
      label: "ส่งแบบฟอร์มขอเบิกโลหิต",
      icon: "outbox",
    },
    {
      id: "inventory",
      label: "จัดการคลังเลือด",
      icon: "package",
      badge: exchangeBadgeCount,
      badgeLabel: "รายการแลกเปลี่ยนเลือด",
      badgeClass: "exchange",
    },
    {
      id: "patient-refill",
      label: "ส่งต่อผู้ป่วยเติมเลือด",
      icon: "syringe",
      badge: refillUnreadCount,
      badgeLabel: "รายการส่งต่อที่ยังไม่อ่าน",
      badgeClass: "refill",
    },
    {
      id: "reports",
      label: "รายงานต่างๆ",
      icon: "documentScroll",
    },
    {
      id: "users",
      label: "บริหารจัดการบัญชีเจ้าหน้าที่",
      icon: "users",
    },
    // เมนูนี้แสดงเฉพาะ HUB_ADMIN
    ...(isHubAdmin
      ? [
          {
            id: "admin-settings",
            label: "การตั้งค่าของ admin",
            icon: "settings",
          },
        ]
      : []),
  ];

  const handleMenuKeyDown = (event, tabId) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setCurrentTab(tabId);
    }
  };

  return (
    <aside className="left-sidebar" aria-label="เมนูหลักระบบคลังโลหิต">
      <ul className="sidebar-menu-list">
        {menuItems.map((item) => {
          const isActive = currentTab === item.id;
          const hasBadge = Number(item.badge) > 0;

          return (
            <li
              key={item.id}
              className={`menu-item${isActive ? " active" : ""}${hasBadge ? " has-badge" : ""}`}
              onClick={() => setCurrentTab(item.id)}
              onKeyDown={(event) => handleMenuKeyDown(event, item.id)}
              role="button"
              tabIndex={0}
              aria-current={isActive ? "page" : undefined}
            >
              <span className="sidebar-menu-label">
                <Icon name={item.icon} size={18} />
                <span className="sidebar-menu-text">{item.label}</span>
              </span>

              {hasBadge && (
                <span
                  className={`sidebar-menu-badge ${item.badgeClass || ""}`}
                  aria-label={`${item.badgeLabel}: ${item.badge}`}
                >
                  {item.badge}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

export default Sidebar;
