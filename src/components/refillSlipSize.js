// ขนาดกระดาษใบนัดผู้ป่วย: A5 (เดิม) / ใบเสร็จ 80 มม. / กำหนดเอง (จำค่าล่าสุดไว้ในเครื่อง)

const STORAGE_KEY = "crhrbu_refill_slip_size";
export const SLIP_SIZE_DEFAULT = { kind: "a5", width: 80, height: "" };

export const SLIP_LIMITS = { minWidth: 40, maxWidth: 300, minHeight: 50, maxHeight: 600 };

export function loadSlipSize() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "null");
    if (raw && ["a5", "receipt80", "custom"].includes(raw.kind)) {
      return { ...SLIP_SIZE_DEFAULT, ...raw };
    }
  } catch {
    // ค่าที่เก็บไว้เสีย ใช้ค่าเริ่มต้น
  }
  return { ...SLIP_SIZE_DEFAULT };
}

export function saveSlipSize(size) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(size));
  } catch {
    // บันทึกไม่ได้ (เช่น โหมดส่วนตัว) ก็ยังพิมพ์ได้
  }
}

// คืนค่า null ถ้าถูกต้อง หรือข้อความแจ้งเตือน
export function validateSlipSize(size) {
  if (size.kind !== "custom") return null;
  const w = Number(size.width);
  if (!Number.isFinite(w) || w < SLIP_LIMITS.minWidth || w > SLIP_LIMITS.maxWidth) {
    return `ความกว้างต้องอยู่ระหว่าง ${SLIP_LIMITS.minWidth}–${SLIP_LIMITS.maxWidth} มม.`;
  }
  if (String(size.height ?? "").trim() !== "") {
    const h = Number(size.height);
    if (!Number.isFinite(h) || h < SLIP_LIMITS.minHeight || h > SLIP_LIMITS.maxHeight) {
      return `ความยาวต้องอยู่ระหว่าง ${SLIP_LIMITS.minHeight}–${SLIP_LIMITS.maxHeight} มม. หรือเว้นว่างให้ยาวตามเนื้อหา`;
    }
  }
  return null;
}

// แปลงเป็นค่าที่ใช้ตั้งหน้ากระดาษ: width/height (มม.; height = null คือยาวตามเนื้อหา), margin, compact (ใช้รูปแบบกระดาษแคบ)
export function resolveSlipPage(size) {
  if (size.kind === "receipt80") {
    return { width: 80, height: null, margin: 3, compact: true, label: "ใบเสร็จ 80 มม." };
  }
  if (size.kind === "custom") {
    const width = Number(size.width);
    const height = String(size.height ?? "").trim() === "" ? null : Number(size.height);
    const compact = width < 120;
    return {
      width,
      height,
      margin: compact ? 3 : 10,
      compact,
      label: `กำหนดเอง ${width} × ${height ?? "ตามเนื้อหา"} มม.`,
    };
  }
  return { width: 148, height: 210, margin: 10, compact: false, label: "A5" };
}
