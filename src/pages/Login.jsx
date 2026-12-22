import { apiFetch } from "../api/apiClient";
import { useEffect, useState } from "react";
import "./Login.css";
import bloodDropIcon from "../assets/icons/blood-drop.png";
import warningIcon from "../assets/icons/warning.png";
import Icon from "../components/Icon";
import PinPad from "../components/PinPad";

// ข้อความเมื่อ Provider callback ส่งกลับมาพร้อม ?error=
const PROVIDER_ERROR_MESSAGES = {
  pending_approval: {
    title: "บัญชีกำลังรอการอนุมัติ",
    message: "บัญชีของคุณถูกส่งคำขอเข้าใช้งานแล้ว และกำลังรอผู้ดูแลระบบอนุมัติ",
  },
  account_rejected: {
    title: "บัญชีไม่ได้รับการอนุมัติ",
    message: "บัญชีของคุณไม่ได้รับการอนุมัติ กรุณาติดต่อผู้ดูแลระบบ",
  },
  account_not_approved: {
    title: "บัญชียังไม่ได้รับอนุมัติ",
    message: "บัญชีของคุณยังไม่ได้รับอนุมัติ กรุณารอผู้ดูแลระบบดำเนินการ",
  },
  // ขั้นที่ 1 ด้วย QR ThaiD
  thaid_no_account: {
    title: "ไม่พบบัญชี CRHRBU",
    message:
      "ไม่พบบัญชี CRHRBU ที่ตรงกับเลขประจำตัวประชาชนของคุณ กรุณาลงทะเบียนด้วย Provider Authentication หรือติดต่อผู้ดูแลระบบ",
  },
  thaid_cancelled: {
    title: "ยกเลิกการยืนยันตัวตน",
    message: "ไม่ได้ยืนยันตัวตนในแอป ThaiD กรุณาลองใหม่",
  },
  thaid_failed: {
    title: "ยืนยันตัวตนด้วย ThaiD ไม่สำเร็จ",
    message: "ไม่สามารถยืนยันตัวตนด้วย ThaiD ได้ กรุณาลองใหม่ หรือใช้ Provider Authentication",
  },
  thaid_disabled: {
    title: "ยังไม่เปิดใช้งาน ThaiD",
    message: "ระบบยังไม่เปิดใช้งานการยืนยันตัวตนด้วย ThaiD กรุณาใช้ Provider Authentication",
  },
  invalid_state: {
    title: "คำขอยืนยันตัวตนหมดอายุ",
    message: "คำขอยืนยันตัวตนหมดอายุหรือไม่ถูกต้อง กรุณาเริ่มยืนยันตัวตนใหม่",
  },
};

const DEFAULT_PROVIDER_ERROR = {
  title: "ยืนยันตัวตนไม่สำเร็จ",
  message: "ไม่สามารถยืนยันตัวตนผ่าน Provider Authentication ได้ กรุณาลองใหม่",
};

// ค่าเริ่มต้นของ modal: ถ้า URL มี ?error= ให้เปิด modal ตั้งแต่ render แรก
// (ไม่เรียก setState ใน useEffect)
function getInitialModalConfig() {
  const closed = { isOpen: false, title: "", message: "", type: "error" };
  if (typeof window === "undefined") return closed;

  const params = new URLSearchParams(window.location.search);
  const isDevBypass =
    import.meta.env.DEV && params.get("dev_bypass") === "true";
  const error = params.get("error");
  if (isDevBypass || !error) return closed;

  const errorInfo = PROVIDER_ERROR_MESSAGES[error] || DEFAULT_PROVIDER_ERROR;
  return {
    isOpen: true,
    title: errorInfo.title,
    message: errorInfo.message,
    type: "error",
  };
}

function Login({ onLoginSuccess, apiBaseUrl }) {
  const [loginForm, setLoginForm] = useState({ username: "", password: "" });
  const [isLoading, setIsLoading] = useState(false);
  const [providerVerified, setProviderVerified] = useState(false);
  const [verificationId, setVerificationId] = useState("");
  const [providerProfile, setProviderProfile] = useState(null);
  const [isNewUser, setIsNewUser] = useState(false);
  // ขั้นที่ 2: เลือก Username + Password หรือ PIN (PIN แสดงเฉพาะคนที่ตั้งไว้แล้ว)
  const [displayName, setDisplayName] = useState("");
  const [hasPin, setHasPin] = useState(false);
  const [step2Mode, setStep2Mode] = useState("password");
  const [pin, setPin] = useState("");
  // วิธียืนยันตัวตนขั้นที่ 1 (Provider / ThaiD) และปุ่ม ThaiD แสดงเมื่อ API เปิดใช้งาน
  const [verifyMethod, setVerifyMethod] = useState("Provider");
  // [ThaiD ปิดไว้ก่อน 22/12/2569] ใช้ QR MyMOPH ผ่าน Provider Authentication แทน (ไม่ต้องใช้ OTP)
  // เปิดคืน: เอา comment ออกทั้ง 3 จุดที่ติดป้าย [ThaiD ปิดไว้ก่อน] ในไฟล์นี้ + ตั้ง ThaiD:Enabled=true ที่ API
  // const [thaidEnabled, setThaidEnabled] = useState(false);
  const [registrationForm, setRegistrationForm] = useState({
    username: "",
    password: "",
    confirmPassword: "",
  });
  const [registrationSubmitted, setRegistrationSubmitted] = useState(false);
  const [modalConfig, setModalConfig] = useState(getInitialModalConfig);

  const closeModal = () =>
    setModalConfig((prev) => ({ ...prev, isOpen: false }));
  const showErrorModal = (message, title = "ล็อกอินไม่สำเร็จ") =>
    setModalConfig({ isOpen: true, title, message, type: "error" });

  const getName = (profile) =>
    profile?.name_th ||
    [profile?.firstname_th, profile?.lastname_th].filter(Boolean).join(" ") ||
    profile?.name_eng ||
    "บุคลากร";

  const shownName = displayName || getName(providerProfile);

  // เก็บผลขั้นที่ 1 จาก /api/provider-auth/status (ไม่มี profile ทั้งก้อนแล้ว)
  const applyVerificationStatus = (data, id) => {
    setProviderProfile(data.profile || null);
    setDisplayName(data.displayName || "");
    setVerifyMethod(data.method || "Provider");
    setVerificationId(id);
    setProviderVerified(true);
    setIsNewUser(data.isNewUser === true);
    setHasPin(data.hasPin === true);
    setStep2Mode(data.hasPin === true ? "pin" : "password");
    setPin("");
  };

  // กลับมาจาก Provider แล้ว "ยังไม่ Login" เพียงเปิดด่านชั้นที่ 2 ให้กรอก Username/Password
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);

    // ============================================================
    // LOCAL DEVELOPMENT ONLY
    //
    // ต้องผ่าน 2 เงื่อนไขพร้อมกัน:
    // 1. React ต้องรันใน Vite Development Mode
    // 2. URL ต้องมี ?dev_bypass=true
    //
    // Production จะไม่สามารถเปิด bypass ได้
    // ============================================================
    const isDevBypass =
      import.meta.env.DEV && params.get("dev_bypass") === "true";

    if (isDevBypass) {
      const devVerificationId = "LOCAL-DEV";

      const checkLocalDevVerification = async () => {
        setIsLoading(true);

        try {
          const response = await apiFetch(
            `${apiBaseUrl}/api/provider-auth/status/${devVerificationId}`,
            { skipAuth: true },
          );

          const data = await response.json().catch(() => ({}));

          if (!response.ok || data.verified !== true) {
            throw new Error(
              data.message ||
                "ไม่สามารถเปิดใช้งาน Local Development Authentication ได้",
            );
          }

          applyVerificationStatus(data, devVerificationId);

          // ซ่อน dev_bypass จาก Address Bar
          // แต่เก็บ verificationId ไว้ใน React state สำหรับ Login
          window.history.replaceState(
            {},
            document.title,
            window.location.pathname,
          );
        } catch (err) {
          console.error("Local DEV verification error:", err);

          showErrorModal(
            err.message ||
              "เกิดข้อผิดพลาดในการเปิด Local Development Authentication",
            "Development Error",
          );
        } finally {
          setIsLoading(false);
        }
      };

      checkLocalDevVerification();
      return;
    }

    // ============================================================
    // NORMAL PROVIDER AUTHENTICATION FLOW
    // ============================================================
    const id = params.get("provider_verification");
    const error = params.get("error");

    if (error) {
      // modal แจ้ง error เปิดไว้แล้วจากค่าเริ่มต้น (getInitialModalConfig) เหลือแค่ซ่อน error จาก address bar
      window.history.replaceState({}, document.title, window.location.pathname);
      return;
    }

    if (!id) return;

    const checkProviderVerification = async () => {
      setIsLoading(true);

      try {
        const response = await apiFetch(
          `${apiBaseUrl}/api/provider-auth/status/${encodeURIComponent(id)}`,
          { skipAuth: true },
        );

        const data = await response.json().catch(() => ({}));

        if (!response.ok || data.verified !== true) {
          throw new Error(
            data.message ||
              "ไม่สามารถตรวจสอบผลการยืนยันตัวตนผ่าน Provider Authentication ได้",
          );
        }

        applyVerificationStatus(data, id);

        // ซ่อน token จาก address bar แต่เก็บไว้ใน React state สำหรับ Login ชั้นที่ 2
        window.history.replaceState(
          {},
          document.title,
          window.location.pathname,
        );
      } catch (err) {
        console.error("Provider verification error:", err);

        window.history.replaceState(
          {},
          document.title,
          window.location.pathname,
        );

        showErrorModal(
          err.message || "เกิดข้อผิดพลาดในการตรวจสอบ Provider Authentication",
          "ยืนยันตัวตนไม่สำเร็จ",
        );
      } finally {
        setIsLoading(false);
      }
    };

    checkProviderVerification();
  }, [apiBaseUrl]);

  const handleProviderLogin = () => {
    window.location.href = `${apiBaseUrl}/api/provider-auth/login`;
  };

  // [ThaiD ปิดไว้ก่อน 22/12/2569]
  // ตรวจว่า API เปิดใช้งาน ThaiD หรือไม่ (ไม่พร้อม/เรียกไม่ได้ = ไม่แสดงปุ่ม)
  // useEffect(() => {
  //   let isActive = true;
  //   apiFetch(`${apiBaseUrl}/api/thaid/config`, { skipAuth: true })
  //     .then((response) => (response.ok ? response.json() : null))
  //     .then((data) => {
  //       if (isActive) setThaidEnabled(data?.enabled === true);
  //     })
  //     .catch(() => {
  //       if (isActive) setThaidEnabled(false);
  //     });
  //   return () => {
  //     isActive = false;
  //   };
  // }, [apiBaseUrl]);
  //
  // const handleThaidLogin = () => {
  //   window.location.href = `${apiBaseUrl}/api/thaid/login`;
  // };

  const handleRegisterSubmit = async (e) => {
    e.preventDefault();

    const username = registrationForm.username.trim();
    const password = registrationForm.password;
    const confirmPassword = registrationForm.confirmPassword;

    if (!providerVerified || !verificationId || !isNewUser) {
      showErrorModal(
        "ไม่พบข้อมูลการลงทะเบียนผู้ใช้งานใหม่ กรุณายืนยันตัวตนผ่าน Provider Authentication อีกครั้ง",
        "ไม่สามารถลงทะเบียนได้",
      );
      return;
    }

    if (!username || !password || !confirmPassword) {
      showErrorModal(
        "กรุณากรอก Username และ Password ให้ครบถ้วน",
        "ข้อมูลไม่ครบถ้วน",
      );
      return;
    }

    if (password !== confirmPassword) {
      showErrorModal(
        "รหัสผ่านและการยืนยันรหัสผ่านไม่ตรงกัน",
        "รหัสผ่านไม่ตรงกัน",
      );
      return;
    }

    setIsLoading(true);

    try {
      const response = await apiFetch(`${apiBaseUrl}/api/provider-auth/register`, {
        method: "POST",
        skipAuth: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username,
          password,
          verificationId,
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.message || "ไม่สามารถส่งคำขอสมัครใช้งานได้");
      }

      setRegistrationForm({ username: "", password: "", confirmPassword: "" });
      setRegistrationSubmitted(true);
      setIsNewUser(false);
      setVerificationId("");
      setProviderVerified(false);
    } catch (err) {
      console.error("Registration Error:", err);
      showErrorModal(
        err.message || "เกิดข้อผิดพลาดในการส่งคำขอสมัครใช้งาน",
        "สมัครใช้งานไม่สำเร็จ",
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleBackToProviderLogin = () => {
    setRegistrationSubmitted(false);
    setProviderVerified(false);
    setIsNewUser(false);
    setVerificationId("");
    setProviderProfile(null);
    setDisplayName("");
    setHasPin(false);
    setStep2Mode("password");
    setPin("");
    setLoginForm({ username: "", password: "" });
    setRegistrationForm({ username: "", password: "", confirmPassword: "" });
  };

  // ล็อก (ผิดครบ 5 ครั้ง) หรือผลขั้นที่ 1 หมดอายุ/ใช้ไม่ได้ → ต้องเริ่มขั้นที่ 1 ใหม่
  const handleStep2Error = (data, fallbackMessage) => {
    const message = data?.message || fallbackMessage;
    if (data?.code === "locked" || data?.code === "verification_required") {
      handleBackToProviderLogin();
      showErrorModal(
        message,
        data.code === "locked" ? "บัญชีถูกล็อกชั่วคราว" : "กรุณายืนยันตัวตนใหม่",
      );
      return;
    }
    setPin("");
    showErrorModal(message);
  };

  const handlePinSubmit = async (pinValue) => {
    const value = (pinValue ?? pin).trim();

    if (!providerVerified || !verificationId) {
      showErrorModal(
        "กรุณายืนยันตัวตนผ่าน Provider Authentication ก่อนเข้าสู่ระบบ",
        "ยังไม่ได้ยืนยันตัวตน",
      );
      return;
    }

    if (!/^\d{6}$/.test(value)) {
      showErrorModal("กรุณากรอก PIN ตัวเลข 6 หลัก", "ข้อมูลไม่ครบถ้วน");
      return;
    }

    if (isLoading) return;
    setIsLoading(true);

    try {
      const response = await apiFetch(`${apiBaseUrl}/api/auth/login-pin`, {
        method: "POST",
        skipAuth: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ verificationId, pin: value }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        handleStep2Error(data, "ไม่สามารถเข้าสู่ระบบด้วย PIN ได้");
        return;
      }

      setPin("");
      onLoginSuccess(data);
    } catch (err) {
      console.error("PIN Login Error:", err);
      setPin("");
      showErrorModal(err.message || "เกิดข้อผิดพลาดในการเชื่อมต่อกับเซิร์ฟเวอร์");
    } finally {
      setIsLoading(false);
    }
  };

  const handleLoginSubmit = async (e) => {
    e.preventDefault();

    const username = loginForm.username.trim();
    const password = loginForm.password;

    if (!providerVerified || !verificationId) {
      showErrorModal(
        "กรุณายืนยันตัวตนผ่าน Provider Authentication ก่อนเข้าสู่ระบบ",
        "ยังไม่ได้ยืนยันตัวตน",
      );
      return;
    }

    if (!username || !password) {
      showErrorModal(
        "กรุณากรอกชื่อผู้ใช้และรหัสผ่านให้ครบถ้วน",
        "ข้อมูลไม่ครบถ้วน",
      );
      return;
    }

    setIsLoading(true);

    try {
      const response = await apiFetch(`${apiBaseUrl}/api/auth/login`, {
        method: "POST",
        skipAuth: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password, verificationId }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setLoginForm((prev) => ({ ...prev, password: "" }));
        handleStep2Error(data, "ไม่สามารถเข้าสู่ระบบได้");
        return;
      }

      // ไม่เก็บ Password ไว้ใน React state หลัง Login สำเร็จ
      setLoginForm({ username: "", password: "" });

      // จุดนี้เท่านั้นที่ถือว่า Login สำเร็จและให้ App เปิด Dashboard
      onLoginSuccess(data);
    } catch (err) {
      console.error("Login Error:", err);
      showErrorModal(
        err.message || "เกิดข้อผิดพลาดในการเชื่อมต่อกับเซิร์ฟเวอร์",
      );
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="login-bg-wrapper">
      <div className="login-bg-overlay"></div>
      <div className="login-glass-card">
        <div className="login-brand-header">
          <div className="brand-logo-icon">
            <img src={bloodDropIcon} alt="Blood" />
          </div>
          <h2>CRHRBU</h2>
          <h3>Chiang Rai Provincial Blood Logistics Network</h3>
          <p>ระบบบริหารจัดการโลจิสติกส์คลังโลหิตกลางจังหวัดเชียงราย</p>
        </div>

        {!providerVerified && !registrationSubmitted ? (
          <div className="minimal-login-form">
            <div className="form-group-field">
              <label>ขั้นตอนที่ 1 : ยืนยันตัวตนบุคลากร</label>
              <div
                style={{
                  padding: "12px",
                  borderRadius: "8px",
                  fontSize: "13px",
                  textAlign: "center",
                  color: "#1f2937",
                }}
              >
                กรุณายืนยันตัวตนผ่าน Provider Authentication ก่อนเข้าสู่ระบบ
                CRHRBU
              </div>
            </div>
            <button
              type="button"
              className="btn-minimal-submit"
              onClick={handleProviderLogin}
              disabled={isLoading}
            >
              {isLoading ? (
                <span className="spinner-loader"></span>
              ) : (
                "ยืนยันตัวตนผ่าน Provider Authentication"
              )}
            </button>
            {/* [ThaiD ปิดไว้ก่อน 22/12/2569]
            {thaidEnabled && (
              <>
                <div className="crhrbu-step1-divider">หรือ</div>
                <button
                  type="button"
                  className="crhrbu-thaid-btn"
                  onClick={handleThaidLogin}
                  disabled={isLoading}
                >
                  <Icon name="shield" size={16} /> สแกน QR ด้วยแอป ThaiD
                </button>
                <div className="crhrbu-thaid-note">
                  ใช้ได้เฉพาะผู้ที่มีบัญชี CRHRBU แล้ว (เทียบเลขประจำตัวประชาชน)
                </div>
              </>
            )}
            */}
            <div
              style={{
                marginTop: "12px",
                fontSize: "12px",
                lineHeight: 1.6,
                textAlign: "center",
                color: "#475569",
              }}
            >
              หากไม่ได้รับรหัส OTP ภายใน 2 นาที กรุณารอสักครู่แล้วลองใหม่
              ไม่ควรกดขอรหัสซ้ำหลายครั้งติดกัน
              หากยังไม่ได้รับ ให้ติดต่อผู้ดูแลระบบ (Admin)
            </div>
          </div>
        ) : (
          <>
            <div
              style={{
                textAlign: "center",
                marginBottom: "14px",
                padding: "12px",
                borderRadius: "8px",
                fontSize: "13px",
                color: "#166534",
              }}
            >
              {registrationSubmitted ? (
                <>
                  <div
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 7,
                    }}
                  >
                    <Icon name="check" size={15} />
                    <span>ส่งคำขอสมัครใช้งานแล้ว</span>
                  </div>
                  <br />
                  <strong>{shownName}</strong>
                </>
              ) : verificationId === "LOCAL-DEV" ? (
                <>
                  <div
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 7,
                    }}
                  >
                    <Icon name="check" size={15} />
                    <span>Local Development Mode</span>
                  </div>
                  <br />
                  <strong>{shownName}</strong>
                  <br />
                  <span style={{ color: "#4b5563" }}>
                    เข้าสู่ระบบด้วยบัญชี CRHRBU สำหรับการพัฒนา
                  </span>
                </>
              ) : (
                <>
                  <div
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: 7,
                    }}
                  >
                    <Icon name="check" size={15} />
                    <span>
                      {verifyMethod === "ThaiD"
                        ? "ยืนยันตัวตนด้วยแอป ThaiD สำเร็จ"
                        : "ยืนยันตัวตนผ่าน Provider Authentication สำเร็จ"}
                    </span>
                  </div>
                  <br />
                  <strong>{shownName}</strong>
                  <br />
                  <span style={{ color: "#4b5563" }}>
                    {isNewUser
                      ? "ขั้นตอนที่ 2 : ตั้งค่าบัญชีเพื่อยื่นคำขอเข้าใช้งาน"
                      : "ขั้นตอนที่ 2 : เข้าสู่ระบบด้วยบัญชี CRHRBU"}
                  </span>
                </>
              )}
            </div>

            {registrationSubmitted ? (
              <div
                className="minimal-login-form"
                style={{ textAlign: "center" }}
              >
                <div
                  style={{
                    padding: "18px",
                    borderRadius: "10px",
                    background: "#f0fdf4",
                    border: "1px solid #bbf7d0",
                    color: "#166534",
                    lineHeight: 1.7,
                  }}
                >
                  <strong>ส่งคำขอสมัครใช้งานเรียบร้อยแล้ว</strong>
                  <br />
                  กรุณารอผู้ดูแลระบบตรวจสอบและอนุมัติบัญชีของคุณ
                </div>
                <button
                  type="button"
                  className="btn-minimal-submit"
                  onClick={handleBackToProviderLogin}
                  disabled={isLoading}
                  style={{ marginTop: "14px" }}
                >
                  กลับไปยืนยันตัวตนใหม่
                </button>
              </div>
            ) : isNewUser ? (
              <form onSubmit={handleRegisterSubmit} className="minimal-login-form">
                <div
                  style={{
                    marginBottom: "14px",
                    padding: "12px",
                    borderRadius: "8px",
                    background: "#eff6ff",
                    border: "1px solid #bfdbfe",
                    color: "#1e40af",
                    fontSize: "13px",
                    lineHeight: 1.6,
                  }}
                >
                  ไม่พบบัญชี CRHRBU ของคุณ<br />
                  กรุณาตั้ง Username และ Password เพื่อยื่นคำขอเข้าใช้งาน
                </div>

                <div className="form-group-field">
                  <label>ชื่อบัญชีผู้ใช้งาน (Username)</label>
                  <input
                    type="text"
                    placeholder="กำหนดชื่อผู้ใช้งาน"
                    value={registrationForm.username}
                    onChange={(e) =>
                      setRegistrationForm({
                        ...registrationForm,
                        username: e.target.value,
                      })
                    }
                    className="minimal-input"
                    autoComplete="username"
                    disabled={isLoading}
                  />
                </div>

                <div className="form-group-field">
                  <label>รหัสผ่าน</label>
                  <input
                    type="password"
                    placeholder="กำหนดรหัสผ่าน"
                    value={registrationForm.password}
                    onChange={(e) =>
                      setRegistrationForm({
                        ...registrationForm,
                        password: e.target.value,
                      })
                    }
                    className="minimal-input"
                    autoComplete="new-password"
                    disabled={isLoading}
                  />
                </div>

                <div className="form-group-field">
                  <label>ยืนยันรหัสผ่าน</label>
                  <input
                    type="password"
                    placeholder="กรอกรหัสผ่านอีกครั้ง"
                    value={registrationForm.confirmPassword}
                    onChange={(e) =>
                      setRegistrationForm({
                        ...registrationForm,
                        confirmPassword: e.target.value,
                      })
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
                    "ส่งคำขอสมัครใช้งาน"
                  )}
                </button>
              </form>
            ) : (
              <>
              {hasPin && verificationId !== "LOCAL-DEV" && (
                <div className="crhrbu-step2-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={step2Mode === "pin"}
                    className={`crhrbu-step2-tab${step2Mode === "pin" ? " is-active" : ""}`}
                    onClick={() => setStep2Mode("pin")}
                    disabled={isLoading}
                  >
                    PIN 6 หลัก
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={step2Mode === "password"}
                    className={`crhrbu-step2-tab${step2Mode === "password" ? " is-active" : ""}`}
                    onClick={() => setStep2Mode("password")}
                    disabled={isLoading}
                  >
                    Username + Password
                  </button>
                </div>
              )}

              {hasPin && step2Mode === "pin" && verificationId !== "LOCAL-DEV" ? (
                <form
                  className="minimal-login-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    handlePinSubmit();
                  }}
                >
                  <PinPad
                    value={pin}
                    onChange={setPin}
                    onComplete={handlePinSubmit}
                    disabled={isLoading}
                  />
                  <button
                    type="submit"
                    className="btn-minimal-submit"
                    disabled={isLoading || pin.length !== 6}
                  >
                    {isLoading ? (
                      <span className="spinner-loader"></span>
                    ) : (
                      "เข้าสู่ระบบด้วย PIN"
                    )}
                  </button>
                  <div className="crhrbu-step2-note">
                    ใส่รหัสผ่าน/PIN ผิดรวม 5 ครั้ง ระบบจะล็อกประมาณ 15 นาที
                  </div>
                </form>
              ) : (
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
                    autoComplete="username"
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
                    autoComplete="current-password"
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
                    "เข้าสู่ระบบ CRHRBU"
                  )}
                </button>
                {verificationId !== "LOCAL-DEV" && (
                  <div className="crhrbu-step2-note">
                    ต้องเป็นบัญชีของ {shownName} ที่ยืนยันตัวตนในขั้นตอนที่ 1 เท่านั้น
                  </div>
                )}
              </form>
              )}
              <div className="crhrbu-step2-note">
                <button
                  type="button"
                  className="crhrbu-step2-link"
                  onClick={handleBackToProviderLogin}
                  disabled={isLoading}
                >
                  ไม่ใช่คุณ? ยืนยันตัวตนใหม่
                </button>
              </div>
              </>
            )}
          </>
        )}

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

      {modalConfig.isOpen && (
        <div className="modal-backdrop-blur">
          <div className="minimal-modal-card">
            <div className="modal-icon-badge">
              <img src={warningIcon} alt="Warning" />
            </div>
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
