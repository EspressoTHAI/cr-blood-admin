import { useState } from "react";
import Icon from "./Icon";
import { apiFetch } from "../api/apiClient";
import "./PinPad.css";

async function readMessage(response, fallback) {
  try {
    const data = await response.json();
    return data.message || data.Message || fallback;
  } catch {
    return fallback;
  }
}

/**
 * เมนูตั้ง / เปลี่ยน / ยกเลิก PIN 6 หลัก สำหรับขั้นที่ 2 ของการเข้าสู่ระบบ
 * (ขั้นที่ 1 ยืนยันตัวตนยังบังคับทุกครั้ง)
 */
function PinSettings({ showToast }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState({ available: true, hasPin: false });
  const [form, setForm] = useState({ currentPassword: "", pin: "", confirmPin: "" });
  const [error, setError] = useState("");

  const resetForm = () => {
    setForm({ currentPassword: "", pin: "", confirmPin: "" });
    setError("");
  };

  const openDialog = async () => {
    resetForm();
    setOpen(true);
    setLoading(true);
    try {
      const response = await apiFetch("/api/auth/pin/status");
      if (response.ok) {
        const data = await response.json();
        setStatus({ available: data.available !== false, hasPin: data.hasPin === true });
      }
    } catch (err) {
      console.error("PIN status error:", err);
    } finally {
      setLoading(false);
    }
  };

  const closeDialog = () => {
    setOpen(false);
    resetForm();
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setError("");

    if (!form.currentPassword) {
      setError("กรุณากรอกรหัสผ่านปัจจุบัน");
      return;
    }
    if (!/^\d{6}$/.test(form.pin)) {
      setError("PIN ต้องเป็นตัวเลข 6 หลัก");
      return;
    }
    if (form.pin !== form.confirmPin) {
      setError("PIN และการยืนยัน PIN ไม่ตรงกัน");
      return;
    }

    setLoading(true);
    try {
      const response = await apiFetch("/api/auth/pin", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: form.currentPassword, pin: form.pin }),
      });
      const message = await readMessage(response, response.ok ? "บันทึก PIN แล้ว" : "บันทึก PIN ไม่สำเร็จ");
      if (!response.ok) {
        setError(message);
        return;
      }
      showToast?.(message);
      setStatus((prev) => ({ ...prev, hasPin: true }));
      closeDialog();
    } catch (err) {
      setError(err.message || "บันทึก PIN ไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  };

  const handleRemove = async () => {
    if (!window.confirm("ยืนยันยกเลิก PIN? ครั้งหน้าต้องเข้าสู่ระบบขั้นที่ 2 ด้วย Username + Password")) {
      return;
    }
    setLoading(true);
    try {
      const response = await apiFetch("/api/auth/pin", { method: "DELETE" });
      const message = await readMessage(response, response.ok ? "ยกเลิก PIN แล้ว" : "ยกเลิก PIN ไม่สำเร็จ");
      if (!response.ok) {
        setError(message);
        return;
      }
      showToast?.(message);
      setStatus((prev) => ({ ...prev, hasPin: false }));
      closeDialog();
    } catch (err) {
      setError(err.message || "ยกเลิก PIN ไม่สำเร็จ");
    } finally {
      setLoading(false);
    }
  };

  const digitsOnly = (value) => value.replace(/\D/g, "").slice(0, 6);

  return (
    <>
      <button
        type="button"
        className="logout-btn crhrbu-pin-settings-trigger"
        onClick={openDialog}
        style={{ background: "#334155" }}
        title="ตั้ง PIN 6 หลัก สำหรับเข้าสู่ระบบขั้นที่ 2"
      >
        <Icon name="key" size={16} /> PIN
      </button>

      {open && (
        <div className="crhrbu-pin-settings-backdrop" role="dialog" aria-modal="true">
          <form className="crhrbu-pin-settings-card" onSubmit={handleSave}>
            <h3>{status.hasPin ? "เปลี่ยน PIN เข้าสู่ระบบ" : "ตั้ง PIN เข้าสู่ระบบ"}</h3>
            <p>
              ใช้ PIN 6 หลักแทน Username + Password ในขั้นตอนที่ 2 ได้ทุกเครื่อง
              ขั้นตอนที่ 1 (ยืนยันตัวตนบุคลากร) ยังต้องทำทุกครั้ง
              ห้ามใช้ PIN ที่เดาง่าย เช่น 123456, 000000, เลขเรียงหรือเลขซ้ำ
            </p>

            {!status.available ? (
              <p style={{ color: "#b45309" }}>
                ระบบยังไม่พร้อมใช้งาน PIN (ผู้ดูแลระบบยังไม่ได้ติดตั้งตารางฐานข้อมูล)
              </p>
            ) : (
              <>
                <label className="crhrbu-pin-settings-field">
                  รหัสผ่านปัจจุบัน
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={form.currentPassword}
                    onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}
                    disabled={loading}
                  />
                </label>
                <label className="crhrbu-pin-settings-field">
                  PIN ใหม่ (ตัวเลข 6 หลัก)
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="new-password"
                    maxLength={6}
                    value={form.pin}
                    onChange={(e) => setForm({ ...form, pin: digitsOnly(e.target.value) })}
                    disabled={loading}
                  />
                </label>
                <label className="crhrbu-pin-settings-field">
                  ยืนยัน PIN ใหม่
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="new-password"
                    maxLength={6}
                    value={form.confirmPin}
                    onChange={(e) => setForm({ ...form, confirmPin: digitsOnly(e.target.value) })}
                    disabled={loading}
                  />
                </label>
              </>
            )}

            {error && (
              <div style={{ color: "#b91c1c", fontSize: "13px", marginTop: "4px" }} role="alert">
                {error}
              </div>
            )}

            <div className="crhrbu-pin-settings-actions">
              {status.available && (
                <button type="submit" className="crhrbu-pin-settings-primary" disabled={loading}>
                  {loading ? "กำลังดำเนินการ..." : "บันทึก PIN"}
                </button>
              )}
              <button
                type="button"
                className="crhrbu-pin-settings-secondary"
                onClick={closeDialog}
                disabled={loading}
              >
                ปิด
              </button>
            </div>

            {status.available && status.hasPin && (
              <div className="crhrbu-pin-settings-actions">
                <button
                  type="button"
                  className="crhrbu-pin-settings-danger"
                  onClick={handleRemove}
                  disabled={loading}
                >
                  ยกเลิก PIN (กลับไปใช้ Username + Password)
                </button>
              </div>
            )}
          </form>
        </div>
      )}
    </>
  );
}

export default PinSettings;
