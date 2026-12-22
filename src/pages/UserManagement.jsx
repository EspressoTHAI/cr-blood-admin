import { apiFetch } from "../api/apiClient";
import { useState, useEffect, useCallback } from "react";
import Icon from "../components/Icon";

function UserManagement({
  apiBaseUrl,
  hospitals,
  showToast,
  currentUser,
  onRefreshHospitals,
}) {
  // 🎯 State สำหรับคุม Tab ย่อย
  const [activeSubTab, setActiveSubTab] = useState("users");

  // ตรวจสอบสิทธิ์สิทธิ์ส่วนกลาง (HUB_ADMIN)
  const isHubAdmin =
    currentUser?.role?.toUpperCase() === "HUB_ADMIN" ||
    currentUser?.Role?.toUpperCase() === "HUB_ADMIN";

  // NODE_ADMIN: ล้าง PIN ได้เฉพาะผู้ใช้ใน รพ.ตัวเอง (รายชื่อจาก API ถูกกรองตาม รพ. อยู่แล้ว)
  const isNodeAdmin =
    currentUser?.role?.toUpperCase() === "NODE_ADMIN" ||
    currentUser?.Role?.toUpperCase() === "NODE_ADMIN";
  const showManageColumn = isHubAdmin || isNodeAdmin;

  // 🎯 States สำหรับจัดการผู้ใช้งาน (Users)
  const [users, setUsers] = useState([]);
  const [loadingUser, setLoadingUser] = useState(false);
  const [pendingUsers, setPendingUsers] = useState([]);

  // ค้นหาและแบ่งหน้ารายชื่อผู้ใช้งาน (เพิ่มเฉพาะส่วน Users)
  const [userSearch, setUserSearch] = useState("");
  const [userPage, setUserPage] = useState(1);
  const usersPerPage = 10;

  // 🌟 เพิ่มสเตทควบคุมการสลับโหมด ลงทะเบียน / แก้ไขข้อมูล
  const [isEditing, setIsEditing] = useState(false);
  const [editUserId, setEditUserId] = useState(null);

  const [registerForm, setRegisterForm] = useState({
    username: "",
    password: "",
    firstname: "",
    lastname: "",
    nationId: "",
    role: "COMMUNITY_ADMIN",
    hospitalId: "",
    oneplatformToken: "", // 🌟 เพิ่มฟิลด์รองรับ Token ในแบบฟอร์ม
    isReceiveAlert: true, // 🌟 เพิ่มฟิลด์รองรับสวิตช์เปิด/ปิดในแบบฟอร์ม
  });

  // 🎯 State สำหรับจัดการโรงพยาบาล (Hospitals)
  const [hospitalForm, setHospitalForm] = useState({
    name: "",
    type: "COMMUNITY",
  });
  const [loadingHospital, setLoadingHospital] = useState(false);

  // ==========================================
  // 🚀 ฟังก์ชันดึงข้อมูลบัญชีรายชื่อทั้งหมด
  // ==========================================
  const fetchUsers = useCallback(() => {
    apiFetch(`${apiBaseUrl}/api/bloodbank/users`)
      .then((res) => res.json())
      .then((data) => setUsers(data))
      .catch((err) => console.error("Error fetching users:", err));
  }, [apiBaseUrl]);

  const fetchPendingUsers = useCallback(() => {
    apiFetch(`${apiBaseUrl}/api/user/pending`)
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => setPendingUsers(Array.isArray(data) ? data : []))
      .catch((err) => console.error("Error fetching pending users:", err));
  }, [apiBaseUrl]);

  const approvePendingUser = (user, role) => {
    const hospitalId = window.prompt(
      "ระบุ Hospital ID ที่จะกำหนดให้ผู้ใช้ (เว้นว่างได้)",
      user.hospitalId || "",
    );
    if (hospitalId === null) return;
    apiFetch(`${apiBaseUrl}/api/user/${user.id}/approve`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        role,
        hospitalId: hospitalId === "" ? null : parseInt(hospitalId),
      }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || "ไม่สามารถอนุมัติได้");
        showToast(`✅ อนุมัติ ${user.firstName} ${user.lastName} สำเร็จ`);
        fetchPendingUsers();
        fetchUsers();
      })
      .catch((err) => showToast(`❌ ${err.message}`));
  };

  const rejectPendingUser = (user) => {
    if (!window.confirm(`ยืนยันการปฏิเสธ ${user.firstName} ${user.lastName}?`))
      return;
    apiFetch(`${apiBaseUrl}/api/user/${user.id}/reject`, { method: "PUT" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || "ไม่สามารถปฏิเสธได้");
        showToast("ปฏิเสธผู้ใช้งานเรียบร้อย");
        fetchPendingUsers();
        fetchUsers();
      })
      .catch((err) => showToast(`❌ ${err.message}`));
  };

  useEffect(() => {
    fetchUsers();
    fetchPendingUsers();
  }, [fetchUsers, fetchPendingUsers]);

  // ==========================================
  // 🚀 ฟังก์ชันบันทึกข้อมูล (Submit Handlers)
  // ==========================================

  // ฟังก์ชันสลับการทำงานระหว่าง บันทึกใหม่ หรือ อัปเดตข้อมูลเก่า
  const handleRegisterSubmit = (e) => {
    e.preventDefault();
    if (!isHubAdmin) {
      showToast("⛔ คุณไม่มีสิทธิ์จัดการข้อมูลสมาชิก");
      return;
    }

    // ตรวจสอบข้อมูลทั่วไปที่จำเป็น
    if (
      !registerForm.username.trim() ||
      !registerForm.firstname.trim() ||
      !registerForm.lastname.trim() ||
      !registerForm.hospitalId
    ) {
      showToast("⚠️ กรุณากรอกข้อมูลที่จำเป็นให้ครบถ้วน");
      return;
    }

    // ตรวจสอบเลขประจำตัวประชาชน 13 หลัก (Required)
    if (!/^\d{13}$/.test((registerForm.nationId || "").trim())) {
      alert("กรุณากรอกเลขประจำตัวประชาชนให้ครบ 13 หลัก");
      return;
    }

    setLoadingUser(true);

    // 🌟 แมปตัวแปรชุดข้อมูล Token เพิ่มเติมลงไปในโครงสร้าง Payload เพื่อส่งข้ามไปฝั่งหลังบ้าน
    const payload = {
      Username: registerForm.username.trim(),
      Password: registerForm.password, // จะเป็นค่าว่างได้หากอยู่ในโหมดแก้ไขและไม่ต้องการเปลี่ยนรหัสผ่าน
      Role: registerForm.role,
      hospital_id: parseInt(registerForm.hospitalId),
      Firstname: registerForm.firstname.trim(),
      Lastname: registerForm.lastname.trim(),
      NationId: registerForm.nationId.trim() || null,
      OneplatformToken: registerForm.oneplatformToken.trim(), // 🌟 ยัดค่า Token ส่งเข้าระบบ API
      IsReceiveAlert: registerForm.isReceiveAlert, // 🌟 ยัดค่าสวิตช์เปิดปิดส่งเข้าระบบ API
    };

    // 🌟 เลือก URL และ Method ตามโหมดการทำงาน (หากคำสั่งคือแก้ไขให้ยิงไประบบ PUT)
    const url = isEditing
      ? `${apiBaseUrl}/api/bloodbank/users/${editUserId}`
      : `${apiBaseUrl}/api/Bloodbank/users/register`;

    const method = isEditing ? "PUT" : "POST";

    apiFetch(url, {
      method: method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    })
      .then(async (res) => {
        if (!res.ok) {
          const errText = await res.text();
          throw new Error(
            errText || "เกิดข้อผิดพลาดในการบันทึกข้อมูลลงฐานข้อมูล",
          );
        }
        return res.json();
      })
      .then(() => {
        showToast(
          isEditing
            ? "📝 แก้ไขข้อมูลผู้ใช้งานเรียบร้อยแล้ว!"
            : "👤 สร้างผู้ใช้งานรายใหม่สำเร็จ!",
        );
        // ล้างสเตทฟอร์มกลับคืนค่าตั้งต้น
        handleCancelEdit();
        fetchUsers();
      })
      .catch((err) => showToast(`❌ ล้มเหลว: ${err.message}`))
      .finally(() => setLoadingUser(false));
  };

  // 🌟 ฟังก์ชันเมื่อคลิกปุ่มแก้ไข: กางข้อมูลแถวนั้นๆ เข้าสู่แบบฟอร์มเพื่อแก้ไขทันที
  const handleEditClick = (user) => {
    if (!isHubAdmin) {
      showToast("⛔ คุณไม่มีสิทธิ์ในการแก้ไขข้อมูล");
      return;
    }
    setIsEditing(true);
    setEditUserId(user.id);
    setRegisterForm({
      username: user.username,
      password: "", // ปล่อยว่างไว้ หากไม่ต้องการเปลี่ยนรหัสผ่านใหม่
      firstname: user.firstname || user.first_name || "",
      lastname: user.lastname || user.last_name || "",
      nationId: user.nationId || user.nation_id || "",
      role: user.role,
      hospitalId: user.hospitalId || user.hospital_id || "",
      oneplatformToken: user.oneplatformToken || user.oneplatform_token || "", // 🌟 กางค่า Token เก่าออกมาแสดงผลบนฟอร์ม
      isReceiveAlert: user.isReceiveAlert ?? user.is_receive_alert ?? true, // 🌟 กางสวิตช์เดิมออกมาแสดงผลบนฟอร์ม
    });
    showToast(`📝 กำลังแก้ไขบัญชี: ${user.username}`);
  };

  // ฟังก์ชันยกเลิกโหมดแก้ไขข้อมูล
  const handleCancelEdit = () => {
    setIsEditing(false);
    setEditUserId(null);
    setRegisterForm({
      username: "",
      password: "",
      firstname: "",
      lastname: "",
      nationId: "",
      role: "COMMUNITY_ADMIN",
      hospitalId: "",
      oneplatformToken: "",
      isReceiveAlert: true, // 🌟 รีเซ็ตค่าฟิลด์แจ้งเตือนกลับคืนค่าเริ่มต้น
    });
  };

  // 🌟 ฟังก์ชันลบบัญชีผู้ใช้ (เชื่อมต่อคำสั่ง DELETE ข้ามไปยังคลังข้อมูลจริงแล้ว)
  const handleDeleteUser = (userId, username) => {
    if (!isHubAdmin) {
      showToast("⛔ คุณไม่มีสิทธิ์ในการลบผู้ใช้งาน");
      return;
    }

    if (
      window.confirm(
        `⚠️ ยืนยันคำสั่งลบ: คุณต้องการลบบัญชี "${username}" ออกจากระบบถาวรใช่หรือไม่?`,
      )
    ) {
      apiFetch(`${apiBaseUrl}/api/bloodbank/users/${userId}`, {
        method: "DELETE",
      })
        .then(async (res) => {
          if (!res.ok) {
            const errText = await res.text();
            throw new Error(errText || "ฐานข้อมูลปฏิเสธคำสั่งลบ");
          }
          showToast(`🗑️ ลบบัญชีผู้ใช้ ${username} สำเร็จ`);
          if (userId === editUserId) handleCancelEdit(); // ถ้าระหว่างแก้ไขแล้วโดนกดลบ ให้เคลียร์ฟอร์มด้วย
          fetchUsers();
        })
        .catch((err) => showToast(`❌ ล้มเหลว: ${err.message}`));
    }
  };

  // ล้าง PIN + ปลดล็อกการเข้าสู่ระบบ (ผู้ใช้ลืม PIN หรือถูกล็อกจากใส่รหัสผิด)
  const handleResetPin = (userId, username) => {
    if (
      !window.confirm(
        `ล้าง PIN และปลดล็อกการเข้าสู่ระบบของ "${username}"?\nผู้ใช้จะต้องเข้าสู่ระบบขั้นที่ 2 ด้วย Username + Password จนกว่าจะตั้ง PIN ใหม่`,
      )
    ) {
      return;
    }

    apiFetch(`${apiBaseUrl}/api/auth/pin/users/${userId}`, { method: "DELETE" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.message || "ล้าง PIN ไม่สำเร็จ");
        }
        showToast(data.message || `ล้าง PIN ของ ${username} แล้ว`);
      })
      .catch((err) => showToast(`❌ ล้มเหลว: ${err.message}`));
  };

  // ฟังก์ชันเพิ่มโรงพยาบาลใหม่
  const handleHospitalSubmit = (e) => {
    e.preventDefault();
    if (!hospitalForm.name.trim()) {
      showToast("⚠️ กรุณาระบุชื่อโรงพยาบาล");
      return;
    }

    setLoadingHospital(true);
    apiFetch(`${apiBaseUrl}/api/bloodbank/hospitals/create`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: hospitalForm.name.trim(),
        type: hospitalForm.type,
      }),
    })
      .then(async (res) => {
        if (!res.ok) {
          const errText = await res.text();
          throw new Error(errText || "ไม่สามารถเพิ่มโรงพยาบาลได้");
        }
        return res.json();
      })
      .then(() => {
        showToast("🏥 เพิ่มเครือข่ายโรงพยาบาลสำเร็จ!");
        setHospitalForm({ name: "", type: "COMMUNITY" });
        if (onRefreshHospitals) onRefreshHospitals();
      })
      .catch((err) => showToast(`❌ เกิดข้อผิดพลาด: ${err.message}`))
      .finally(() => setLoadingHospital(false));
  };

  // ==========================================
  // 🎨 การออกแบบ UI ย่อย (Helpers)
  // ==========================================
  const getRoleBadge = (role) => {
    const cleanRole = role?.toUpperCase();
    if (cleanRole === "HUB_ADMIN")
      return (
        <span
          style={{
            background: "#fee2e2",
            color: "#b91c1c",
            padding: "4px 8px",
            borderRadius: "4px",
            fontSize: "11px",
            fontWeight: "bold",
          }}
        >
          <Icon
            name="crown"
            size={14}
            style={{
              display: "inline-block",
              verticalAlign: "middle",
              marginRight: "4px",
            }}
          />
          ศูนย์ (HUB)
        </span>
      );
    if (cleanRole === "NODE_ADMIN")
      return (
        <span
          style={{
            background: "#e0e7ff",
            color: "#4338ca",
            padding: "4px 8px",
            borderRadius: "4px",
            fontSize: "11px",
            fontWeight: "bold",
          }}
        >
          <Icon
            name="shield"
            size={14}
            style={{
              display: "inline-block",
              verticalAlign: "middle",
              marginRight: "4px",
            }}
          />
          แม่ข่าย (NODE)
        </span>
      );
    return (
      <span
        style={{
          background: "#f0fdf4",
          color: "#166534",
          padding: "4px 8px",
          borderRadius: "4px",
          fontSize: "11px",
          fontWeight: "bold",
        }}
      >
        <Icon
          name="hospital"
          size={14}
          style={{
            display: "inline-block",
            verticalAlign: "middle",
            marginRight: "4px",
          }}
        />
        ลูกข่าย (COM)
      </span>
    );
  };

  const getHospTypeBadge = (type) => {
    if (type === "HUB")
      return (
        <span style={{ color: "#ef4444", fontWeight: "bold" }}>
          ศูนย์คลังหลัก (HUB)
        </span>
      );
    if (type === "NODE")
      return (
        <span style={{ color: "#3b82f6", fontWeight: "bold" }}>
          แม่ข่ายโซน (NODE)
        </span>
      );
    return (
      <span style={{ color: "#10b981", fontWeight: "bold" }}>
        ชุมชนลูกข่าย (COMMUNITY)
      </span>
    );
  };

  // กรองรายชื่อจากไอดี บัญชี ชื่อ-นามสกุล สิทธิ์ และโรงพยาบาล
  const filteredUsers = users.filter((u) => {
    const targetHospitalId = u.hospitalId || u.hospital_id;
    const hosp = hospitals.find(
      (h) => String(h.hospitalId || h.id) === String(targetHospitalId),
    );
    const searchText = [
      u.id,
      u.username,
      u.firstname,
      u.first_name,
      u.lastname,
      u.last_name,
      u.role,
      targetHospitalId,
      hosp?.hospitalName,
      hosp?.name,
    ]
      .filter((value) => value !== null && value !== undefined)
      .join(" ")
      .toLowerCase();

    return searchText.includes(userSearch.trim().toLowerCase());
  });
  const userTotalPages = Math.ceil(filteredUsers.length / usersPerPage);
  const paginatedUsers = filteredUsers.slice(
    (userPage - 1) * usersPerPage,
    userPage * usersPerPage,
  );

  return (
    <div className="tab-core user-management-responsive">
      <div className="page-title-row" style={{ marginBottom: "20px" }}>
        <h2 style={{ margin: 0, fontSize: "18px", color: "#1e293b" }}>
          <Icon
            name="settings"
            size={18}
            style={{
              display: "inline-block",
              verticalAlign: "middle",
              marginRight: "6px",
            }}
          />
          ระบบบริหารจัดการข้อมูลและสิทธิ์ผู้ใช้งานเครือข่าย (Admin Panel)
        </h2>
      </div>

      {/* เมนู Sub-Tabs */}
      <div
        style={{
          display: "flex",
          gap: "15px",
          marginBottom: "25px",
          borderBottom: "2px solid #e2e8f0",
          paddingBottom: "10px",
        }}
      >
        <button
          onClick={() => setActiveSubTab("users")}
          style={{
            padding: "8px 16px",
            fontSize: "14px",
            fontWeight: "bold",
            background: activeSubTab === "users" ? "#1e293b" : "transparent",
            color: activeSubTab === "users" ? "#fff" : "#64748b",
            border: "none",
            borderRadius: "8px",
            cursor: "pointer",
          }}
        >
          <Icon
            name="users"
            size={16}
            style={{
              display: "inline-block",
              verticalAlign: "middle",
              marginRight: "5px",
            }}
          />
          จัดการบัญชีผู้ใช้ ({users.length})
        </button>
        <button
          onClick={() => {
            setActiveSubTab("pending");
            fetchPendingUsers();
          }}
          style={{
            padding: "8px 16px",
            fontSize: "14px",
            fontWeight: "bold",
            background: activeSubTab === "pending" ? "#f59e0b" : "transparent",
            color: activeSubTab === "pending" ? "#fff" : "#64748b",
            border: "none",
            borderRadius: "8px",
            cursor: "pointer",
          }}
        >
          <Icon
            name="hourglass"
            size={16}
            style={{
              display: "inline-block",
              verticalAlign: "middle",
              marginRight: "5px",
            }}
          />
          รออนุมัติ ({pendingUsers.length})
        </button>
        <button
          onClick={() => setActiveSubTab("hospitals")}
          style={{
            padding: "8px 16px",
            fontSize: "14px",
            fontWeight: "bold",
            background:
              activeSubTab === "hospitals" ? "#1e293b" : "transparent",
            color: activeSubTab === "hospitals" ? "#fff" : "#64748b",
            border: "none",
            borderRadius: "8px",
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
          จัดการโรงพยาบาล ({hospitals?.length || 0})
        </button>
      </div>

      {/* 🔵 ส่วนที่ 1: จัดการบัญชีผู้ใช้งาน (USERS) */}
      {activeSubTab === "users" && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: isHubAdmin ? "1fr 1.5fr" : "1fr",
            gap: "25px",
            alignItems: "start",
          }}
        >
          {/* บล็อกแบบฟอร์ม (รองรับการสลับโหมดระหว่างเพิ่มใหม่หรือกดแก้ไข) */}
          {isHubAdmin ? (
            <div
              style={{
                background: "#ffffff",
                padding: "20px",
                borderRadius: "12px",
                border: isEditing ? "2px solid #f59e0b" : "1px solid #e2e8f0",
              }}
            >
              <h3
                style={{
                  margin: "0 0 15px 0",
                  fontSize: "14px",
                  color: isEditing ? "#d97706" : "#0f172a",
                  fontWeight: "bold",
                  borderBottom: "1px solid #f1f5f9",
                  paddingBottom: "8px",
                }}
              >
                {isEditing ? (
                  <>
                    <Icon
                      name="edit"
                      size={16}
                      style={{
                        display: "inline-block",
                        verticalAlign: "middle",
                        marginRight: "5px",
                      }}
                    />
                    แก้ไขข้อมูลเจ้าหน้าที่ระบบ
                  </>
                ) : (
                  <>
                    <Icon
                      name="lock"
                      size={16}
                      style={{
                        display: "inline-block",
                        verticalAlign: "middle",
                        marginRight: "5px",
                      }}
                    />
                    ลงทะเบียนผู้ใช้ใหม่
                  </>
                )}
              </h3>
              <form onSubmit={handleRegisterSubmit}>
                <div style={{ marginBottom: "12px" }}>
                  <label
                    style={{
                      fontSize: "12px",
                      color: "#475569",
                      display: "block",
                      marginBottom: "4px",
                      fontWeight: "500",
                    }}
                  >
                    ชื่อบัญชีผู้ใช้งาน (Username) *
                  </label>
                  <input
                    type="text"
                    disabled={isEditing}
                    value={registerForm.username}
                    onChange={(e) =>
                      setRegisterForm({
                        ...registerForm,
                        username: e.target.value,
                      })
                    }
                    placeholder="ภาษาอังกฤษ เช่น cr_user"
                    style={{
                      width: "100%",
                      padding: "10px 12px",
                      borderRadius: "6px",
                      border: "1px solid #cbd5e1",
                      boxSizing: "border-box",
                      backgroundColor: isEditing ? "#f1f5f9" : "#fff",
                    }}
                    required
                  />
                </div>

                <div style={{ marginBottom: "12px" }}>
                  <label
                    style={{
                      fontSize: "12px",
                      color: "#475569",
                      display: "block",
                      marginBottom: "4px",
                      fontWeight: "500",
                    }}
                  >
                    {isEditing
                      ? "รหัสผ่านใหม่ (ปล่อยว่างไว้หากใช้รหัสเดิม)"
                      : "รหัสผ่านระบบ (Password) *"}
                  </label>
                  <input
                    type="password"
                    value={registerForm.password}
                    onChange={(e) =>
                      setRegisterForm({
                        ...registerForm,
                        password: e.target.value,
                      })
                    }
                    placeholder={
                      isEditing
                        ? "ระบุรหัสผ่านใหม่เฉพาะเมื่อต้องการเปลี่ยน"
                        : "กำหนดรหัสผ่านเข้าใช้งาน"
                    }
                    style={{
                      width: "100%",
                      padding: "10px 12px",
                      borderRadius: "6px",
                      border: "1px solid #cbd5e1",
                      boxSizing: "border-box",
                    }}
                    required={!isEditing}
                  />
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: "10px",
                    marginBottom: "12px",
                  }}
                >
                  <div>
                    <label
                      style={{
                        fontSize: "12px",
                        color: "#475569",
                        display: "block",
                        marginBottom: "4px",
                        fontWeight: "500",
                      }}
                    >
                      ชื่อจริง *
                    </label>
                    <input
                      required
                      type="text"
                      value={registerForm.firstname}
                      onChange={(e) =>
                        setRegisterForm({
                          ...registerForm,
                          firstname: e.target.value,
                        })
                      }
                      placeholder="ชื่อจริง"
                      style={{
                        width: "100%",
                        padding: "10px 12px",
                        border: "1px solid #cbd5e1",
                        borderRadius: "6px",
                        boxSizing: "border-box",
                      }}
                    />
                  </div>
                  <div>
                    <label
                      style={{
                        fontSize: "12px",
                        color: "#475569",
                        display: "block",
                        marginBottom: "4px",
                        fontWeight: "500",
                      }}
                    >
                      นามสกุล *
                    </label>
                    <input
                      required
                      type="text"
                      value={registerForm.lastname}
                      onChange={(e) =>
                        setRegisterForm({
                          ...registerForm,
                          lastname: e.target.value,
                        })
                      }
                      placeholder="นามสกุล"
                      style={{
                        width: "100%",
                        padding: "10px 12px",
                        border: "1px solid #cbd5e1",
                        borderRadius: "6px",
                        boxSizing: "border-box",
                      }}
                    />
                  </div>
                </div>

                <div style={{ marginTop: "10px" }}>
                  <label
                    style={{
                      fontSize: "12px",
                      color: "#475569",
                      display: "block",
                      marginBottom: "4px",
                      fontWeight: "500",
                    }}
                  >
                    เลขประจำตัวประชาชน 13 หลัก*
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength="13"
                    required
                    onInvalid={(e) =>
                      e.currentTarget.setCustomValidity(
                        "กรุณากรอกเลขประจำตัวประชาชน 13 หลัก",
                      )
                    }
                    onInput={(e) => e.currentTarget.setCustomValidity("")}
                    value={registerForm.nationId}
                    onChange={(e) =>
                      setRegisterForm({
                        ...registerForm,
                        nationId: e.target.value
                          .replace(/\D/g, "")
                          .slice(0, 13),
                      })
                    }
                    placeholder="กรอกเลขประจำตัวประชาชน 13 หลัก"
                    style={{
                      width: "100%",
                      padding: "10px 12px",
                      border: "1px solid #cbd5e1",
                      borderRadius: "6px",
                      boxSizing: "border-box",
                    }}
                  />
                </div>

                <div style={{ marginBottom: "12px" }}>
                  <label
                    style={{
                      fontSize: "12px",
                      color: "#475569",
                      display: "block",
                      marginBottom: "4px",
                      fontWeight: "500",
                    }}
                  >
                    ระดับสิทธิ์การใช้งาน (System Role)
                  </label>
                  <select
                    value={registerForm.role}
                    onChange={(e) =>
                      setRegisterForm({ ...registerForm, role: e.target.value })
                    }
                    style={{
                      width: "100%",
                      padding: "10px 12px",
                      borderRadius: "6px",
                      border: "1px solid #cbd5e1",
                      background: "#fff",
                    }}
                  >
                    <option value="COMMUNITY_ADMIN">
                      COMMUNITY_ADMIN (แอดมิน รพ.ลูกข่าย)
                    </option>
                    <option value="NODE_ADMIN">
                      NODE_ADMIN (แอดมิน รพ.แม่ข่าย)
                    </option>
                    <option value="HUB_ADMIN">
                      HUB_ADMIN (ผู้จัดการคลังใหญ่ รพ.ศูนย์)
                    </option>
                  </select>
                </div>

                <div style={{ marginBottom: "12px" }}>
                  <label
                    style={{
                      fontSize: "12px",
                      color: "#475569",
                      display: "block",
                      marginBottom: "4px",
                      fontWeight: "500",
                    }}
                  >
                    <Icon
                      name="building"
                      size={14}
                      style={{
                        display: "inline-block",
                        verticalAlign: "middle",
                        marginRight: "5px",
                      }}
                    />
                    สังกัดโรงพยาบาล (Hospital Mapping) *
                  </label>
                  <select
                    value={registerForm.hospitalId}
                    onChange={(e) =>
                      setRegisterForm({
                        ...registerForm,
                        hospitalId: e.target.value,
                      })
                    }
                    style={{
                      width: "100%",
                      padding: "10px 12px",
                      borderRadius: "6px",
                      border: "1px solid #cbd5e1",
                      background: "#fff",
                    }}
                    required
                  >
                    <option value="">-- เลือกโรงพยาบาลต้นสังกัด --</option>
                    {hospitals.map((h) => {
                      const hId = h.hospitalId || h.id;
                      const hName = h.hospitalName || h.name;
                      return (
                        <option key={hId} value={hId}>
                          {hName} ({h.hospitalType || h.type})
                        </option>
                      );
                    })}
                  </select>
                </div>

                {/* 🌟 [NEW UI FIELD] กล่องข้อความสำหรับระบุช่องเก็บ Oneplatform Token */}
                <div style={{ marginBottom: "12px" }}>
                  <label
                    style={{
                      fontSize: "12px",
                      color: "#1e3a8a",
                      display: "block",
                      marginBottom: "4px",
                      fontWeight: "bold",
                    }}
                  >
                    <Icon
                      name="key"
                      size={14}
                      style={{
                        display: "inline-block",
                        verticalAlign: "middle",
                        marginRight: "5px",
                      }}
                    />
                    Oneplatform Token ส่วนบุคคล
                  </label>
                  <input
                    type="text"
                    value={registerForm.oneplatformToken}
                    onChange={(e) =>
                      setRegisterForm({
                        ...registerForm,
                        oneplatformToken: e.target.value,
                      })
                    }
                    placeholder="วางคีย์ Token หลักประจำตัว (ปล่อยว่างได้)"
                    style={{
                      width: "100%",
                      padding: "10px 12px",
                      borderRadius: "6px",
                      border: "1px solid #93c5fd",
                      boxSizing: "border-box",
                    }}
                  />
                </div>

                {/* 🌟 [NEW UI FIELD] ติ๊กถูกสำหรับควบคุมระบบเปิด-ปิด สัญญาณเตือนภัยรายบุคคล */}
                <div
                  style={{
                    marginBottom: "20px",
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                  }}
                >
                  <input
                    type="checkbox"
                    id="isReceiveAlert"
                    checked={registerForm.isReceiveAlert}
                    onChange={(e) =>
                      setRegisterForm({
                        ...registerForm,
                        isReceiveAlert: e.target.checked,
                      })
                    }
                    style={{ width: "16px", height: "16px", cursor: "pointer" }}
                  />
                  <label
                    htmlFor="isReceiveAlert"
                    style={{
                      fontSize: "13px",
                      color: "#1e293b",
                      fontWeight: "500",
                      cursor: "pointer",
                    }}
                  >
                    เปิดอนุญาตรับสัญญาณแจ้งเตือนคลังเลือด (Oneplatform)
                  </label>
                </div>

                <div style={{ display: "flex", gap: "8px" }}>
                  <button
                    type="submit"
                    style={{
                      flex: 2,
                      padding: "12px",
                      background: isEditing ? "#f59e0b" : "#3b82f6",
                      color: "#fff",
                      border: "none",
                      borderRadius: "6px",
                      fontWeight: "bold",
                      cursor: "pointer",
                    }}
                  >
                    {loadingUser ? (
                      "กำลังบันทึก..."
                    ) : isEditing ? (
                      <>
                        <Icon
                          name="save"
                          size={15}
                          style={{
                            display: "inline-block",
                            verticalAlign: "middle",
                            marginRight: "5px",
                          }}
                        />
                        ยืนยันบันทึกการแก้ไข
                      </>
                    ) : (
                      <>
                        <Icon
                          name="plus"
                          size={15}
                          style={{
                            display: "inline-block",
                            verticalAlign: "middle",
                            marginRight: "5px",
                          }}
                        />
                        บันทึกข้อมูลและสร้างผู้ใช้งาน
                      </>
                    )}
                  </button>
                  {isEditing && (
                    <button
                      type="button"
                      onClick={handleCancelEdit}
                      style={{
                        flex: 1,
                        padding: "12px",
                        background: "#64748b",
                        color: "#fff",
                        border: "none",
                        borderRadius: "6px",
                        fontWeight: "bold",
                        cursor: "pointer",
                      }}
                    >
                      <Icon
                        name="close"
                        size={14}
                        style={{
                          display: "inline-block",
                          verticalAlign: "middle",
                          marginRight: "4px",
                        }}
                      />
                      ยกเลิก
                    </button>
                  )}
                </div>
              </form>
            </div>
          ) : (
            <div
              style={{
                background: "#fffbeb",
                padding: "15px",
                borderRadius: "8px",
                border: "1px solid #fef3c7",
                color: "#b45309",
                fontSize: "13px",
                marginBottom: "15px",
              }}
            >
              <Icon
                name="lock"
                size={14}
                style={{
                  display: "inline-block",
                  verticalAlign: "middle",
                  marginRight: "4px",
                }}
              />
              <strong>ข้อความระบบ:</strong> เฉพาะผู้ใช้สิทธิ์ระดับ{" "}
              <strong>HUB_ADMIN (ผู้จัดการคลังใหญ่)</strong>{" "}
              เท่านั้นที่ได้รับอนุญาตสิทธิ์ให้เข้าถึงระบบการจัดการสมาชิกเครือข่ายจังหวัด
            </div>
          )}

          {/* ตารางแสดงทะเบียนสมาชิกเครือข่าย */}
          <div
            className="table-container-white"
            style={{
              margin: 0,
              padding: 0,
              border: "1px solid #e2e8f0",
              background: "#fff",
              borderRadius: "12px",
            }}
          >
            <div
              style={{
                padding: "15px 20px",
                borderBottom: "1px solid #e2e8f0",
                background: "#f8fafc",
                borderRadius: "12px 12px 0 0",
              }}
            >
              <h3 style={{ margin: 0, fontSize: "14px", color: "#334155" }}>
                <Icon
                  name="clipboard"
                  size={16}
                  style={{
                    display: "inline-block",
                    verticalAlign: "middle",
                    marginRight: "5px",
                  }}
                />
                ทะเบียนบัญชีผู้ใช้งานระบบคลังโลหิต
              </h3>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: "12px",
                  flexWrap: "wrap",
                  marginTop: "12px",
                }}
              >
                <div style={{ position: "relative", flex: "1 1 280px", maxWidth: "420px" }}>
                  <input
                    type="search"
                    value={userSearch}
                    onChange={(e) => {
                      setUserSearch(e.target.value);
                      setUserPage(1);
                    }}
                    placeholder="ค้นหาผู้ใช้ ชื่อ-นามสกุล สิทธิ์ หรือโรงพยาบาล..."
                    aria-label="ค้นหาบัญชีผู้ใช้งาน"
                    style={{
                      width: "100%",
                      boxSizing: "border-box",
                      padding: "9px 12px 9px 34px",
                      border: "1px solid #cbd5e1",
                      borderRadius: "8px",
                      fontSize: "13px",
                      outline: "none",
                      background: "#fff",
                    }}
                  />
                  <span
                    style={{
                      position: "absolute",
                      left: "11px",
                      top: "50%",
                      transform: "translateY(-50%)",
                      color: "#64748b",
                      pointerEvents: "none",
                      fontSize: "15px",
                    }}
                  >
                    ⌕
                  </span>
                </div>
                <span style={{ fontSize: "12px", color: "#64748b" }}>
                  พบ {filteredUsers.length} บัญชี
                </span>
              </div>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table
                className="modern-white-table"
                style={{ margin: 0, width: "100%", borderCollapse: "collapse" }}
              >
                <thead>
                  <tr style={{ background: "#f1f5f9", textAlign: "left" }}>
                    <th style={{ padding: "12px" }}>ไอดี</th>
                    <th style={{ padding: "12px" }}>บัญชีผู้ใช้</th>
                    <th style={{ padding: "12px" }}>สิทธิ์การใช้งาน</th>
                    <th style={{ padding: "12px" }}>สังกัดโรงพยาบาล</th>
                    {/* 🌟 เพิ่มคอลัมน์แสดงข้อมูลสถานะการผูก Token เบื้องต้น */}
                    <th style={{ padding: "12px" }}>Oneplatform Token</th>
                    {showManageColumn && (
                      <th style={{ padding: "12px", textAlign: "center" }}>
                        การจัดการ
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {paginatedUsers.map((u) => {
                    const targetHospitalId = u.hospitalId || u.hospital_id;
                    const hosp = hospitals.find(
                      (h) => (h.hospitalId || h.id) === targetHospitalId,
                    );
                    const currentToken =
                      u.oneplatformToken || u.oneplatform_token;
                    const currentAlertStatus =
                      u.isReceiveAlert ?? u.is_receive_alert ?? true;

                    return (
                      <tr
                        key={u.id}
                        style={{
                          borderBottom: "1px solid #e2e8f0",
                          background:
                            editUserId === u.id ? "#fffbeb" : "transparent",
                        }}
                      >
                        <td style={{ padding: "12px" }}>#{u.id}</td>
                        <td style={{ padding: "12px" }}>
                          <strong>{u.username}</strong>
                          {(u.firstname ||
                            u.lastname ||
                            u.first_name ||
                            u.last_name) && (
                            <div style={{ fontSize: "11px", color: "#64748b" }}>
                              ({u.firstname || u.first_name || "-"}{" "}
                              {u.lastname || u.last_name || "-"})
                            </div>
                          )}
                        </td>
                        <td style={{ padding: "12px" }}>
                          {getRoleBadge(u.role)}
                        </td>
                        <td style={{ padding: "12px", color: "#475569" }}>
                          {hosp
                            ? hosp.hospitalName || hosp.name
                            : `รหัส รพ. ${targetHospitalId}`}
                        </td>

                        {/* 🌟 แสดงผลข้อมูล Token และสัญลักษณ์การตั้งค่าเปิด-ปิดปัจจุบันของ User แถวนั้น */}
                        <td style={{ padding: "12px", fontSize: "11px" }}>
                          {currentToken ? (
                            <div>
                              <code
                                style={{
                                  background: "#f1f5f9",
                                  padding: "2px 4px",
                                  borderRadius: "4px",
                                  color: "#0f172a",
                                }}
                              >
                                {currentToken.length > 12
                                  ? `${currentToken.substring(0, 12)}...`
                                  : currentToken}
                              </code>
                              <span
                                style={{
                                  marginLeft: "6px",
                                  color: currentAlertStatus
                                    ? "#16a34a"
                                    : "#dc2626",
                                  fontWeight: "bold",
                                }}
                              >
                                {currentAlertStatus ? (
                                  <>
                                    <span
                                      style={{
                                        display: "inline-block",
                                        width: "8px",
                                        height: "8px",
                                        borderRadius: "50%",
                                        background: "#16a34a",
                                        marginRight: "4px",
                                        verticalAlign: "middle",
                                      }}
                                    />
                                    เปิดเตือน
                                  </>
                                ) : (
                                  <>
                                    <span
                                      style={{
                                        display: "inline-block",
                                        width: "8px",
                                        height: "8px",
                                        borderRadius: "50%",
                                        background: "#dc2626",
                                        marginRight: "4px",
                                        verticalAlign: "middle",
                                      }}
                                    />
                                    ปิดเตือน
                                  </>
                                )}
                              </span>
                            </div>
                          ) : (
                            <span
                              style={{ color: "#94a3b8", fontStyle: "italic" }}
                            >
                              ไม่มีการผูกคีย์
                            </span>
                          )}
                        </td>

                        {/* คอลัมน์ปุ่มจัดการ: HUB_ADMIN แก้ไข / ลบ / ล้าง PIN, NODE_ADMIN ล้าง PIN เท่านั้น */}
                        {showManageColumn && (
                          <td style={{ padding: "12px", textAlign: "center" }}>
                            <div
                              style={{
                                display: "flex",
                                gap: "6px",
                                justifyContent: "center",
                              }}
                            >
                              {isHubAdmin && (
                              <>
                              <button
                                onClick={() => handleEditClick(u)}
                                style={{
                                  padding: "4px 8px",
                                  background: "#f59e0b",
                                  color: "#fff",
                                  border: "none",
                                  borderRadius: "4px",
                                  fontSize: "11px",
                                  cursor: "pointer",
                                  fontWeight: "bold",
                                }}
                              >
                                <Icon
                                  name="edit"
                                  size={14}
                                  style={{
                                    display: "inline-block",
                                    verticalAlign: "middle",
                                    marginRight: "4px",
                                  }}
                                />
                                แก้ไข
                              </button>
                              <button
                                onClick={() =>
                                  handleDeleteUser(u.id, u.username)
                                }
                                style={{
                                  padding: "4px 8px",
                                  background: "#ef4444",
                                  color: "#fff",
                                  border: "none",
                                  borderRadius: "4px",
                                  fontSize: "11px",
                                  cursor: "pointer",
                                  fontWeight: "bold",
                                }}
                              >
                                <Icon
                                  name="trash"
                                  size={14}
                                  style={{
                                    display: "inline-block",
                                    verticalAlign: "middle",
                                    marginRight: "4px",
                                  }}
                                />
                                ลบ
                              </button>
                              </>
                              )}
                              <button
                                onClick={() =>
                                  handleResetPin(u.id, u.username)
                                }
                                title="ล้าง PIN และปลดล็อกการเข้าสู่ระบบ"
                                style={{
                                  padding: "4px 8px",
                                  background: "#475569",
                                  color: "#fff",
                                  border: "none",
                                  borderRadius: "4px",
                                  fontSize: "11px",
                                  cursor: "pointer",
                                  fontWeight: "bold",
                                }}
                              >
                                <Icon
                                  name="key"
                                  size={14}
                                  style={{
                                    display: "inline-block",
                                    verticalAlign: "middle",
                                    marginRight: "4px",
                                  }}
                                />
                                ล้าง PIN
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                  {filteredUsers.length === 0 && (
                    <tr>
                      <td
                        colSpan={showManageColumn ? "6" : "5"}
                        style={{ textAlign: "center", padding: "20px" }}
                      >
                        {users.length === 0
                          ? "ยังไม่มีข้อมูลบัญชีผู้ใช้"
                          : "ไม่พบผู้ใช้งานที่ตรงกับคำค้นหา"}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "12px",
                flexWrap: "wrap",
                padding: "12px 16px",
                borderTop: "1px solid #e2e8f0",
                background: "#f8fafc",
                borderRadius: "0 0 12px 12px",
              }}
            >
              <span style={{ fontSize: "12px", color: "#475569" }}>
                แสดง {filteredUsers.length === 0 ? 0 : (userPage - 1) * usersPerPage + 1}
                –{Math.min(userPage * usersPerPage, filteredUsers.length)}
                {" จาก "}{filteredUsers.length} รายการ
              </span>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <button
                  type="button"
                  disabled={userPage <= 1}
                  onClick={() => setUserPage((page) => Math.max(1, page - 1))}
                  style={{
                    padding: "7px 12px",
                    border: "1px solid #cbd5e1",
                    borderRadius: "6px",
                    background: userPage <= 1 ? "#e2e8f0" : "#fff",
                    color: "#334155",
                    cursor: userPage <= 1 ? "not-allowed" : "pointer",
                  }}
                >
                  ก่อนหน้า
                </button>
                <span style={{ fontSize: "12px", color: "#334155", minWidth: "75px", textAlign: "center" }}>
                  หน้า {userPage} / {userTotalPages || 1}
                </span>
                <button
                  type="button"
                  disabled={userTotalPages === 0 || userPage >= userTotalPages}
                  onClick={() => setUserPage((page) => Math.min(userTotalPages, page + 1))}
                  style={{
                    padding: "7px 12px",
                    border: "1px solid #cbd5e1",
                    borderRadius: "6px",
                    background: userTotalPages === 0 || userPage >= userTotalPages ? "#e2e8f0" : "#fff",
                    color: "#334155",
                    cursor: userTotalPages === 0 || userPage >= userTotalPages ? "not-allowed" : "pointer",
                  }}
                >
                  ถัดไป
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 🟢 ส่วนที่ 2: จัดการเครือข่ายโรงพยาบาล (HOSPITALS) */}
      {activeSubTab === "pending" && (
        <div
          style={{
            background: "#fff",
            padding: "20px",
            borderRadius: "12px",
            border: "1px solid #e2e8f0",
          }}
        >
          <h3 style={{ marginTop: 0 }}>
            <Icon
              name="hourglass"
              size={18}
              style={{
                display: "inline-block",
                verticalAlign: "middle",
                marginRight: "5px",
              }}
            />
            รายชื่อผู้รออนุมัติ
          </h3>
          {!isHubAdmin ? (
            <p>
              <Icon
                name="prohibited"
                size={15}
                style={{
                  display: "inline-block",
                  verticalAlign: "middle",
                  marginRight: "5px",
                }}
              />
              คุณไม่มีสิทธิ์อนุมัติผู้ใช้งาน
            </p>
          ) : pendingUsers.length === 0 ? (
            <p>ไม่มีผู้ใช้งานที่รอการอนุมัติ</p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table
                style={{
                  width: "100%",
                  borderCollapse: "collapse",
                  fontSize: "13px",
                }}
              >
                <thead>
                  <tr style={{ background: "#f8fafc" }}>
                    <th style={{ padding: 8, textAlign: "left" }}>ชื่อ</th>
                    <th style={{ padding: 8, textAlign: "left" }}>
                      Provider ID
                    </th>
                    <th style={{ padding: 8, textAlign: "left" }}>ตำแหน่ง</th>
                    <th style={{ padding: 8, textAlign: "left" }}>HCODE</th>
                    <th style={{ padding: 8 }}>จัดการ</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingUsers.map((u) => (
                    <tr key={u.id} style={{ borderTop: "1px solid #e2e8f0" }}>
                      {/* ชื่อ */}
                      <td style={{ padding: 8 }}>
                        {u.firstName} {u.lastName}
                        <br />
                        <small>{u.providerEmail || "-"}</small>
                      </td>

                      {/* Provider ID */}
                      <td style={{ padding: 8 }}>
                        {u.providerId || u.providerAccountId || "-"}
                      </td>

                      {/* ตำแหน่ง */}
                      <td style={{ padding: 8 }}>
                        {u.providerPosition || "-"}
                      </td>

                      {/* HCODE */}
                      <td style={{ padding: 8 }}>{u.providerHcode || "-"}</td>

                      {/* จัดการ */}
                      <td
                        style={{
                          padding: 8,
                          textAlign: "center",
                          whiteSpace: "nowrap",
                        }}
                      >
                        <button
                          onClick={() =>
                            approvePendingUser(u, "COMMUNITY_ADMIN")
                          }
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: 6,
                            marginRight: 6,
                            padding: "7px 12px",
                            border: "1px solid #16a34a",
                            borderRadius: 7,
                            background: "#f0fdf4",
                            color: "#15803d",
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: "pointer",
                            boxShadow: "0 1px 2px rgba(0,0,0,0.06)",
                          }}
                        >
                          <Icon name="check" size={14} />
                          Approve Community
                        </button>

                        <button
                          onClick={() => approvePendingUser(u, "NODE_ADMIN")}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: 6,
                            marginRight: 6,
                            padding: "7px 12px",
                            border: "1px solid #2563eb",
                            borderRadius: 7,
                            background: "#eff6ff",
                            color: "#1d4ed8",
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: "pointer",
                            boxShadow: "0 1px 2px rgba(0,0,0,0.06)",
                          }}
                        >
                          <Icon name="check" size={14} />
                          Approve Node
                        </button>

                        <button
                          onClick={() => rejectPendingUser(u)}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: 6,
                            padding: "7px 12px",
                            border: "1px solid #dc2626",
                            borderRadius: 7,
                            background: "#fef2f2",
                            color: "#b91c1c",
                            fontSize: 12,
                            fontWeight: 600,
                            cursor: "pointer",
                            boxShadow: "0 1px 2px rgba(0,0,0,0.06)",
                          }}
                        >
                          <Icon name="close" size={14} />
                          Reject
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {activeSubTab === "hospitals" && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1.5fr",
            gap: "25px",
            alignItems: "start",
          }}
        >
          {/* บล็อกฟอร์มเพิ่มโรงพยาบาล */}
          <div
            style={{
              background: "#ffffff",
              padding: "20px",
              borderRadius: "12px",
              border: "1px solid #e2e8f0",
            }}
          >
            <h3
              style={{
                margin: "0 0 15px 0",
                fontSize: "14px",
                color: "#0f172a",
                fontWeight: "bold",
                borderBottom: "1px solid #f1f5f9",
                paddingBottom: "8px",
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
              เพิ่มสถานพยาบาลใหม่
            </h3>
            <form onSubmit={handleHospitalSubmit}>
              <div style={{ marginBottom: "12px" }}>
                <label
                  style={{
                    fontSize: "12px",
                    color: "#475569",
                    display: "block",
                    marginBottom: "4px",
                    fontWeight: "500",
                  }}
                >
                  ชื่อโรงพยาบาล *
                </label>
                <input
                  type="text"
                  value={hospitalForm.name}
                  onChange={(e) =>
                    setHospitalForm({ ...hospitalForm, name: e.target.value })
                  }
                  placeholder="เช่น รพ.แม่สาย"
                  style={{
                    width: "100%",
                    padding: "10px 12px",
                    borderRadius: "6px",
                    border: "1px solid #cbd5e1",
                    boxSizing: "border-box",
                  }}
                  required
                />
              </div>

              <div style={{ marginBottom: "20px" }}>
                <label
                  style={{
                    fontSize: "12px",
                    color: "#475569",
                    display: "block",
                    marginBottom: "4px",
                    fontWeight: "500",
                  }}
                >
                  ประเภทเครือข่าย (Type) *
                </label>
                <select
                  value={hospitalForm.type}
                  onChange={(e) =>
                    setHospitalForm({ ...hospitalForm, type: e.target.value })
                  }
                  style={{
                    width: "100%",
                    padding: "10px 12px",
                    borderRadius: "6px",
                    border: "1px solid #cbd5e1",
                    background: "#fff",
                  }}
                >
                  <option value="COMMUNITY">COMMUNITY (โรงพยาบาลชุมชน)</option>
                  <option value="NODE">NODE (โรงพยาบาลแม่ข่าย)</option>
                  <option value="HUB">HUB (โรงพยาบาลศูนย์/คลังหลัก)</option>
                </select>
              </div>

              <button
                type="submit"
                disabled={loadingHospital}
                style={{
                  width: "100%",
                  padding: "12px",
                  background: "#10b981",
                  color: "#fff",
                  border: "none",
                  borderRadius: "6px",
                  fontWeight: "bold",
                  cursor: "pointer",
                }}
              >
                {loadingHospital ? (
                  "กำลังบันทึกข้อมูล..."
                ) : (
                  <>
                    <Icon
                      name="save"
                      size={15}
                      style={{
                        display: "inline-block",
                        verticalAlign: "middle",
                        marginRight: "5px",
                      }}
                    />
                    บันทึกโรงพยาบาลเข้าสู่ระบบ
                  </>
                )}
              </button>
            </form>
          </div>

          {/* ตารางแสดงโรงพยาบาล */}
          <div
            className="table-container-white"
            style={{ margin: 0, padding: 0, border: "1px solid #e2e8f0" }}
          >
            <div
              style={{
                padding: "15px 20px",
                borderBottom: "1px solid #e2e8f0",
                background: "#f8fafc",
                borderRadius: "12px 12px 0 0",
              }}
            >
              <h3 style={{ margin: 0, fontSize: "14px", color: "#334155" }}>
                <Icon
                  name="hospital"
                  size={16}
                  style={{
                    display: "inline-block",
                    verticalAlign: "middle",
                    marginRight: "5px",
                  }}
                />
                รายชื่อโรงพยาบาลในเครือข่ายจังหวัด
              </h3>
            </div>
            <div style={{ maxHeight: "480px", overflowY: "auto" }}>
              <table className="modern-white-table" style={{ margin: 0 }}>
                <thead>
                  <tr style={{ background: "#f1f5f9" }}>
                    <th>รหัส (ID)</th>
                    <th>ชื่อโรงพยาบาล</th>
                    <th>ประเภทเครือข่ายคลังโลหิต</th>
                  </tr>
                </thead>
                <tbody>
                  {hospitals?.map((h) => {
                    const hId = h.hospitalId || h.id;
                    const hName = h.hospitalName || h.name;
                    const hType = h.hospitalType || h.type;
                    return (
                      <tr key={hId}>
                        <td style={{ padding: "12px" }}>#{hId}</td>
                        <td style={{ padding: "12px" }}>
                          <strong>{hName}</strong>
                        </td>
                        <td style={{ padding: "12px" }}>
                          {getHospTypeBadge(hType)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      <style>{`
        .user-management-responsive {
          width: 100%;
          max-width: 100%;
          min-width: 0;
          box-sizing: border-box;
          overflow-wrap: anywhere;
        }
        .user-management-responsive *,
        .user-management-responsive *::before,
        .user-management-responsive *::after {
          box-sizing: border-box;
        }
        .user-management-responsive input,
        .user-management-responsive select,
        .user-management-responsive textarea,
        .user-management-responsive button {
          max-width: 100%;
        }
        .user-management-responsive input,
        .user-management-responsive select,
        .user-management-responsive textarea {
          min-width: 0;
        }
        .user-management-responsive .table-container-white,
        .user-management-responsive table {
          max-width: 100%;
        }
        .user-management-responsive .table-container-white {
          min-width: 0;
        }
        @media (max-width: 900px) {
          .user-management-responsive [style*="grid-template-columns"] {
            grid-template-columns: minmax(0, 1fr) !important;
          }
          .user-management-responsive [style*="display: flex"] {
            flex-wrap: wrap;
          }
        }
        @media (max-width: 600px) {
          .user-management-responsive {
            padding: 12px !important;
          }
          .user-management-responsive h2 {
            font-size: 18px !important;
            line-height: 1.35;
          }
          .user-management-responsive h3,
          .user-management-responsive h4 {
            line-height: 1.4;
            overflow-wrap: anywhere;
          }
          .user-management-responsive input:not([type="checkbox"]):not([type="radio"]),
          .user-management-responsive select,
          .user-management-responsive textarea {
            width: 100%;
            font-size: 16px;
          }
          .user-management-responsive button {
            min-height: 40px;
            white-space: normal;
            overflow-wrap: anywhere;
          }
          .user-management-responsive .table-container-white {
            overflow-x: auto;
            -webkit-overflow-scrolling: touch;
          }
          .user-management-responsive table {
            min-width: 520px;
          }
          .user-management-responsive [style*="padding: 20px"],
          .user-management-responsive [style*="padding: 24px"] {
            padding: 14px !important;
          }
        }
      `}</style>
    </div>
  );
}

export default UserManagement;
