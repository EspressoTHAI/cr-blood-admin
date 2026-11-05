/*
 * =========================================================
 * CRHRBU - Central API Client
 * JWT + LocalStorage Session + Central 401 Handling
 * =========================================================
 */

export const AUTH_STORAGE_KEY = "crhrbu_auth_session";
const DEFAULT_API_BASE_URL = "http://localhost:5122";

export const API_BASE_URL =
  window.APP_CONFIG?.API_BASE_URL || DEFAULT_API_BASE_URL;

function isAbsoluteUrl(url) {
  return /^https?:\/\//i.test(url);
}

export function buildApiUrl(url) {
  if (!url) throw new Error("API URL is required");
  if (isAbsoluteUrl(url)) return url;

  const baseUrl = API_BASE_URL.replace(/\/+$/, "");
  const path = url.startsWith("/") ? url : `/${url}`;
  return `${baseUrl}${path}`;
}

function decodeJwtPayload(token) {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const json = decodeURIComponent(
      window
        .atob(base64)
        .split("")
        .map((char) => `%${("00" + char.charCodeAt(0).toString(16)).slice(-2)}`)
        .join("")
    );
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export function isTokenExpired(token) {
  const payload = decodeJwtPayload(token);
  if (!payload?.exp) return true;
  return payload.exp <= Math.floor(Date.now() / 1000);
}

export function getAuthSession() {
  try {
    const rawSession = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!rawSession) return null;

    const session = JSON.parse(rawSession);
    if (!session?.token || !session?.user || isTokenExpired(session.token)) {
      removeStoredSession();
      return null;
    }

    return session;
  } catch {
    removeStoredSession();
    return null;
  }
}

export function getAuthToken() {
  return getAuthSession()?.token || null;
}

// ลบ Session อย่างเดียว (ใช้กับ Token หมดอายุ / 401) ไม่ยุ่งกับ Push
function removeStoredSession() {
  localStorage.removeItem(AUTH_STORAGE_KEY);
}

// อ่าน Token ที่ยังไม่หมดอายุจาก Storage โดยไม่ล้าง Session
function readValidStoredToken() {
  try {
    const rawSession = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!rawSession) return null;
    const token = JSON.parse(rawSession)?.token;
    if (!token || isTokenExpired(token)) return null;
    return token;
  } catch {
    return null;
  }
}

const PUSH_UNSUBSCRIBE_TIMEOUT_MS = 3000;
const PUSH_UNSUBSCRIBE_API_TIMEOUT_MS = 2000;

/**
 * ยกเลิก Web Push ของเครื่องนี้แบบ best-effort
 * - ใช้ fetch ตรง (ไม่ผ่าน apiFetch) เพื่อไม่ให้ 401 วนกลับมาเรียก clearAuthSession
 * - รวมทุกขั้นตอนไม่เกิน 3 วินาที และไม่ throw
 */
function unsubscribePushBestEffort(token) {
  try {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return Promise.resolve();
    }

    const work = (async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = await registration?.pushManager?.getSubscription();
      if (!subscription) return;

      // ตัด request ที่ 2 วินาที เพื่อเหลือเวลายกเลิกฝั่งเบราว์เซอร์เมื่อ API ไม่ตอบ
      const controller =
        typeof AbortController !== "undefined" ? new AbortController() : null;
      const abortTimer = setTimeout(
        () => controller?.abort(),
        PUSH_UNSUBSCRIBE_API_TIMEOUT_MS
      );

      try {
        await fetch(buildApiUrl("/api/push/unsubscribe"), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
          keepalive: true,
          signal: controller?.signal,
        });
      } catch {
        // API ไม่ตอบ/ปิดอยู่: ยังยกเลิกฝั่งเบราว์เซอร์ต่อ
      } finally {
        clearTimeout(abortTimer);
      }

      await subscription.unsubscribe();
    })().catch(() => {});

    const timeout = new Promise((resolve) =>
      setTimeout(resolve, PUSH_UNSUBSCRIBE_TIMEOUT_MS)
    );

    return Promise.race([work, timeout]).catch(() => {});
  } catch {
    return Promise.resolve();
  }
}

export function clearAuthSession() {
  // เก็บ Token ก่อนลบ Session แล้วยกเลิก Push แบบไม่รอผล (fire-and-forget)
  // ทำเฉพาะเมื่อยังมี Token ที่ใช้ได้ (Logout) ส่วน 401/หมดอายุ Session ถูกลบไปก่อนแล้วจึงข้าม
  const token = readValidStoredToken();
  if (token) {
    unsubscribePushBestEffort(token);
  }

  localStorage.removeItem(AUTH_STORAGE_KEY);
}

function notifyUnauthorized() {
  removeStoredSession();
  window.dispatchEvent(new CustomEvent("crhrbu:unauthorized"));
}

/**
 * Central API Fetch
 * - เติม Authorization: Bearer JWT อัตโนมัติ
 * - ไม่แนบ JWT เมื่อ skipAuth=true (Login / Provider Auth)
 * - ตรวจ Token หมดอายุก่อนส่ง request
 * - เมื่อ Backend ตอบ 401 จะล้าง Session และแจ้ง App กลาง
 */
export async function apiFetch(url, options = {}) {
  const {
    skipAuth = false,
    skipUnauthorizedHandler = false,
    headers = {},
    ...fetchOptions
  } = options;

  const requestHeaders = new Headers(headers);

  if (!skipAuth && !requestHeaders.has("Authorization")) {
    const token = getAuthToken();
    if (token) requestHeaders.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(buildApiUrl(url), {
    ...fetchOptions,
    headers: requestHeaders,
  });

  if (response.status === 401 && !skipAuth && !skipUnauthorizedHandler) {
    notifyUnauthorized();
  }

  return response;
}

export const apiGet = (url, options = {}) =>
  apiFetch(url, { ...options, method: "GET" });

export const apiPost = (url, data, options = {}) =>
  apiFetch(url, {
    ...options,
    method: "POST",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    body: JSON.stringify(data),
  });

export const apiPut = (url, data, options = {}) =>
  apiFetch(url, {
    ...options,
    method: "PUT",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    body: JSON.stringify(data),
  });

export const apiDelete = (url, options = {}) =>
  apiFetch(url, { ...options, method: "DELETE" });
