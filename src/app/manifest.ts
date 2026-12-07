import type { MetadataRoute } from "next";

function pwaOrigin(): string {
  const raw = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (raw) {
    try {
      return new URL(raw).origin;
    } catch {
      /* fall through */
    }
  }
  return "https://app.reaperpm.com";
}

export default function manifest(): MetadataRoute.Manifest {
  const origin = pwaOrigin();

  return {
    id: "/",
    name: "Reaper",
    short_name: "Reaper",
    description: "Project Management That Doesn't Get in Your Way.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#111111",
    theme_color: "#111111",
    launch_handler: {
      // Reuse the open PWA window. Do not fall back to "auto" — on desktop
      // Chrome that means navigate-new and spawns a second app window.
      client_mode: ["focus-existing", "navigate-existing"],
    },
    // Used by getInstalledRelatedApps() so browser tabs can detect install
    // and hand deep links to the PWA via the service worker (like notifications).
    related_applications: [
      {
        platform: "webapp",
        url: `${origin}/manifest.webmanifest`,
      },
    ],
    prefer_related_applications: false,
    icons: [
      {
        src: "/pwa-icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/pwa-icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/pwa-icons/maskable-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  } as MetadataRoute.Manifest;
}
