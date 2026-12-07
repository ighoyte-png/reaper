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
      // Prefer navigating an existing PWA window when a shared link is opened.
      client_mode: ["navigate-existing", "auto"],
    },
    // Chromium link capturing: open in-scope URLs in the installed PWA.
    capture_links: "existing-client-navigate",
    handle_links: "preferred",
    url_handlers: [{ origin }],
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
