/* CRHRBU PWA service worker.
 * Intentionally does not cache API responses or patient/blood-bank data.
 * Handles Web Push payloads and returns the user to the CRHRBU window.
 */
self.addEventListener("install", (event) => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let payload = {};

  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload = { body: event.data.text() };
    }
  }

  const nested =
    payload.data && typeof payload.data === "object" ? payload.data : {};
  const title = payload.title || nested.title || "CRHRBU";
  const body =
    payload.body ||
    nested.body ||
    "มีรายการใหม่ กรุณาเข้าสู่ระบบเพื่อตรวจสอบ";
  const icon = payload.icon || nested.icon || "./icons/icon-192.png";
  const url = payload.url || nested.url || "./";

  const options = {
    body,
    icon,
    badge: payload.badge || "./icons/icon-192.png",
    tag: payload.tag || "crhrbu-notification",
    renotify: payload.renotify !== false,
    data: {
      url,
      title,
      body,
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  event.waitUntil(
    (async () => {
      const basePath = new URL("./", self.registration.scope);
      let targetUrl = new URL(
        event.notification.data?.url || "./",
        basePath,
      );

      if (targetUrl.origin !== self.location.origin) {
        targetUrl = basePath;
      }

      if (!targetUrl.pathname.startsWith(basePath.pathname)) {
        targetUrl = basePath;
      }

      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });

      for (const client of windows) {
        let isCrhrbuWindow = false;
        try {
          const clientUrl = new URL(client.url);
          isCrhrbuWindow =
            clientUrl.origin === self.location.origin &&
            clientUrl.pathname.startsWith(basePath.pathname);
        } catch {
          isCrhrbuWindow = false;
        }

        if (isCrhrbuWindow && "focus" in client) {
          if ("navigate" in client) {
            try {
              await client.navigate(targetUrl.href);
            } catch {
              // Some browsers disallow navigate(); focusing the existing CRHRBU window is enough.
            }
          }
          return client.focus();
        }
      }

      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl.href);
      }

      return undefined;
    })(),
  );
});
