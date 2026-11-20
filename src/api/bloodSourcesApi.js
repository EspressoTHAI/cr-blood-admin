import { apiFetch } from "./apiClient";

// ค่าเริ่มต้นเมื่อยังไม่ได้ติดตั้งตาราง blood_sources หรือโหลดข้อมูลไม่สำเร็จ
// (ตรงกับพฤติกรรมเดิมของระบบที่มี CENTER และ RED_CROSS)
export const DEFAULT_BLOOD_SOURCES = [
  { code: "CENTER", nameTh: "โรงพยาบาลศูนย์", sourceType: "HUB", isActive: true },
  { code: "RED_CROSS", nameTh: "สภากาชาดไทย", sourceType: "RED_CROSS", isActive: true },
];

const FALLBACK_LABELS = {
  CENTER: "โรงพยาบาลศูนย์",
  RED_CROSS: "สภากาชาดไทย",
  UNIV_HOSPITAL: "โรงพยาบาลมหาวิทยาลัย",
  PRIVATE_HOSPITAL: "โรงพยาบาลเอกชน",
};

export const BLOOD_SOURCE_TYPES = [
  { value: "HUB", label: "โรงพยาบาลศูนย์ (Hub)" },
  { value: "RED_CROSS", label: "สภากาชาดไทย" },
  { value: "UNIVERSITY", label: "โรงพยาบาลมหาวิทยาลัย" },
  { value: "PRIVATE", label: "โรงพยาบาลเอกชน" },
  { value: "GOVERNMENT", label: "โรงพยาบาลรัฐอื่น" },
  { value: "OTHER_PROVINCE", label: "แหล่งต่างจังหวัด" },
  { value: "OTHER", label: "อื่นๆ" },
];

const normalizeSource = (s) => ({
  id: s?.id ?? s?.Id,
  code: String(s?.code ?? s?.Code ?? "").toUpperCase(),
  nameTh: s?.nameTh ?? s?.NameTh ?? "",
  sourceType: s?.sourceType ?? s?.SourceType ?? "OTHER",
  isActive: (s?.isActive ?? s?.IsActive) !== false,
});

// ชื่อแสดงผลของแหล่ง: ใช้ชื่อจากทะเบียนก่อน ถ้าไม่มีใช้ชื่อสำรอง ถ้าไม่มีอีกใช้รหัส
export const getBloodSourceLabel = (code, catalog = []) => {
  const key = String(code || "").toUpperCase();
  if (!key) return "-";
  const found = (catalog || []).find((s) => s.code === key);
  if (found?.nameTh) return found.nameTh;
  return FALLBACK_LABELS[key] || key;
};

// คืนค่า array ของแหล่งในทะเบียน หรือ null ถ้าโหลดไม่สำเร็จ / ยังไม่ติดตั้งตาราง
export async function fetchBloodSourceCatalog(apiBaseUrl, { includeInactive = false } = {}) {
  try {
    const res = await apiFetch(
      `${apiBaseUrl}/api/blood-sources${includeInactive ? "?includeInactive=true" : ""}`,
    );
    if (!res.ok) return null;
    const body = await res.json();
    const rows = Array.isArray(body?.data) ? body.data : [];
    return rows.map(normalizeSource).filter((s) => s.code);
  } catch (err) {
    console.error("fetchBloodSourceCatalog error:", err);
    return null;
  }
}

// คืนค่า { installed, isDefault, sources } — ถ้าโหลดไม่สำเร็จจะคืนค่าเริ่มต้น CENTER + RED_CROSS
export async function fetchHospitalBloodSources(apiBaseUrl, hospitalId) {
  const fallback = { installed: false, isDefault: true, sources: DEFAULT_BLOOD_SOURCES };
  if (!apiBaseUrl || !hospitalId) return fallback;
  try {
    const res = await apiFetch(`${apiBaseUrl}/api/blood-sources/hospital/${hospitalId}`);
    if (!res.ok) return fallback;
    const body = await res.json();
    const sources = (Array.isArray(body?.data) ? body.data : [])
      .map(normalizeSource)
      .filter((s) => s.code);
    return {
      installed: true,
      isDefault: Boolean(body?.isDefault),
      sources: sources.length > 0 ? sources : DEFAULT_BLOOD_SOURCES,
    };
  } catch (err) {
    console.error("fetchHospitalBloodSources error:", err);
    return fallback;
  }
}

export async function saveHospitalBloodSources(apiBaseUrl, hospitalId, codes) {
  const res = await apiFetch(`${apiBaseUrl}/api/blood-sources/hospital/${hospitalId}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ codes }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.message || `บันทึกไม่สำเร็จ (Error ${res.status})`);
  return body;
}
