/* Reaper notification service worker — enables PWA-branded OS toasts when installed.
 * Bump REAPER_SW_REV when this file changes so browsers pick up a new worker. */
const REAPER_SW_REV = "0.4.500";
void REAPER_SW_REV;

/** Client ids last reported as display-mode: standalone (installed PWA window). */
const standaloneClientIds = new Set();

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

function absoluteHref(href) {
  try {
    const base =
      typeof self !== "undefined" && self.registration
        ? self.registration.scope
        : "/";
    return new URL(href, base).href;
  } catch {
    return href;
  }
}

/** Web Push → OS toast when no focused app window (avoids duplicate with open-tab toasts). */
self.addEventListener("push", (event) => {
  event.waitUntil(
    (async () => {
      let payload = {
        title: "Reaper",
        body: "",
        href: "/",
        tag: undefined,
        notificationId: undefined,
      };
      try {
        if (event.data) {
          const raw = event.data.json();
          payload = {
            title: String(raw.title || "Reaper"),
            body: String(raw.body || ""),
            href: String(raw.href || "/"),
            tag: raw.tag ? String(raw.tag) : undefined,
            notificationId: raw.notificationId
              ? String(raw.notificationId)
              : undefined,
          };
        }
      } catch {
        try {
          const text = event.data ? event.data.text() : "";
          if (text) payload.body = text;
        } catch {
          /* ignore */
        }
      }

      const clients = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const focused = clients.some((c) => c.focused);
      if (focused) {
        for (const client of clients) {
          client.postMessage({
            type: "REAPER_PUSH_FOREGROUND",
            href: payload.href,
            notificationId: payload.notificationId,
            title: payload.title,
            body: payload.body,
          });
        }
        return;
      }

      await self.registration.showNotification(payload.title, {
        body: payload.body,
        icon: "/pwa-icons/icon-192.png",
        badge: "/pwa-icons/icon-192.png",
        tag: payload.tag || payload.notificationId || "reaper",
        data: {
          href: payload.href,
          notificationId: payload.notificationId,
        },
        renotify: true,
      });
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const href = data.href || "/";
  const notificationId = data.notificationId
    ? String(data.notificationId)
    : undefined;
  const isHandoff =
    event.notification.tag === "reaper-deep-link-handoff" ||
    data.handoff === true;

  function launchHref() {
    if (!notificationId) return absoluteHref(href);
    try {
      const u = new URL(absoluteHref(href));
      u.searchParams.set("reaper_notif", notificationId);
      return u.href;
    } catch {
      return absoluteHref(href);
    }
  }

  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });

      // Prefer known standalone (installed PWA) windows over browser tabs.
      const standalone = all.filter((c) => standaloneClientIds.has(c.id));
      const preferred = standalone.length > 0 ? standalone : isHandoff ? [] : all;

      for (const client of preferred) {
        if (!("focus" in client)) continue;
        await client.focus();
        client.postMessage({
          type: "REAPER_NOTIFICATION_CLICK",
          href,
          notificationId,
        });
        return;
      }

      // Handoff toasts: openWindow so Chrome routes into the installed PWA
      // instead of focusing the browser tab that requested the handoff.
      if (self.clients.openWindow) {
        await self.clients.openWindow(launchHref());
      }
    })(),
  );
});

self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || typeof data !== "object") return;
  const source = event.source;

  if (data.type === "REAPER_PWA_CLIENT") {
    if (source && "id" in source) {
      const id = String(source.id);
      if (data.standalone) standaloneClientIds.add(id);
      else standaloneClientIds.delete(id);
    }
    return;
  }

  if (data.type !== "REAPER_OPEN_IN_PWA") return;

  /**
   * Browser-tab deep links cannot call clients.openWindow / reliably focus()
   * from a `message` event. If the installed PWA is already open, navigate it
   * (and try focus). Cold start is handled in-page via a target=_blank link
   * that Chrome's navigation capturing can route into the PWA — no OS toast.
   */
  const href = String(data.href || "/");
  const targetUrl = absoluteHref(href);

  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const sourceId =
        source && "id" in source ? String(source.id) : null;

      let navigatedOther = false;
      let focused = false;
      for (const client of all) {
        if (sourceId && client.id === sourceId) continue;
        if (!standaloneClientIds.has(client.id)) continue;

        client.postMessage({
          type: "REAPER_NOTIFICATION_CLICK",
          href,
          notificationId: null,
        });
        if (typeof client.navigate === "function") {
          try {
            await client.navigate(targetUrl);
          } catch {
            /* ignore — postMessage navigation still applied */
          }
        }
        navigatedOther = true;

        if (typeof client.focus === "function") {
          try {
            await client.focus();
            focused = true;
          } catch {
            /* Chrome blocks focus outside notificationclick */
          }
        }
        break;
      }

      if (source && "postMessage" in source) {
        source.postMessage({
          type: "REAPER_PWA_HANDOFF_RESULT",
          via: focused ? "focused" : navigatedOther ? "navigated" : "cold",
          navigatedOther,
          focused,
        });
      }
    })(),
  );
});
