import { useCallback, useEffect, useState } from "react";
import Icon from "./Icon";
import { apiFetch, apiPost } from "../api/apiClient";

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }

  return outputArray;
}

function isPushSupported() {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

// iPadOS may report itself as macOS when "Request Desktop Website" is enabled.
function isAppleMobileDevice() {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const platform = navigator.platform || "";
  return /iPhone|iPad|iPod/i.test(ua) ||
    (platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function isInstalledWebApp() {
  if (typeof window === "undefined") return false;
  return (
    window.navigator.standalone === true ||
    window.matchMedia?.("(display-mode: standalone)").matches === true
  );
}

function getAppleInstallHint() {
  return "บน iPhone/iPad กรุณาเปิด CRHRBU ด้วย Safari กดแชร์ แล้วเลือก 'เพิ่มไปยังหน้าจอโฮม' จากนั้นเปิด CRHRBU ผ่านไอคอนบนหน้าจอโฮมก่อนเปิดการแจ้งเตือน";
}

function getDeviceInfo() {
  const ua = navigator.userAgent || "";
  const platform = navigator.platform || "";
  return `${platform} ${ua}`.trim().slice(0, 255);
}

async function readApiError(response, fallback) {
  try {
    const data = await response.json();
    return data.message || data.Message || fallback;
  } catch {
    return fallback;
  }
}

async function getServiceWorkerRegistration() {
  if (!("serviceWorker" in navigator)) {
    throw new Error("เบราว์เซอร์นี้ไม่รองรับ Service Worker");
  }

  // Resolve paths against the current origin so this works at / or a sub-path
  // such as /crhrbu/ without hard-coding the production URL.
  const baseUrl = new URL(import.meta.env.BASE_URL || "/", window.location.origin);
  const serviceWorkerUrl = new URL("sw.js", baseUrl);
  const scope = baseUrl.pathname.endsWith("/") ? baseUrl.pathname : `${baseUrl.pathname}/`;
  const existing = await navigator.serviceWorker.getRegistration(scope);

  if (existing?.active) return existing;

  const registration = await navigator.serviceWorker.register(serviceWorkerUrl.href, { scope });
  if (registration.active) return registration;

  return navigator.serviceWorker.ready;
}

async function fetchVapidPublicKey() {
  const response = await apiFetch("/api/push/vapid-public-key");
  if (!response.ok) {
    throw new Error(
      await readApiError(response, "ไม่สามารถดึง VAPID Public Key ได้"),
    );
  }

  const data = await response.json();
  const publicKey = data.publicKey || data.PublicKey;
  if (!publicKey) {
    throw new Error("ไม่พบ VAPID Public Key จากเซิร์ฟเวอร์");
  }

  return publicKey;
}

function PushNotificationSettings({ showToast }) {
  const [enabled, setEnabled] = useState(false);
  const [permission, setPermission] = useState(
    isPushSupported() ? Notification.permission : "unsupported",
  );
  const [busy, setBusy] = useState(false);
  const supported = isPushSupported();
  const appleMobile = isAppleMobileDevice();
  const appleInstallRequired = appleMobile && !isInstalledWebApp();
  const canSubscribe = supported && !appleInstallRequired;

  // อ่านสถานะ subscription จากเบราว์เซอร์ (setState หลัง await เท่านั้น)
  const syncSubscriptionState = useCallback(() => {
    if (!supported) return Promise.resolve();

    return Promise.resolve()
      .then(() => getServiceWorkerRegistration())
      .then((registration) => registration.pushManager.getSubscription())
      .then((subscription) => {
        setEnabled(Boolean(subscription) && Notification.permission === "granted");
      })
      .catch(() => {
        setEnabled(false);
      });
  }, [supported]);

  const refreshSubscriptionState = useCallback(async () => {
    if (!supported) {
      setEnabled(false);
      setPermission("unsupported");
      return;
    }

    setPermission(Notification.permission);
    await syncSubscriptionState();
  }, [supported, syncSubscriptionState]);

  // ตอนเปิดหน้า: permission ได้จากค่าเริ่มต้นของ state แล้ว เหลือแค่อ่าน subscription
  useEffect(() => {
    syncSubscriptionState();
  }, [syncSubscriptionState]);

  const subscribeToPush = async () => {
    if (appleInstallRequired) {
      throw new Error(getAppleInstallHint());
    }

    // Notification permission must be requested as a result of the user's tap.
    let currentPermission = Notification.permission;
    if (currentPermission === "default") {
      currentPermission = await Notification.requestPermission();
    }

    setPermission(currentPermission);

    if (currentPermission !== "granted") {
      throw new Error(
        "เบราว์เซอร์ยังไม่อนุญาตการแจ้งเตือน กรุณาเปิดสิทธิ์ Notification",
      );
    }

    const registration = await getServiceWorkerRegistration();
    const vapidPublicKey = await fetchVapidPublicKey();
    const applicationServerKey = urlBase64ToUint8Array(vapidPublicKey);

    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      });
    }

    const json = subscription.toJSON();
    const response = await apiPost("/api/push/subscribe", {
      endpoint: json.endpoint,
      keys: {
        p256dh: json.keys?.p256dh,
        auth: json.keys?.auth,
      },
      deviceInfo: getDeviceInfo(),
    });

    if (!response.ok) {
      throw new Error(
        await readApiError(response, "บันทึก Push Subscription ไม่สำเร็จ"),
      );
    }
  };

  const unsubscribeFromPush = async () => {
    const registration = await getServiceWorkerRegistration();
    const subscription = await registration.pushManager.getSubscription();

    if (subscription) {
      const endpoint = subscription.endpoint;
      const response = await apiPost("/api/push/unsubscribe", { endpoint });
      if (!response.ok) {
        throw new Error(
          await readApiError(response, "ยกเลิก Push Subscription ไม่สำเร็จ"),
        );
      }
      await subscription.unsubscribe();
    }
  };

  const handleToggle = async (nextEnabled) => {
    if (!supported) {
      showToast?.("เบราว์เซอร์นี้ไม่รองรับ Web Push Notification");
      return;
    }
    if (nextEnabled && appleInstallRequired) {
      showToast?.(getAppleInstallHint());
      return;
    }

    setBusy(true);
    try {
      if (nextEnabled) {
        await subscribeToPush();
        setEnabled(true);
        showToast?.("เปิดการแจ้งเตือนบนอุปกรณ์นี้แล้ว");
      } else {
        await unsubscribeFromPush();
        setEnabled(false);
        showToast?.("ปิดการแจ้งเตือนบนอุปกรณ์นี้แล้ว");
      }
    } catch (error) {
      await refreshSubscriptionState();
      showToast?.(`❌ ${error.message}`);
    } finally {
      setBusy(false);
    }
  };


  const denied = permission === "denied";

  return (
    <div className="push-notification-settings" aria-label="ตั้งค่าการแจ้งเตือน">
      <div className="push-notification-label">
        <Icon name={enabled ? "bell" : "bellOff"} size={16} />
        <span>แจ้งเตือน</span>
      </div>

      <label className="push-toggle" title={appleInstallRequired ? getAppleInstallHint() : denied ? "เบราว์เซอร์ปฏิเสธสิทธิ์การแจ้งเตือน" : "เปิด/ปิดการแจ้งเตือน"}>
        <input
          type="checkbox"
          checked={enabled}
          disabled={busy || !canSubscribe || denied}
          onChange={(event) => handleToggle(event.target.checked)}
          aria-label="สวิตช์เปิดปิดการแจ้งเตือน"
        />
        <span className="push-toggle-slider" />
      </label>



      {appleInstallRequired && (
        <p className="push-ios-install-hint" role="status">
          การแจ้งเตือนบน iPhone/iPad ต้องเพิ่ม CRHRBU ลงหน้าจอโฮมก่อน
          <br />
          เปิดด้วย Safari → แชร์ → เพิ่มไปยังหน้าจอโฮม แล้วเปิดแอปจากไอคอน CRHRBU
        </p>
      )}
      {denied && (
        <p className="push-ios-install-hint" role="status">
          สิทธิ์การแจ้งเตือนถูกปฏิเสธ กรุณาเปิดสิทธิ์ CRHRBU ในการตั้งค่าอุปกรณ์/เบราว์เซอร์
        </p>
      )}
      <style>{`
        .push-notification-settings,
        .push-notification-settings * {
          box-sizing: border-box;
        }

        .push-notification-settings {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 10px 12px;
          width: 100%;
          max-width: 100%;
          min-width: 0;
        }

        .push-notification-settings .push-notification-label {
          display: flex;
          align-items: center;
          gap: 6px;
          flex: 0 0 auto;
          min-width: 0;
        }

        .push-notification-settings .push-toggle {
          flex: 0 0 auto;
          min-width: 0;
        }

        .push-notification-settings .push-ios-install-hint {
          flex: 1 1 100%;
          width: 100%;
          max-width: 100%;
          min-width: 0;
          margin: 0;
          padding: 10px 12px;
          border: 1px solid #cbd5e1;
          border-radius: 8px;
          background: #334064;
          color: #ffffff;
          font-size: 13px;
          line-height: 1.55;
          white-space: normal;
          overflow-wrap: anywhere;
          word-break: normal;
        }

        .push-notification-settings .push-ios-install-hint br {
          display: block;
          content: "";
          margin-bottom: 3px;
        }

        @media (max-width: 600px) {
          .push-notification-settings {
            display: grid;
            grid-template-columns: minmax(0, 1fr) auto;
            gap: 10px;
          }

          .push-notification-settings .push-notification-label {
            grid-column: 1;
          }

          .push-notification-settings .push-toggle {
            grid-column: 2;
            justify-self: end;
          }

          .push-notification-settings .push-ios-install-hint {
            grid-column: 1 / -1;
            padding: 10px;
            font-size: 12px;
            line-height: 1.6;
          }
        }
      `}</style>
    </div>
  );
}

export default PushNotificationSettings;
