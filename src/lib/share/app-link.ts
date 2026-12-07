import { clientSiteOrigin } from "@/lib/share/token";

/** Absolute same-origin URL for an app path (workspace- or share-prefixed). */
export function absoluteAppUrl(path: string): string {
  const origin = clientSiteOrigin().replace(/\/$/, "");
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${origin}${normalized}`;
}

export type ShareAppLinkResult = "shared" | "copied" | "cancelled";

/**
 * Prefer the OS share sheet (helps open installed PWA / apps), else clipboard.
 * AbortError from the share sheet is treated as cancelled (no toast).
 */
export async function shareOrCopyAppLink(args: {
  url: string;
  title?: string;
  text?: string;
}): Promise<ShareAppLinkResult> {
  const { url, title, text } = args;
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await navigator.share({
        url,
        ...(title ? { title } : {}),
        ...(text ? { text } : {}),
      });
      return "shared";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return "cancelled";
      }
      // Fall through to clipboard (e.g. share unsupported for this payload).
    }
  }
  await navigator.clipboard.writeText(url);
  return "copied";
}
