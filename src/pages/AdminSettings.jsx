import { useEffect, useState } from "react";
import { apiFetch } from "../api/apiClient";
import { BLOOD_SOURCE_TYPES } from "../api/bloodSourcesApi";
import Icon from "../components/Icon";

// หน้า "การตั้งค่าของ admin" — แสดงเฉพาะ HUB_ADMIN
// ส่วนที่ 1: ทะเบียนแหล่งที่มาของโลหิต (เพิ่ม / แก้ชื่อ-ประเภท / เปิด-ปิดใช้งาน)
// ไม่มีการลบ เพราะรหัสแหล่งถูกบันทึกอยู่ในยอดคลัง ถุงเลือด และประวัติแล้ว

const CODE_PATTERN = /^[A-Z0-9_]{2,20}$/;
const emptyForm = { code: "", nameTh: "", sourceType: "OTHER" };

const typeLabel = (value) =>
  BLOOD_SOURCE_TYPES.find((t) => t.value === value)?.label || value || "-";

const inputStyle = {
  width: "100%",
  padding: "9px 10px",
  borderRadius: "8px",
  border: "1px solid #cbd5e1",
  fontSize: "13px",
  boxSizing: "border-box",
};

const buttonStyle = (bg, color = "#fff") => ({
  padding: "8px 16px",
  background: bg,
  color,
  border: "none",
  borderRadius: "8px",
  cursor: "pointer",
  fontWeight: "bold",
  fontSize: "13px",
});

function AdminSettings({ apiBaseUrl, currentUser, showToast }) {
  const isHubAdmin = String(currentUser?.role || "").toUpperCase() === "HUB_ADMIN";

  const [sources, setSources] = useState([]);
  // โหลดอัตโนมัติตอนเปิดหน้า (HUB_ADMIN) จึงเริ่มต้นเป็น "กำลังโหลด"
  const [loading, setLoading] = useState(() => isHubAdmin && Boolean(apiBaseUrl));
  const [notInstalled, setNotInstalled] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editDraft, setEditDraft] = useState({ nameTh: "", sourceType: "OTHER" });

  // กดโหลดใหม่ / หลังบันทึก: แสดงสถานะกำลังโหลดแล้วดึงข้อมูล
  const loadSources = async () => {
    setLoading(true);
    setLoadError("");
    await fetchSources();
  };

  // ดึงข้อมูล (setState หลัง await เท่านั้น) — ใช้ตรงจาก effect ตอนเปิดหน้า
  const fetchSources = async () => {
    try {
      const res = await apiFetch(`${apiBaseUrl}/api/blood-sources?includeInactive=true`);
      const body = await res.json().catch(() => ({}));
      if (res.status === 503 && body?.notInstalled) {
        setNotInstalled(true);
        setSources([]);
        return;
      }
      if (!res.ok) throw new Error(body?.message || `โหลดข้อมูลไม่สำเร็จ (Error ${res.status})`);
      setNotInstalled(false);
      setLoadError("");
      setSources(Array.isArray(body?.data) ? body.data : []);
    } catch (err) {
      setLoadError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isHubAdmin && apiBaseUrl) fetchSources();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHubAdmin, apiBaseUrl]);

  const request = async (url, method, payload) => {
    const res = await apiFetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body?.message || `บันทึกไม่สำเร็จ (Error ${res.status})`);
    return body;
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    const code = form.code.trim().toUpperCase();
    const nameTh = form.nameTh.trim();
    if (!CODE_PATTERN.test(code)) {
      showToast("⚠️ รหัสแหล่งต้องเป็น A-Z, 0-9 หรือ _ ยาว 2-20 ตัวอักษร");
      return;
    }
    if (!nameTh) {
      showToast("⚠️ กรุณาระบุชื่อแหล่งที่มา");
      return;
    }
    setSaving(true);
    try {
      await request(`${apiBaseUrl}/api/blood-sources`, "POST", {
        code,
        nameTh,
        sourceType: form.sourceType,
      });
      showToast(`✅ เพิ่มแหล่งที่มา ${code} เรียบร้อยแล้ว`);
      setForm(emptyForm);
      await loadSources();
    } catch (err) {
      showToast(`❌ ${err.message}`);
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (s) => {
    setEditingId(s.id);
    setEditDraft({ nameTh: s.nameTh || "", sourceType: s.sourceType || "OTHER" });
  };

  const saveEdit = async (id) => {
    if (!editDraft.nameTh.trim()) {
      showToast("⚠️ กรุณาระบุชื่อแหล่งที่มา");
      return;
    }
    try {
      await request(`${apiBaseUrl}/api/blood-sources/${id}`, "PUT", {
        nameTh: editDraft.nameTh.trim(),
        sourceType: editDraft.sourceType,
      });
      showToast("✅ บันทึกการแก้ไขเรียบร้อยแล้ว");
      setEditingId(null);
      await loadSources();
    } catch (err) {
      showToast(`❌ ${err.message}`);
    }
  };

  const toggleActive = async (s) => {
    const next = !s.isActive;
    if (
      !next &&
      !window.confirm(
        `ปิดใช้งานแหล่ง "${s.nameTh || s.code}"?\nโรงพยาบาลจะเลือกแหล่งนี้เพิ่มไม่ได้ แต่ยอดและประวัติเดิมยังอยู่ครบ`,
      )
    )
      return;
    try {
      await request(`${apiBaseUrl}/api/blood-sources/${s.id}`, "PUT", { isActive: next });
      showToast(next ? "✅ เปิดใช้งานแหล่งแล้ว" : "✅ ปิดใช้งานแหล่งแล้ว");
      await loadSources();
    } catch (err) {
      showToast(`❌ ${err.message}`);
    }
  };

  if (!isHubAdmin) {
    return (
      <div className="admin-settings-page" style={{ padding: "24px" }}>
        <h2 style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <Icon name="lock" size={20} /> การตั้งค่าของ admin
        </h2>
        <p style={{ color: "#64748b" }}>หน้านี้สำหรับผู้ดูแลระบบโรงพยาบาลศูนย์ (HUB_ADMIN) เท่านั้น</p>
      </div>
    );
  }

  return (
    <div className="admin-settings-page" style={{ padding: "4px" }}>
      <h2 style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: 0 }}>
        <Icon name="settings" size={22} /> การตั้งค่าของ admin
      </h2>

      <section
        style={{
          background: "#f8fafc",
          border: "1px solid #e2e8f0",
          borderRadius: "12px",
          padding: "18px",
        }}
      >
        <h3 style={{ margin: "0 0 4px 0", fontSize: "16px", color: "#0f172a" }}>
          ทะเบียนแหล่งที่มาของโลหิต (Blood Sources)
        </h3>
        <p style={{ margin: "0 0 14px 0", fontSize: "12px", color: "#64748b" }}>
          แหล่งที่เพิ่มที่นี่จะให้ทุกโรงพยาบาลในเครือข่ายเลือกแสดงในหน้าจัดการคลังเลือดของตนเองได้
          (ปุ่ม "เลือกแหล่งที่แสดง") โดยไม่ต้องอัปเดตโปรแกรม
        </p>

        {notInstalled ? (
          <div
            style={{
              padding: "14px",
              borderRadius: "8px",
              background: "#fef3c7",
              color: "#92400e",
              fontSize: "13px",
            }}
          >
            ยังไม่ได้ติดตั้งตารางแหล่งที่มาของโลหิตในฐานข้อมูล กรุณาให้ผู้ดูแลฐานข้อมูลรันสคริปต์
            <code> RBUAPI/Scripts/002_create_blood_sources.sql </code>
            ระหว่างนี้ระบบยังใช้แหล่ง CENTER และ RED_CROSS ตามเดิม
          </div>
        ) : (
          <>
            <form
              onSubmit={handleCreate}
              style={{
                display: "grid",
                gridTemplateColumns: "minmax(140px, 1fr) minmax(180px, 2fr) minmax(160px, 1.3fr) auto",
                gap: "10px",
                alignItems: "end",
                marginBottom: "16px",
              }}
            >
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: "bold", marginBottom: "4px" }}>
                  รหัสแหล่ง (A-Z, 0-9, _)
                </label>
                <input
                  value={form.code}
                  maxLength={20}
                  placeholder="เช่น MAECHAN_HOSP"
                  onChange={(e) =>
                    setForm({ ...form, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, "") })
                  }
                  style={inputStyle}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: "bold", marginBottom: "4px" }}>
                  ชื่อแหล่ง (ภาษาไทย)
                </label>
                <input
                  value={form.nameTh}
                  maxLength={150}
                  placeholder="เช่น โรงพยาบาลแม่จัน"
                  onChange={(e) => setForm({ ...form, nameTh: e.target.value })}
                  style={inputStyle}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", fontWeight: "bold", marginBottom: "4px" }}>
                  ประเภทแหล่ง
                </label>
                <select
                  value={form.sourceType}
                  onChange={(e) => setForm({ ...form, sourceType: e.target.value })}
                  style={inputStyle}
                >
                  {BLOOD_SOURCE_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" disabled={saving} style={{ ...buttonStyle("#16a34a"), opacity: saving ? 0.7 : 1 }}>
                {saving ? "กำลังบันทึก..." : "+ เพิ่มแหล่ง"}
              </button>
            </form>

            {loadError && (
              <div style={{ color: "#b91c1c", fontSize: "13px", marginBottom: "10px" }}>
                ❌ {loadError}{" "}
                <button type="button" onClick={loadSources} style={buttonStyle("#e2e8f0", "#334155")}>
                  ลองใหม่
                </button>
              </div>
            )}

            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px", background: "#fff" }}>
                <thead>
                  <tr style={{ background: "#f1f5f9", textAlign: "left" }}>
                    <th style={{ padding: "8px" }}>รหัส</th>
                    <th style={{ padding: "8px" }}>ชื่อแหล่ง</th>
                    <th style={{ padding: "8px" }}>ประเภท</th>
                    <th style={{ padding: "8px" }}>สถานะ</th>
                    <th style={{ padding: "8px", textAlign: "right" }}>จัดการ</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={5} style={{ padding: "14px", textAlign: "center", color: "#94a3b8" }}>
                        กำลังโหลด...
                      </td>
                    </tr>
                  ) : sources.length === 0 ? (
                    <tr>
                      <td colSpan={5} style={{ padding: "14px", textAlign: "center", color: "#94a3b8" }}>
                        ยังไม่มีแหล่งที่มาในทะเบียน
                      </td>
                    </tr>
                  ) : (
                    sources.map((s) => {
                      const isEditing = editingId === s.id;
                      return (
                        <tr key={s.id} style={{ borderBottom: "1px solid #f1f5f9", opacity: s.isActive ? 1 : 0.55 }}>
                          <td style={{ padding: "8px", fontWeight: "bold" }}>{s.code}</td>
                          <td style={{ padding: "8px" }}>
                            {isEditing ? (
                              <input
                                value={editDraft.nameTh}
                                maxLength={150}
                                onChange={(e) => setEditDraft({ ...editDraft, nameTh: e.target.value })}
                                style={inputStyle}
                              />
                            ) : (
                              s.nameTh
                            )}
                          </td>
                          <td style={{ padding: "8px" }}>
                            {isEditing ? (
                              <select
                                value={editDraft.sourceType}
                                onChange={(e) => setEditDraft({ ...editDraft, sourceType: e.target.value })}
                                style={inputStyle}
                              >
                                {BLOOD_SOURCE_TYPES.map((t) => (
                                  <option key={t.value} value={t.value}>
                                    {t.label}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              typeLabel(s.sourceType)
                            )}
                          </td>
                          <td style={{ padding: "8px", color: s.isActive ? "#16a34a" : "#94a3b8", fontWeight: "bold" }}>
                            {s.isActive ? "ใช้งาน" : "ปิดใช้งาน"}
                          </td>
                          <td style={{ padding: "8px", textAlign: "right", whiteSpace: "nowrap" }}>
                            {isEditing ? (
                              <>
                                <button type="button" onClick={() => saveEdit(s.id)} style={buttonStyle("#2563eb")}>
                                  บันทึก
                                </button>{" "}
                                <button
                                  type="button"
                                  onClick={() => setEditingId(null)}
                                  style={buttonStyle("#e2e8f0", "#334155")}
                                >
                                  ยกเลิก
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => startEdit(s)}
                                  style={buttonStyle("#e2e8f0", "#334155")}
                                >
                                  แก้ไข
                                </button>{" "}
                                <button
                                  type="button"
                                  onClick={() => toggleActive(s)}
                                  style={buttonStyle(s.isActive ? "#fee2e2" : "#dcfce7", s.isActive ? "#b91c1c" : "#166534")}
                                >
                                  {s.isActive ? "ปิดใช้งาน" : "เปิดใช้งาน"}
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

export default AdminSettings;
