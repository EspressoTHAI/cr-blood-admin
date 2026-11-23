import { apiFetch } from "./apiClient";

// ค่าสำรองเมื่อโหลดทะเบียนผลิตภัณฑ์ (ตาราง bloodproducts) ไม่สำเร็จหรือไม่มีข้อมูล
// (ตรงกับตัวเลือกเดิมของระบบ)
export const DEFAULT_BLOOD_PRODUCTS = [
  { id: "PRC", productCode: "PRC", productName: "Packed Red Cells" },
  { id: "FFP", productCode: "FFP", productName: "Fresh Frozen Plasma" },
  { id: "PC", productCode: "PC", productName: "Platelet Concentrate" },
  { id: "CRYO", productCode: "CRYO", productName: "Cryoprecipitate" },
];

const normalizeProduct = (item, index) => {
  const clean = {};
  Object.keys(item || {}).forEach((key) => {
    clean[key.toLowerCase()] = item[key];
  });
  const productCode = String(
    clean.productcode ?? clean.product_code ?? "",
  ).trim();
  return {
    id: clean.id ?? clean.product_id ?? clean.productid ?? index,
    productCode,
    productName: String(clean.productname ?? clean.product_name ?? "").trim(),
  };
};

// คืนค่า { products, isDefault } — ถ้าโหลดไม่สำเร็จหรือรายการว่างจะคืนค่าสำรอง
export async function fetchBloodProducts(apiBaseUrl) {
  try {
    const res = await apiFetch(`${apiBaseUrl}/api/BloodBank/products`);
    if (!res.ok) throw new Error("HTTP Status " + res.status);
    const body = await res.json();
    const rows = Array.isArray(body)
      ? body
      : Array.isArray(body?.value)
        ? body.value
        : Array.isArray(body?.data)
          ? body.data
          : [];
    const seen = new Set();
    const products = rows
      .map(normalizeProduct)
      .filter((p) => {
        const key = p.productCode.toUpperCase();
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    if (products.length === 0)
      return { products: DEFAULT_BLOOD_PRODUCTS, isDefault: true };
    return { products, isDefault: false };
  } catch (err) {
    console.error("fetchBloodProducts error:", err);
    return { products: DEFAULT_BLOOD_PRODUCTS, isDefault: true };
  }
}

// ข้อความแสดงใน dropdown: "ชื่อผลิตภัณฑ์ (รหัส)" หรือรหัสอย่างเดียวถ้าไม่มีชื่อ
export const getBloodProductLabel = (product) =>
  product?.productName
    ? `${product.productName} (${product.productCode})`
    : product?.productCode || "-";

// รหัสเริ่มต้นของฟอร์ม: ใช้ PRC ถ้ามีในรายการ ไม่เช่นนั้นใช้รายการแรก
export const getDefaultProductCode = (products) => {
  const list = products?.length ? products : DEFAULT_BLOOD_PRODUCTS;
  const prc = list.find((p) => p.productCode.toUpperCase() === "PRC");
  return (prc || list[0]).productCode;
};

// ใช้ตอนแก้ไขข้อมูลเดิม: ถ้ารหัสเดิมไม่อยู่ในทะเบียนแล้ว ให้ยังแสดงเป็นตัวเลือก จะได้ไม่ถูกเปลี่ยนค่าโดยไม่ตั้งใจ
export const withCurrentProduct = (products, currentCode) => {
  const code = String(currentCode || "").trim();
  if (!code) return products;
  const exists = products.some(
    (p) => p.productCode.toUpperCase() === code.toUpperCase(),
  );
  return exists
    ? products
    : [...products, { id: `current-${code}`, productCode: code, productName: "" }];
};

// คืนรหัสที่ตรงกับทะเบียน (ไม่สนตัวพิมพ์) ถ้าไม่พบคืน null
export const matchProductCode = (products, code) => {
  const key = String(code || "").trim().toUpperCase();
  const found = (products || []).find((p) => p.productCode.toUpperCase() === key);
  return found ? found.productCode : null;
};
