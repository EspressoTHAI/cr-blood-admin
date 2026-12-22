/*
 * =========================================================
 * CR-BLOOD NET
 * Chiang Rai Provincial Blood Logistics Network
 *
 * Copyright (c) 2026 Ekkachan Parameeyong
 * All Rights Reserved.
 *
 * Developed by Ekkachan Parameeyong
 *
 * Unauthorized copying, modification, distribution,
 * reproduction, or commercial use of this software,
 * in whole or in part, is prohibited without prior
 * permission from the copyright owner.
 * =========================================================
 */

import { useState, useEffect, useEffectEvent } from "react";
import "./App.css";

import Login from "./pages/Login";
import Sidebar from "./components/Sidebar";
import Dashboard from "./pages/Dashboard";
import BloodRequestForm from "./pages/BloodRequestForm";
import Inventory from "./pages/Inventory";
import UserManagement from "./pages/UserManagement";
import PatientRefillView from "./pages/PatientRefillView";
import Reports from "./pages/Reports";
import AdminSettings from "./pages/AdminSettings";
import VersionHistory from "./components/VersionHistory";
import { APP_VERSION } from "./data/changelog";
import Icon from "./components/Icon";
import PushNotificationSettings from "./components/PushNotificationSettings";
import PinSettings from "./components/PinSettings";
import UnrecordedUsageBanner from "./components/UnrecordedUsageBanner";
import {
  apiFetch,
  API_BASE_URL,
  AUTH_STORAGE_KEY,
  clearAuthSession,
  isTokenExpired,
} from "./api/apiClient";

const isTokenValid = (token) => Boolean(token) && !isTokenExpired(token);

const EMPTY_USER = {
  id: null,
  username: "",
  firstName: "",
  role: "",
  hospitalId: 1,
};

// =========================================================
// Restore JWT Session หลัง Refresh / F5
// อ่านครั้งเดียวเป็นค่าเริ่มต้นของ state (ไม่ต้อง setState ใน useEffect)
// =========================================================
function readSavedSession() {
  try {
    const savedSession = localStorage.getItem(AUTH_STORAGE_KEY);

    if (!savedSession) return null;

    const session = JSON.parse(savedSession);

    if (!session?.token || !session?.user) {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      return null;
    }

    if (!isTokenValid(session.token)) {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      return null;
    }

    return session;
  } catch (error) {
    console.error("Unable to restore authentication session:", error);
    localStorage.removeItem(AUTH_STORAGE_KEY);
    return null;
  }
}

function App() {
  const [initialSession] = useState(readSavedSession);
  const [isLoggedIn, setIsLoggedIn] = useState(() => Boolean(initialSession));
  const [currentUser, setCurrentUser] = useState(
    () => initialSession?.user || EMPTY_USER,
  );
  const [authToken, setAuthToken] = useState(() => initialSession?.token || null);
  const [currentTab, setCurrentTab] = useState("dashboard");
  const [toastMessage, setToastMessage] = useState("");
  const [barcodeQuery, setBarcodeQuery] = useState("");
  const [requests, setRequests] = useState([]);
  const [hospitals, setHospitals] = useState([]);

  // 🟢 State ตัวเลขแจ้งเตือน Badge
  const [refillUnreadCount, setRefillUnreadCount] = useState(0);
  const [exchangeBadgeCount, setExchangeBadgeCount] = useState(0);
  // จำนวนถุงเลือดที่เลยวันหมดอายุแต่ยังไม่ได้บันทึกการใช้งาน (ใช้แสดงจุดเตือนที่เมนูจัดการคลังเลือด)
  const [unrecordedOverdueCount, setUnrecordedOverdueCount] = useState(0);

  const [visibleHospitals, setVisibleHospitals] = useState({});

  //const API_BASE_URL =
  // window.APP_CONFIG?.API_BASE_URL || "http://localhost:5122";

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(""), 4000);
  };

  /**
   * ตรวจสอบ 401 จาก API
   * ถ้า Token หมดอายุ/ไม่ถูกต้อง ให้ล้าง Session และกลับ Login
   */
  const handleUnauthorized = () => {
    clearAuthSession();

    setAuthToken(null);
    setIsLoggedIn(false);
    setCurrentUser({
      id: null,
      username: "",
      firstName: "",
      role: "",
      hospitalId: 1,
    });

    showToast("🔒 Session หมดอายุ กรุณาเข้าสู่ระบบใหม่");
  };

  // =========================================================
  // Global 401 handler from apiClient
  // =========================================================
  // useEffectEvent: เรียก handleUnauthorized ตัวล่าสุดเสมอ โดยไม่ต้องผูก listener ใหม่ทุก render
  const onUnauthorized = useEffectEvent(() => {
    handleUnauthorized();
  });

  useEffect(() => {

    window.addEventListener("crhrbu:unauthorized", onUnauthorized);
    return () =>
      window.removeEventListener("crhrbu:unauthorized", onUnauthorized);
  }, []);

  // 🟢 ฟังก์ชันดึงยอด Unread ของระบบส่งต่อเติมเลือด
  const fetchRefillUnreadCount = () => {
    const hospId = currentUser.hospitalId || 1;

    apiFetch(`${API_BASE_URL}/api/BloodBank/patient-refill/inbox/${hospId}`, {})
      .then((res) => {
        if (res.status === 401) {
          handleUnauthorized();
          return null;
        }

        if (!res.ok) throw new Error("ดึงข้อมูล unread ไม่สำเร็จ");
        return res.json();
      })
      .then((data) => {
        if (data) {
          setRefillUnreadCount(data.unreadCount || 0);
        }
      })
      .catch((err) => console.error("Error fetching refill unread:", err));
  };

  // 🟢 ฟังก์ชันดึงยอดประกาศแลกเปลี่ยนเลือดจาก รพ. อื่นเพื่อแสดง Badge
  const fetchExchangeBadgeCount = () => {
    const hospId = currentUser.hospitalId || 1;

    apiFetch(`${API_BASE_URL}/api/BloodBank/exchange/feed/${hospId}`, {})
      .then((res) => {
        if (res.status === 401) {
          handleUnauthorized();
          return null;
        }

        if (!res.ok) throw new Error("ดึงข้อมูล exchange badge ไม่สำเร็จ");
        return res.json();
      })
      .then((data) => {
        if (data) {
          setExchangeBadgeCount((data || []).length);
        }
      })
      .catch((err) => console.error("Error fetching exchange badge:", err));
  };

  // จุดเตือนถุงเลยวันหมดอายุที่ยังไม่บันทึกการใช้งาน: ดึงเฉพาะจำนวน (summaryOnly) ไม่ดึงรายการถุง
  const fetchUnrecordedOverdueCount = () => {
    const hospId = parseInt(currentUser.hospitalId, 10) || 1;

    apiFetch(`${API_BASE_URL}/api/unrecorded-usage/${hospId}?summaryOnly=true`, {})
      .then((res) => {
        if (res.status === 401) {
          handleUnauthorized();
          return null;
        }
        if (!res.ok) return null;
        return res.json();
      })
      .then((data) => {
        if (data) setUnrecordedOverdueCount(Number(data.overdueCount ?? data.OverdueCount ?? 0));
      })
      .catch((err) => console.error("Error fetching unrecorded usage count:", err));
  };

  const fetchPendingRequests = () => {
    apiFetch(`${API_BASE_URL}/api/BloodBank/requests/pending`, {})
      .then((res) => {
        if (res.status === 401) {
          handleUnauthorized();
          return null;
        }

        if (!res.ok) throw new Error("ไม่สามารถดึงข้อมูลคำขอเบิกได้");
        return res.json();
      })
      .then((data) => {
        if (data) setRequests(data);
      })
      .catch((err) => console.error("Error requests:", err));
  };

  const fetchRealHospitalsStock = () => {
    apiFetch(`${API_BASE_URL}/api/BloodBank/stock/summary`, {})
      .then(async (res) => {
        if (res.status === 401) {
          handleUnauthorized();
          return null;
        }

        if (!res.ok) {
          const errText = await res.text();
          throw new Error(errText || "ไม่สามารถดึงข้อมูลคลังรวมจังหวัดได้");
        }

        return res.json();
      })
      .then((data) => {
        if (data) setHospitals(data);
      })
      .catch((err) => {
        console.error("Error fetching hospitals stock:", err);
        showToast("⚠️ ไม่สามารถดึงข้อมูลสรุปคลังเลือดรวมระดับจังหวัดได้");
      });
  };

  // useEffectEvent: polling เรียกฟังก์ชันดึงข้อมูลตัวล่าสุด โดยเริ่ม polling ใหม่เฉพาะเมื่อ login/token/รพ. เปลี่ยน (เหมือนเดิม)
  const refreshMainData = useEffectEvent(() => {
    fetchPendingRequests();
    fetchRealHospitalsStock();
    fetchRefillUnreadCount();
    fetchExchangeBadgeCount();
  });

  const refreshUnrecordedOverdueCount = useEffectEvent(() => {
    fetchUnrecordedOverdueCount();
  });

  useEffect(() => {
    if (isLoggedIn && authToken) {
      refreshMainData();

      // 🔄 Polling ข้อมูลหลักทุก 5 วินาที
      const timer = setInterval(() => {
        refreshMainData();
      }, 5000);

      return () => clearInterval(timer);
    }
  }, [isLoggedIn, authToken, currentUser.hospitalId]);

  // จุดเตือนถุงค้างบันทึก: โหลดตอนเข้าสู่ระบบ แล้วทุก 5 นาที (ช้ากว่า polling หลัก เพราะตัวเลขเปลี่ยนไม่บ่อย)
  useEffect(() => {
    if (isLoggedIn && authToken) {
      const first = setTimeout(() => refreshUnrecordedOverdueCount(), 0);
      const timer = setInterval(() => refreshUnrecordedOverdueCount(), 5 * 60 * 1000);
      return () => {
        clearTimeout(first);
        clearInterval(timer);
      };
    }
  }, [isLoggedIn, authToken, currentUser.hospitalId]);

  const handleApproveRequestWithBags = (id, patientName, bagIds) => {
    const payload = { BagNumbers: bagIds };

    apiFetch(`${API_BASE_URL}/api/BloodBank/requests/approve/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(async (res) => {
        if (res.status === 401) {
          handleUnauthorized();
          throw new Error("Session หมดอายุ");
        }

        if (!res.ok) throw new Error(await res.text());
        return res.json();
      })
      .then(() => {
        showToast(
          `⚡ อนุมัติจัดจ่ายโลหิตให้เคสคุณ ${patientName} และหักยอดคลังเรียบร้อย!`,
        );

        setRequests((prev) =>
          prev.map((req) =>
            req.id === id
              ? { ...req, status: "Approved", scannedBags: bagIds }
              : req,
          ),
        );

        fetchRealHospitalsStock();
      })
      .catch((err) => showToast(`❌ เกิดข้อผิดพลาด: ${err.message}`));
  };

  const handleReceiveRequest = (id, patientName) => {
    apiFetch(`${API_BASE_URL}/api/BloodBank/requests/receive/${id}`, {
      method: "POST",
    })
      .then(async (res) => {
        if (res.status === 401) {
          handleUnauthorized();
          throw new Error("Session หมดอายุ");
        }

        if (!res.ok) throw new Error(await res.text());
        return res.json();
      })
      .then(() => {
        setRequests((prev) =>
          prev.map((req) =>
            req.id === id ? { ...req, status: "Received" } : req,
          ),
        );

        showToast(
          `✅ ตรวจรับถุงโลหิตเข้าคลังย่อย รพ.ปลายทาง สำเร็จ! เคสคุณ ${patientName}`,
        );

        fetchRealHospitalsStock();
      })
      .catch((err) =>
        showToast(`❌ เกิดข้อผิดพลาดในการรับเข้า: ${err.message}`),
      );
  };

  // =========================================================
  // Login Success
  // รองรับ JWT Response ใหม่:
  // { token, tokenType, expiresAt, user: {...} }
  // =========================================================
  const handleLoginSuccess = (loginResponse) => {
    const token = loginResponse?.token;
    const userData = loginResponse?.user;

    if (!token || !userData) {
      console.error("Invalid login response:", loginResponse);
      showToast("❌ ไม่พบข้อมูล Session จากระบบ กรุณาเข้าสู่ระบบใหม่");
      return;
    }

    if (!isTokenValid(token)) {
      console.error("Received invalid or expired JWT");
      showToast("❌ Token ที่ได้รับไม่ถูกต้องหรือหมดอายุ");
      return;
    }

    const normalizedUser = {
      id: userData.id || userData.Id || null,
      username: userData.username || userData.Username || "",
      firstName:
        userData.firstName || userData.FirstName || "เจ้าหน้าที่เทคนิคการแพทย์",
      role: userData.role || userData.Role || "",
      hospitalId:
        userData.hospitalId || userData.hospital_id || userData.HospitalId || 1,
    };

    const session = {
      token,
      tokenType: loginResponse.tokenType || "Bearer",
      expiresAt: loginResponse.expiresAt || null,
      user: normalizedUser,
    };

    // เก็บเฉพาะ Token + ข้อมูล Session
    // ห้ามเก็บ Password
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));

    setAuthToken(token);
    setCurrentUser(normalizedUser);
    setIsLoggedIn(true);

    showToast("🔓 ยินดีต้อนรับเข้าสู่ระบบบริหารจัดการคลังโลหิตจังหวัดเชียงราย");
  };

  const handleLogout = () => {
    clearAuthSession();

    setAuthToken(null);
    setIsLoggedIn(false);
    setCurrentTab("dashboard");
    setRequests([]);
    setHospitals([]);
    setRefillUnreadCount(0);
    setExchangeBadgeCount(0);

    setCurrentUser({
      id: null,
      username: "",
      firstName: "",
      role: "",
      hospitalId: 1,
    });

    showToast("🔒 ออกจากระบบคลังโลหิตเรียบร้อยแล้ว");
  };

  if (!isLoggedIn) {
    return (
      <Login
        onLoginSuccess={handleLoginSuccess}
        apiBaseUrl={API_BASE_URL}
        showToast={showToast}
      />
    );
  }

  return (
    <div className="admin-root-container">
      {toastMessage && <div className="global-toast-ui">{toastMessage}</div>}

      <nav className="top-navbar" aria-label="แถบข้อมูลผู้ใช้งานและระบบ">
        <div className="brand-section">
          <div
            className="logo-icon"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
            }}
          >
            <Icon name="building" size={28} />
            <span>CRHRBU</span>
          </div>
          <div className="breadcrumbs">
            ระบบแผงควบคุมสารสนเทศคลังโลหิตส่วนกลางจังหวัดเชียงราย
          </div>
        </div>

        <div className="top-right-controls">
          <style>{`
            /* User badge: one compact row on desktop, responsive layout on smaller screens. */
            .crhrbu-user-badge {
              box-sizing: border-box;
              display: inline-flex;
              align-items: center;
              gap: 8px;
              padding: 6px 12px;
              min-width: 0;
              max-width: 100%;
              overflow-wrap: normal;
            }
            .crhrbu-user-badge > :first-child {
              flex-shrink: 0;
            }
            .crhrbu-user-badge .user-badge-content {
              display: flex;
              flex-direction: row;
              align-items: center;
              gap: 8px;
              min-width: 0;
              line-height: 1.35;
              white-space: nowrap;
            }
            .crhrbu-user-badge .user-badge-line {
              display: inline-flex;
              align-items: center;
              gap: 5px;
              min-width: 0;
              white-space: nowrap;
              flex-shrink: 0;
            }
            .crhrbu-user-badge .user-badge-divider {
              display: inline-block;
              width: 1px;
              height: 14px;
              background-color: rgba(255, 255, 255, 0.25);
              flex-shrink: 0;
            }
            .crhrbu-user-badge .user-badge-name {
              display: inline-block;
              min-width: 0;
              max-width: 180px;
              overflow: hidden;
              text-overflow: ellipsis;
              white-space: nowrap;
            }
            .crhrbu-user-badge .role-highlight-text {
              display: inline-block;
              flex-shrink: 0;
              white-space: nowrap;
              word-break: keep-all;
              overflow-wrap: normal;
              padding: 2px 7px;
              line-height: 1.25;
            }
            @media (max-width: 1199px) {
              .crhrbu-user-badge {
                padding: 6px 10px;
              }
              .crhrbu-user-badge .user-badge-content {
                flex-direction: column;
                align-items: flex-start;
                gap: 3px;
                font-size: 13px;
                white-space: normal;
              }
              .crhrbu-user-badge .user-badge-divider {
                display: none;
              }
              .crhrbu-user-badge .user-badge-name {
                max-width: 160px;
              }
            }
            @media (max-width: 600px) {
              .crhrbu-user-badge {
                width: 100%;
                padding: 8px 10px;
              }
              .crhrbu-user-badge .user-badge-content {
                font-size: 12px;
                gap: 2px;
              }
              .crhrbu-user-badge .user-badge-line {
                max-width: 100%;
              }
              .crhrbu-user-badge .user-badge-name {
                max-width: 140px;
              }
            }
          `}</style>
          <div className="status-text-badge crhrbu-user-badge">
            <Icon name="person" size={16} />
            <div className="user-badge-content">
              <div className="user-badge-line">
                <span>เจ้าหน้าที่:</span>
                <strong className="user-badge-name">{currentUser.firstName}</strong>
              </div>
              <span className="user-badge-divider" aria-hidden="true" />
              <div className="user-badge-line">
                <span>Role:</span>
                <span className="role-highlight-text">{currentUser.role}</span>
              </div>
            </div>
          </div>

          <PushNotificationSettings showToast={showToast} />

          <PinSettings showToast={showToast} />

          <button
            className="logout-btn"
            onClick={handleLogout}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "6px",
            }}
          >
            <Icon name="lock" size={16} /> ออกจากระบบ
          </button>
        </div>
      </nav>

      <main className="main-wrapper" aria-label="พื้นที่ทำงานหลัก">
        <Sidebar
          currentTab={currentTab}
          setCurrentTab={setCurrentTab}
          refillUnreadCount={refillUnreadCount}
          exchangeBadgeCount={exchangeBadgeCount}
          unrecordedOverdueCount={unrecordedOverdueCount}
          isHubAdmin={String(currentUser.role || "").toUpperCase() === "HUB_ADMIN"}
        />

        <section className="white-content-card" aria-label="เนื้อหาหน้าปัจจุบัน">
          {/* แถบแจ้งเตือนถุงเลือดที่ยังไม่ได้บันทึกการใช้งาน (เฉพาะ รพ.ของผู้ใช้ และเฉพาะหน้าจัดการคลังเลือด) */}
          {currentTab === "inventory" && (
          <UnrecordedUsageBanner
            apiBaseUrl={API_BASE_URL}
            hospitalId={parseInt(currentUser.hospitalId, 10) || 1}
            showToast={showToast}
            onRecordUse={(bagNumber) => {
              setBarcodeQuery(bagNumber);
              setCurrentTab("inventory");
              showToast(`ไปที่แท็บ "ตัดยอด" เพื่อบันทึกการใช้ถุง ${bagNumber}`);
            }}
            onChanged={() => {
              fetchRealHospitalsStock();
              fetchUnrecordedOverdueCount();
            }}
          />
          )}

          {currentTab === "dashboard" && (
            <Dashboard
              user={currentUser}
              hospitals={hospitals}
              requests={requests}
              showToast={showToast}
              onApproveRequestWithBags={handleApproveRequestWithBags}
              visibleHospitals={visibleHospitals}
              setVisibleHospitals={setVisibleHospitals}
              apiBaseUrl={API_BASE_URL}
              authToken={authToken}
              onRefreshHospitals={fetchRealHospitalsStock}
              onRefreshRequests={fetchPendingRequests}
              setCurrentTab={setCurrentTab}
            />
          )}

          {currentTab === "create-request" && (
            <BloodRequestForm
              user={currentUser}
              apiBaseUrl={API_BASE_URL}
              authToken={authToken}
              showToast={showToast}
              onFormSuccess={() => setCurrentTab("dashboard")}
            />
          )}

          {currentTab === "inventory" && (
            <Inventory
              barcodeQuery={barcodeQuery}
              setBarcodeQuery={setBarcodeQuery}
              user={currentUser}
              hospitals={hospitals}
              apiBaseUrl={API_BASE_URL}
              authToken={authToken}
              showToast={showToast}
              onActionRefresh={fetchRealHospitalsStock}
              requests={requests}
              onReceiveRequest={handleReceiveRequest}
              setExchangeBadgeCount={setExchangeBadgeCount}
            />
          )}

          {currentTab === "patient-refill" && (
            <PatientRefillView
              user={currentUser}
              hospitals={hospitals}
              apiBaseUrl={API_BASE_URL}
              authToken={authToken}
              showToast={showToast}
              onRefreshUnread={fetchRefillUnreadCount}
            />
          )}

          {currentTab === "reports" && (
            <Reports
              apiBaseUrl={API_BASE_URL}
              authToken={authToken}
              showToast={showToast}
              currentUser={currentUser}
              hospitals={hospitals}
            />
          )}

          {currentTab === "admin-settings" &&
            String(currentUser.role || "").toUpperCase() === "HUB_ADMIN" && (
              <AdminSettings
                apiBaseUrl={API_BASE_URL}
                currentUser={currentUser}
                showToast={showToast}
              />
            )}

          {currentTab === "version-history" && (
            <VersionHistory
              showToast={showToast}
              onBack={() => setCurrentTab("dashboard")}
            />
          )}

          {currentTab === "users" && (
            <UserManagement
              apiBaseUrl={API_BASE_URL}
              authToken={authToken}
              showToast={showToast}
              currentUser={currentUser}
              hospitals={hospitals}
              onRefreshHospitals={fetchRealHospitalsStock}
            />
          )}
        </section>
      </main>

      <footer
        className="system-copyright"
        style={{
          textAlign: "center",
          padding: "15px 10px",
          fontSize: "11px",
          color: "#ffffff",
          opacity: 0.8,
        }}
      >
        <div>
          © 2026 Chiang Rai Provincial Blood Logistics Network Developed by
          Agekachan Parameeyong All Rights Reserved.
        </div>
        <button
          type="button"
          onClick={() => setCurrentTab("version-history")}
          title="ดูประวัติการอัปเดตระบบ"
          style={{
            marginTop: "4px",
            background: "none",
            border: 0,
            padding: 0,
            color: "#ffffff",
            font: "inherit",
            textDecoration: "underline",
            cursor: "pointer",
          }}
        >
          เวอร์ชัน {APP_VERSION}
        </button>
      </footer>
    </div>
  );
}

export default App;
