import { useState } from "react";
import "./Login.css";

function Login({ onLoginSuccess, apiBaseUrl }) {
  const [loginForm, setLoginForm] = useState({ username: "", password: "" });
  const [isLoading, setIsLoading] = useState(false);
  const [modalConfig, setModalConfig] = useState({
    isOpen: false,
    title: "",
    message: "",
    type: "error", // 'error' | 'warning'
  });

  const closeModal = () => {
    setModalConfig((prev) => ({ ...prev, isOpen: false }));
  };

  const showErrorModal = (message, title = "ล็อกอินไม่สำเร็จ") => {
    setModalConfig({
      isOpen: true,
      title,
      message,
      type: "error",
    });
  };

  const handleLoginSubmit = (e) => {
    e.preventDefault();

    const cleanUsername = loginForm.username.trim();
    const cleanPassword = loginForm.password.trim();

    if (!cleanUsername || !cleanPassword) {
      showErrorModal(
        "กรุณากรอกชื่อผู้ใช้และรหัสผ่านให้ครบถ้วนก่อนเข้าสู่ระบบ",
        "ข้อมูลไม่ครบถ้วน",
      );
      return;
    }

    setIsLoading(true);

    const loginPayload = {
      username: cleanUsername,
      Username: cleanUsername,
      password: cleanPassword,
      Password: cleanPassword,
    };

    fetch(`${apiBaseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(loginPayload),
    })
      .then(async (res) => {
        if (!res.ok) {
          const errText = await res.text();
          throw new Error(
            errText || "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง โปรดตรวจสอบอีกครั้ง",
          );
        }
        return res.json();
      })
      .then((data) => {
        setIsLoading(false);
        onLoginSuccess(data);
      })
      .catch((err) => {
        setIsLoading(false);
        console.error("Login Error:", err);
        showErrorModal(
          err.message || "เกิดข้อผิดพลาดในการเชื่อมต่อกับเซิร์ฟเวอร์",
        );
      });
  };

  return (
    <div className="login-bg-wrapper">
      {/* Background Overlay */}
      <div className="login-bg-overlay"></div>

      {/* Main Glass Card */}
      <div className="login-glass-card">
        <div className="login-brand-header">
          <div className="brand-logo-icon">🩸</div>
          <h2>CRHRBU</h2>
          <h3>Chiang Rai Provincial Blood Logistics Network</h3>
          <p>ระบบบริหารจัดการโลจิสติกส์คลังโลหิตจังหวัดเชียงราย</p>
        </div>

        <form onSubmit={handleLoginSubmit} className="minimal-login-form">
          <div className="form-group-field">
            <label>ชื่อบัญชีผู้ใช้งาน</label>
            <input
              type="text"
              placeholder="ระบุชื่อผู้ใช้งาน (Username)"
              value={loginForm.username}
              onChange={(e) =>
                setLoginForm({ ...loginForm, username: e.target.value })
              }
              className="minimal-input"
              autoComplete="off"
              disabled={isLoading}
            />
          </div>

          <div className="form-group-field">
            <label>รหัสผ่านเข้าสู่ระบบ</label>
            <input
              type="password"
              placeholder="ป้อนรหัสผ่าน (Password)"
              value={loginForm.password}
              onChange={(e) =>
                setLoginForm({ ...loginForm, password: e.target.value })
              }
              className="minimal-input"
              autoComplete="new-password"
              disabled={isLoading}
            />
          </div>

          <button
            type="submit"
            className="btn-minimal-submit"
            disabled={isLoading}
          >
            {isLoading ? (
              <span className="spinner-loader"></span>
            ) : (
              "เข้าสู่ระบบ"
            )}
          </button>
        </form>

        <div className="login-card-footer">
          <span>* ระบบรักษาความปลอดภัยข้อมูลคลังโลหิตกลาง</span>
          <div className="copyright-text">
            © 2026 Chiang Rai Provincial Blood Logistics Network
            <br />
            Developed by Agekachan Parameeyong
            <br />
            All Rights Reserved.
          </div>
        </div>
      </div>

      {/* 🌟 Custom Error Modal Popup */}
      {modalConfig.isOpen && (
        <div className="modal-backdrop-blur">
          <div className="minimal-modal-card">
            <div className="modal-icon-badge">⚠️</div>
            <h3>{modalConfig.title}</h3>
            <p>{modalConfig.message}</p>
            <button className="btn-modal-close" onClick={closeModal}>
              ตกลง
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default Login;
