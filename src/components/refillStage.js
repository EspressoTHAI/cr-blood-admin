// สถานะขั้นตอนของรายการส่งต่อผู้ป่วยเติมเลือด (คำนวณจากข้อมูลที่โหลดอยู่แล้ว ไม่เรียก API เพิ่ม)
// ขั้นตอน: ลงทะเบียน (HUB) → รับทราบ + แจ้งวันรับ (รพ.ปลายทาง) → จ่ายเลือด (HUB) → บันทึกให้เลือด (รพ.ปลายทาง)

export const REFILL_STEPS = ["ลงทะเบียน", "รับทราบ/นัดรับ", "จ่ายเลือด", "ให้เลือด"];
const OPEN_STATUSES = ["Pending", "Acknowledged"];

// รองรับวันที่ปี พ.ศ. (เซิร์ฟเวอร์รุ่นก่อนส่งตาม culture ไทย) — แปลงเป็น ค.ศ. ก่อนเทียบ
export const normalizeIsoDate = (value) => {
  const m = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";
  const year = Number(m[1]) > 2400 ? Number(m[1]) - 543 : Number(m[1]);
  return `${year}-${m[2]}-${m[3]}`;
};
const toLocalDate = (value) => {
  const m = normalizeIsoDate(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
const startOfToday = () => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
};
export const formatThaiDate = (value, opts = { day: "numeric", month: "short", year: "numeric" }) => {
  const d = toLocalDate(value);
  return d ? d.toLocaleDateString("th-TH", opts) : "-";
};

export function getRefillStage(item) {
  const today = startOfToday();
  const dueSoonLimit = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 2);
  const status = item?.status || "Pending";
  const hospital = item?.destinationHospitalName || "รพ.ปลายทาง";
  const pickupEnd = toLocalDate(item?.pickupEndDate);
  const appointment = toLocalDate(item?.appointmentDate);

  const flags = {
    overdue: OPEN_STATUSES.includes(status) && pickupEnd && today > pickupEnd,
    reschedule: OPEN_STATUSES.includes(status) && !!item?.pickupOutOfRange,
    dueSoon:
      status !== "Dispensed" && status !== "Transfused" &&
      appointment && appointment >= today && appointment <= dueSoonLimit,
  };

  switch (status) {
    case "Pending":
      return { step: 1, owner: "destination", flags, next: `รอ ${hospital} รับทราบและแจ้งวันรับเลือด` };
    case "Acknowledged":
      return {
        step: 2,
        owner: flags.reschedule ? "destination" : "hub",
        flags,
        next: flags.reschedule
          ? `รอ ${hospital} โทรเลื่อนนัดผู้ป่วย`
          : `รอ HUB จ่ายเลือด${item?.plannedPickupDate ? ` (นัดรับ ${formatThaiDate(item.plannedPickupDate)})` : ""}`,
      };
    case "Dispensed":
      return { step: 3, owner: "destination", flags, next: `รอ ${hospital} บันทึกการให้เลือด` };
    case "Transfused":
      return { step: 4, owner: null, flags, next: "เสร็จสิ้น" };
    default:
      return { step: 0, owner: null, flags, next: status };
  }
}

// Card สรุป: key → เงื่อนไข
export const REFILL_CARDS = [
  { key: "pending", label: "รอรับทราบ", hint: "รพ.ปลายทางยังไม่กดรับทราบ", icon: "hourglass", tone: "amber",
    match: (item) => item.status === "Pending" },
  { key: "reschedule", label: "ต้องเลื่อนนัด", hint: "วันรับเลือดอยู่นอกช่วงที่กำหนด", icon: "calendar", tone: "orange",
    match: (item) => getRefillStage(item).flags.reschedule },
  { key: "awaitDispense", label: "รอจ่ายเลือด", hint: "รับทราบแล้ว รอ HUB จ่าย", icon: "package", tone: "blue",
    match: (item) => item.status === "Acknowledged" },
  { key: "dueSoon", label: "ใกล้วันนัด", hint: "วันนัดภายใน 2 วัน ยังไม่จ่าย", icon: "alarmClock", tone: "red",
    match: (item) => getRefillStage(item).flags.dueSoon },
  { key: "overdue", label: "เลยกำหนดรับ", hint: "เลยวันสุดท้ายที่รับเลือดได้", icon: "warning", tone: "crimson",
    match: (item) => getRefillStage(item).flags.overdue },
  { key: "awaitTransfuse", label: "รอบันทึกให้เลือด", hint: "จ่ายเลือดแล้ว", icon: "syringe", tone: "violet",
    match: (item) => item.status === "Dispensed" },
  { key: "done", label: "เสร็จสิ้น", hint: "บันทึกให้เลือดแล้ว", icon: "check", tone: "green",
    match: (item) => item.status === "Transfused" },
];

export const matchesRefillCard = (item, key) => {
  const card = REFILL_CARDS.find((c) => c.key === key);
  return card ? card.match(item) : true;
};

export const isMyRefillTask = (item, isHub) => {
  const { owner } = getRefillStage(item);
  return isHub ? owner === "hub" : owner === "destination";
};

export const formatPhone = (phone) => {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length === 10) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  if (digits.length === 9) return `${digits.slice(0, 2)}-${digits.slice(2, 5)}-${digits.slice(5)}`;
  return phone || "-";
};
