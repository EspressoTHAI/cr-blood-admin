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

import { useState, useEffect } from "react";
import "./App.css";

import Login from "./pages/Login";
import Sidebar from "./components/Sidebar";
import Dashboard from "./pages/Dashboard";
import BloodRequestForm from "./pages/BloodRequestForm";
import Inventory from "./pages/Inventory";
import UserManagement from "./pages/UserManagement";
import PatientRefillView from "./pages/PatientRefillView";
import Reports from "./pages/Reports";

function App() {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [currentUser, setCurrentUser] = useState({
    username: "",
    firstName: "",
    role: "",
    hospitalId: 1,
  });
  const [currentTab, setCurrentTab] = useState("dashboard");
  const [toastMessage, setToastMessage] = useState("");
  const [barcodeQuery, setBarcodeQuery] = useState("");
  const [requests, setRequests] = useState([]);
  const [hospitals, setHospitals] = useState([]);

  // 🟢 State ตัวเลขแจ้งเตือน Badge
  const [refillUnreadCount, setRefillUnreadCount] = useState(0);
  const [exchangeBadgeCount, setExchangeBadgeCount] = useState(0);

  const [visibleHospitals, setVisibleHospitals] = useState({});
  const API_BASE_URL = "http://localhost:5122";

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(""), 4000);
  };

  // 🟢 ฟังก์ชันดึงยอด Unread ของระบบส่งต่อเติมเลือด
  const fetchRefillUnreadCount = () => {
    const hospId = currentUser.hospitalId || 1;
    fetch(`${API_BASE_URL}/api/BloodBank/patient-refill/inbox/${hospId}`)
      .then((res) => {
        if (!res.ok) throw new Error("ดึงข้อมูล unread ไม่สำเร็จ");
        return res.json();
      })
      .then((data) => {
        setRefillUnreadCount(data.unreadCount || 0);
      })
      .catch((err) => console.error("Error fetching refill unread:", err));
  };

  // 🟢 ฟังก์ชันดึงยอดประกาศแลกเปลี่ยนเลือดจาก รพ. อื่นเพื่อแสดง Badge
  const fetchExchangeBadgeCount = () => {
    const hospId = currentUser.hospitalId || 1;
    fetch(`${API_BASE_URL}/api/BloodBank/exchange/feed/${hospId}`)
      .then((res) => res.json())
      .then((data) => {
        setExchangeBadgeCount((data || []).length);
      })
      .catch((err) => console.error("Error fetching exchange badge:", err));
  };

  const fetchPendingRequests = () => {
    fetch(`${API_BASE_URL}/api/BloodBank/requests/pending`)
      .then((res) => {
        if (!res.ok) throw new Error("ไม่สามารถดึงข้อมูลคำขอเบิกได้");
        return res.json();
      })
      .then((data) => setRequests(data))
      .catch((err) => console.error("Error requests:", err));
  };

  const fetchRealHospitalsStock = () => {
    fetch(`${API_BASE_URL}/api/BloodBank/stock/summary`)
      .then(async (res) => {
        if (!res.ok) {
          const errText = await res.text();
          throw new Error(errText || "ไม่สามารถดึงข้อมูลคลังรวมจังหวัดได้");
        }
        return res.json();
      })
      .then((data) => setHospitals(data))
      .catch((err) => {
        console.error("Error fetching hospitals stock:", err);
        showToast("⚠️ ไม่สามารถดึงข้อมูลสรุปคลังเลือดรวมระดับจังหวัดได้");
      });
  };

  useEffect(() => {
    if (isLoggedIn) {
      fetchPendingRequests();
      fetchRealHospitalsStock();
      fetchRefillUnreadCount();
      fetchExchangeBadgeCount();

      // 🔄 Polling ข้อมูลหลักทุก 5 วินาที เพื่อให้สถานะจากเครื่องอื่น
      // อัปเดตโดยไม่ต้องสลับหน้า
      const timer = setInterval(() => {
        fetchPendingRequests();
        fetchRealHospitalsStock();
        fetchRefillUnreadCount();
        fetchExchangeBadgeCount();
      }, 5000);

      return () => clearInterval(timer);
    }
  }, [isLoggedIn]);

  const handleApproveRequestWithBags = (id, patientName, bagIds) => {
    const payload = { BagNumbers: bagIds };
    fetch(`${API_BASE_URL}/api/BloodBank/requests/approve/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(async (res) => {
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
    fetch(`${API_BASE_URL}/api/BloodBank/requests/receive/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    })
      .then(async (res) => {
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

  const handleLoginSuccess = (userData) => {
    setCurrentUser({
      id: userData.id || userData.Id,
      username: userData.username || userData.Username,
      firstName:
        userData.firstName || userData.FirstName || "เจ้าหน้าที่เทคนิคการแพทย์",
      role: userData.role || userData.Role,
      hospitalId:
        userData.hospitalId || userData.hospital_id || userData.HospitalId,
    });
    setIsLoggedIn(true);
    showToast(`🔓 ยินดีต้อนรับเข้าสู่ระบบบริหารจัดการคลังโลหิตจังหวัดเชียงราย`);
  };

  const handleLogout = () => {
    setIsLoggedIn(false);
    setCurrentUser({ username: "", firstName: "", role: "", hospitalId: 1 });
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

      <nav className="top-navbar">
        <div className="brand-section">
          <div className="logo-icon">🧊 CRHRBU</div>
          <div className="breadcrumbs">
            ระบบแผงควบคุมสารสนเทศคลังโลหิตส่วนกลางจังหวัดเชียงราย
          </div>
        </div>
        <div className="top-right-controls">
          <div className="status-text-badge">
            👤 เจ้าหน้าที่ประจำการ: <strong>{currentUser.firstName}</strong> |
            ระดับสิทธิ์:{" "}
            <span className="role-highlight-text">{currentUser.role}</span>
          </div>
          <button className="logout-btn" onClick={handleLogout}>
            🔒 ออกจากระบบ
          </button>
        </div>
      </nav>

      <div className="main-wrapper">
        <Sidebar
          currentTab={currentTab}
          setCurrentTab={setCurrentTab}
          refillUnreadCount={refillUnreadCount}
          exchangeBadgeCount={exchangeBadgeCount}
        />

        <section className="white-content-card">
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
              onRefreshHospitals={fetchRealHospitalsStock}
              onRefreshRequests={fetchPendingRequests}
            />
          )}

          {currentTab === "create-request" && (
            <BloodRequestForm
              user={currentUser}
              apiBaseUrl={API_BASE_URL}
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
              showToast={showToast}
              onRefreshUnread={fetchRefillUnreadCount}
            />
          )}

          {currentTab === "reports" && (
            <Reports apiBaseUrl={API_BASE_URL} showToast={showToast} />
          )}

          {currentTab === "users" && (
            <UserManagement
              apiBaseUrl={API_BASE_URL}
              showToast={showToast}
              currentUser={currentUser}
              hospitals={hospitals}
              onRefreshHospitals={fetchRealHospitalsStock}
            />
          )}
        </section>
      </div>
      {/* 🟢 ย้ายมาไว้นอกสุดด้านล่างของระบบ */}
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
      </footer>
    </div>
  );
}

export default App;
