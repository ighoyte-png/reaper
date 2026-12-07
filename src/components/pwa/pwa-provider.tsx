"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useData } from "@/lib/data/store";
import { OS_NOTIFICATION_CLICK_EVENT } from "@/lib/desktop-notifications";
import { createClient } from "@/lib/supabase/client";

const DISMISS_UNTIL_KEY = "reaper:pwa-install-dismiss-until";
const LEGACY_DISMISS_KEY = "reaper:pwa-install-dismissed";
/** Set when the user has run Reaper as an installed PWA (standalone). */
const PWA_SEEN_STANDALONE_KEY = "reaper:pwa-seen-standalone";
/** After "Not now", wait this long before auto-prompting again. */
const DISMISS_MS = 14 * 24 * 60 * 60 * 1000;
const REAPER_NOTIF_PARAM = "reaper_notif";
const HANDOFF_SESSION_KEY = "reaper:pwa-handoff-attempted";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

type PwaInstallContextValue = {
  /** Running as installed app (standalone window). */
  isInstalled: boolean;
  /** Browser has a deferred install prompt ready. */
  canInstall: boolean;
  install: () => Promise<boolean>;
  /** Clear dismiss and show the banner again (if install is available). */
  showInstallPrompt: () => void;
};

const PwaInstallContext = createContext<PwaInstallContextValue | null>(null);

export function usePwaInstall(): PwaInstallContextValue {
  const ctx = useContext(PwaInstallContext);
  if (!ctx) {
    return {
      isInstalled: false,
      canInstall: false,
      install: async () => false,
      showInstallPrompt: () => {},
    };
  }
  return ctx;
}

function isStandaloneDisplay(): boolean {
  if (typeof window === "undefined") return false;
  if (window.matchMedia("(display-mode: standalone)").matches) return true;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return Boolean(nav.standalone);
}

function markPwaSeenStandalone() {
  try {
    window.localStorage.setItem(PWA_SEEN_STANDALONE_KEY, "1");
  } catch {
    /* ignore */
  }
}

function hasSeenStandalonePwa(): boolean {
  try {
    return window.localStorage.getItem(PWA_SEEN_STANDALONE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Deep links worth handing off into the installed PWA (same as share/notif). */
function isHandoffDeepLink(url: URL): boolean {
  return (
    url.searchParams.has("task") ||
    url.searchParams.has("comment") ||
    url.searchParams.has("assignment") ||
    url.searchParams.has("milestone") ||
    url.searchParams.has(REAPER_NOTIF_PARAM)
  );
}

async function isInstalledPwaPresent(): Promise<boolean> {
  if (hasSeenStandalonePwa()) return true;
  const nav = navigator as Navigator & {
    getInstalledRelatedApps?: () => Promise<unknown[]>;
  };
  if (typeof nav.getInstalledRelatedApps !== "function") return false;
  try {
    const apps = await nav.getInstalledRelatedApps();
    return Array.isArray(apps) && apps.length > 0;
  } catch {
    return false;
  }
}

function navigateLaunchTarget(
  target: string,
  router: ReturnType<typeof useRouter>,
) {
  try {
    const url = new URL(target, window.location.origin);
    if (url.origin !== window.location.origin) {
      window.location.assign(url.href);
      return;
    }
    router.push(`${url.pathname}${url.search}${url.hash}`);
  } catch {
    window.location.assign(target);
  }
}

function readDismissed(): boolean {
  try {
    if (window.localStorage.getItem(LEGACY_DISMISS_KEY) === "1") {
      window.localStorage.removeItem(LEGACY_DISMISS_KEY);
      writeDismissed();
      return true;
    }
    const until = Number(window.localStorage.getItem(DISMISS_UNTIL_KEY) ?? "0");
    return Number.isFinite(until) && until > Date.now();
  } catch {
    return false;
  }
}

function writeDismissed() {
  try {
    window.localStorage.setItem(
      DISMISS_UNTIL_KEY,
      String(Date.now() + DISMISS_MS),
    );
  } catch {
    /* ignore */
  }
}

function clearDismissed() {
  try {
    window.localStorage.removeItem(DISMISS_UNTIL_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Registers the notification service worker and surfaces install UX
 * (banner + Settings) when the browser offers a PWA install prompt.
 */
export function PwaProvider({ children }: { children?: ReactNode }) {
  const router = useRouter();
  const { mode, markNotificationFeedRead, ready } = useData();
  const deferredPrompt = useRef<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [canInstall, setCanInstall] = useState(false);
  const [showHint, setShowHint] = useState(false);
  const [handoffHint, setHandoffHint] = useState(false);

  const markOsNotificationRead = useCallback(
    (notificationId: string | null | undefined) => {
      const id = notificationId?.trim();
      if (!id) return;
      markNotificationFeedRead([id]);
      if (mode !== "supabase") return;
      const now = new Date().toISOString();
      void createClient()
        .from("notifications")
        .update({ read_at: now })
        .eq("id", id)
        .then(({ error }) => {
          if (error) {
            console.warn("mark OS notification read failed", error.message);
          }
        });
    },
    [markNotificationFeedRead, mode],
  );

  // Stable refs so SW register runs once — markNotificationFeedRead identity
  // used to change every store render and re-POST /api/notifications/subscribe.
  const markOsNotificationReadRef = useRef(markOsNotificationRead);
  markOsNotificationReadRef.current = markOsNotificationRead;
  const routerRef = useRef(router);
  routerRef.current = router;

  useEffect(() => {
    const standalone = isStandaloneDisplay();
    setIsInstalled(standalone);
    if (standalone) markPwaSeenStandalone();
  }, []);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    const announceStandalone = (worker: ServiceWorker | null | undefined) => {
      if (!worker) return;
      worker.postMessage({
        type: "REAPER_PWA_CLIENT",
        standalone: isStandaloneDisplay(),
      });
    };

    void navigator.serviceWorker
      .register("/sw.js")
      .then(async (reg) => {
        announceStandalone(reg.active);
        // After skipWaiting + claim, the controlling worker may change.
        navigator.serviceWorker.addEventListener(
          "controllerchange",
          () => {
            announceStandalone(navigator.serviceWorker.controller);
          },
          { once: true },
        );
        void import("@/lib/web-push-client").then(({ ensurePushSubscription }) => {
          void ensurePushSubscription();
        });
      })
      .catch(() => {
        /* ignore — private mode / unsupported */
      });

    // Also announce once we already have a controller (subsequent loads).
    announceStandalone(navigator.serviceWorker.controller);

    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === "REAPER_PWA_HANDOFF_RESULT") {
        setHandoffHint(true);
        return;
      }
      if (event.data?.type !== "REAPER_NOTIFICATION_CLICK") return;
      const href = event.data?.href;
      const notificationId =
        typeof event.data?.notificationId === "string"
          ? event.data.notificationId
          : null;
      markOsNotificationReadRef.current(notificationId);
      if (href) navigateLaunchTarget(String(href), routerRef.current);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () =>
      navigator.serviceWorker.removeEventListener("message", onMessage);
  }, []);

  /**
   * Shared https links open a browser tab first. Chrome blocks
   * clients.openWindow from a SW `message` (only notificationclick gets a
   * window token), so we ask the SW to show an OS toast instead — tapping it
   * uses the same openWindow path as real notifications. Never auto-close
   * the tab (that left users with nothing when openWindow failed).
   */
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("serviceWorker" in navigator)) return;
    if (isStandaloneDisplay()) return;

    let url: URL;
    try {
      url = new URL(window.location.href);
    } catch {
      return;
    }
    if (!isHandoffDeepLink(url)) return;

    try {
      if (sessionStorage.getItem(HANDOFF_SESSION_KEY) === url.href) return;
    } catch {
      /* ignore */
    }

    let cancelled = false;
    void (async () => {
      const installed = await isInstalledPwaPresent();
      if (cancelled || !installed) return;

      try {
        sessionStorage.setItem(HANDOFF_SESSION_KEY, url.href);
      } catch {
        /* ignore */
      }

      // Notification permission required for the toast → openWindow handoff.
      if (typeof Notification !== "undefined") {
        if (Notification.permission === "default") {
          try {
            await Notification.requestPermission();
          } catch {
            /* ignore */
          }
        }
        if (Notification.permission !== "granted") {
          if (!cancelled) setHandoffHint(true);
          return;
        }
      }

      const reg = await navigator.serviceWorker.ready;
      const worker = reg.active;
      if (!worker) {
        if (!cancelled) setHandoffHint(true);
        return;
      }
      worker.postMessage({
        type: "REAPER_OPEN_IN_PWA",
        href: `${url.pathname}${url.search}${url.hash}`,
      });
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Cold start from OS toast (openWindow appended ?reaper_notif=).
  useEffect(() => {
    if (!ready) return;
    try {
      const url = new URL(window.location.href);
      const id = url.searchParams.get(REAPER_NOTIF_PARAM);
      if (!id) return;
      url.searchParams.delete(REAPER_NOTIF_PARAM);
      window.history.replaceState(
        {},
        "",
        `${url.pathname}${url.search}${url.hash}`,
      );
      markOsNotificationRead(id);
    } catch {
      /* ignore */
    }
  }, [ready, markOsNotificationRead]);

  // Fallback path: Notification API click (no service worker show).
  useEffect(() => {
    const onOsClick = (ev: Event) => {
      const detail = (ev as CustomEvent<{ notificationId?: string }>).detail;
      markOsNotificationRead(detail?.notificationId);
    };
    window.addEventListener(OS_NOTIFICATION_CLICK_EVENT, onOsClick);
    return () =>
      window.removeEventListener(OS_NOTIFICATION_CLICK_EVENT, onOsClick);
  }, [markOsNotificationRead]);

  useEffect(() => {
    const launchQueue = (
      window as Window & {
        launchQueue?: {
          setConsumer: (
            callback: (params: { targetURL?: string }) => void,
          ) => void;
        };
      }
    ).launchQueue;
    if (!launchQueue?.setConsumer) return;

    launchQueue.setConsumer((params) => {
      const target = params.targetURL;
      if (!target) return;
      try {
        const url = new URL(target, window.location.origin);
        const id = url.searchParams.get(REAPER_NOTIF_PARAM);
        if (id) markOsNotificationRead(id);
      } catch {
        /* ignore */
      }
      navigateLaunchTarget(target, router);
    });
  }, [router, markOsNotificationRead]);

  useEffect(() => {
    if (isStandaloneDisplay()) return;

    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      deferredPrompt.current = e as BeforeInstallPromptEvent;
      setCanInstall(true);
      if (!readDismissed()) setShowHint(true);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    return () =>
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
  }, []);

  const install = useCallback(async () => {
    const ev = deferredPrompt.current;
    if (!ev?.prompt) return false;
    await ev.prompt();
    try {
      await ev.userChoice;
    } catch {
      /* ignore */
    }
    deferredPrompt.current = null;
    setCanInstall(false);
    setShowHint(false);
    clearDismissed();
    return true;
  }, []);

  const showInstallPrompt = useCallback(() => {
    clearDismissed();
    if (deferredPrompt.current) {
      setCanInstall(true);
      setShowHint(true);
    }
  }, []);

  const value = useMemo(
    () => ({ isInstalled, canInstall, install, showInstallPrompt }),
    [isInstalled, canInstall, install, showInstallPrompt],
  );

  function dismiss() {
    setShowHint(false);
    writeDismissed();
  }

  return (
    <PwaInstallContext.Provider value={value}>
      {children}
      {handoffHint && !isInstalled ? (
        <div className="pointer-events-none fixed bottom-4 left-4 right-4 z-[80] flex justify-center sm:left-auto sm:right-4 sm:justify-end">
          <div className="pointer-events-auto flex max-w-md items-start gap-3 rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] p-3 shadow-lg">
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium text-[var(--text)]">Open in Reaper</p>
              <p className="mt-0.5 text-[var(--text-muted)]">
                {typeof Notification !== "undefined" &&
                Notification.permission === "granted"
                  ? "Tap the “Open in Reaper” notification to launch the installed app. This tab stays open either way."
                  : "Open the installed Reaper app from your taskbar or Start menu to view this link. Allow notifications to hand off automatically next time."}
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setHandoffHint(false)}
            >
              Dismiss
            </Button>
          </div>
        </div>
      ) : null}
      {showHint && canInstall && !isInstalled ? (
        <div className="pointer-events-none fixed bottom-4 left-4 right-4 z-[80] flex justify-center sm:left-auto sm:right-4 sm:justify-end">
          <div className="pointer-events-auto flex max-w-md items-start gap-3 rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] p-3 shadow-lg">
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium text-[var(--text)]">
                Install the Reaper app
              </p>
              <p className="mt-0.5 text-[var(--text-muted)]">
                Open Reaper from your desktop like a regular app — faster launch,
                its own window, always one click away.
              </p>
            </div>
            <div className="flex shrink-0 flex-col gap-1.5">
              <Button
                type="button"
                variant="primary"
                onClick={() => void install()}
              >
                Install
              </Button>
              <Button type="button" variant="ghost" onClick={dismiss}>
                Not now
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </PwaInstallContext.Provider>
  );
}
