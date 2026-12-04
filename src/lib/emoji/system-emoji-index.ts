/** Cached GitHub-style shortcode index for native system emojis (CDN / emojibase). */

export type SystemEmojiEntry = {
  /** Shortcode without colons, e.g. `thumbsup`. */
  name: string;
  /** Native Unicode emoji character. */
  native: string;
  /** Extra search tokens (label words, tags). */
  tags: string[];
};

const EMOJIBASE_VERSION = "16.0.2";
const DATA_URL = `https://cdn.jsdelivr.net/npm/emojibase-data@${EMOJIBASE_VERSION}/en/data.json`;
const SHORTCODES_URL = `https://cdn.jsdelivr.net/npm/emojibase-data@${EMOJIBASE_VERSION}/en/shortcodes/github.json`;

const COMMON_SHORTCODES = [
  "thumbsup",
  "thumbsdown",
  "heart",
  "joy",
  "fire",
  "tada",
  "eyes",
  "wave",
  "smile",
  "thinking",
  "clap",
  "100",
] as const;

let cache: SystemEmojiEntry[] | null = null;
let loadPromise: Promise<SystemEmojiEntry[]> | null = null;
const listeners = new Set<() => void>();

export function subscribeSystemEmojiIndex(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyListeners() {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      /* ignore */
    }
  }
}

function asShortcodes(value: unknown): string[] {
  if (typeof value === "string" && value) return [value];
  if (Array.isArray(value)) {
    return value.filter((v): v is string => typeof v === "string" && v.length > 0);
  }
  return [];
}

async function fetchIndex(): Promise<SystemEmojiEntry[]> {
  const [dataRes, shortRes] = await Promise.all([
    fetch(DATA_URL),
    fetch(SHORTCODES_URL),
  ]);
  if (!dataRes.ok || !shortRes.ok) {
    throw new Error("Failed to load system emoji index");
  }
  const data = (await dataRes.json()) as Array<{
    hexcode?: string;
    emoji?: string;
    label?: string;
    tags?: string[];
    skins?: unknown;
  }>;
  const shortcodes = (await shortRes.json()) as Record<string, unknown>;

  const byName = new Map<string, SystemEmojiEntry>();
  for (const row of data) {
    const hex = row.hexcode;
    const native = typeof row.emoji === "string" ? row.emoji : "";
    if (!hex || !native) continue;
    // Prefer base glyphs; skip skin-tone variants as separate shortcodes.
    if (hex.includes("-1F3F")) continue;

    const names = asShortcodes(shortcodes[hex]);
    if (names.length === 0) continue;

    const tags = [
      ...(Array.isArray(row.tags) ? row.tags : []),
      ...(typeof row.label === "string" ? row.label.split(/\s+/) : []),
    ]
      .map((t) => t.toLowerCase())
      .filter(Boolean);

    for (const name of names) {
      const key = name.toLowerCase();
      if (byName.has(key)) continue;
      byName.set(key, { name: key, native, tags });
    }
  }

  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Returns cached entries (possibly empty while loading). Kicks off a fetch. */
export function getSystemEmojiIndex(): SystemEmojiEntry[] {
  if (cache) return cache;
  void ensureSystemEmojiIndex();
  return [];
}

/** Load (or reuse) the system emoji shortcode index. */
export function ensureSystemEmojiIndex(): Promise<SystemEmojiEntry[]> {
  if (cache) return Promise.resolve(cache);
  if (!loadPromise) {
    loadPromise = fetchIndex()
      .then((entries) => {
        cache = entries;
        notifyListeners();
        return entries;
      })
      .catch((err) => {
        loadPromise = null;
        throw err;
      });
  }
  return loadPromise;
}

/** Ranked shortcode matches for a query (without colons). */
export function searchSystemEmojis(
  query: string,
  limit = 8,
): SystemEmojiEntry[] {
  const all = getSystemEmojiIndex();
  if (all.length === 0) return [];
  const q = query.trim().toLowerCase().replace(/^:+|:+$/g, "");

  if (!q) {
    const byName = new Map(all.map((e) => [e.name, e]));
    const common: SystemEmojiEntry[] = [];
    for (const name of COMMON_SHORTCODES) {
      const hit = byName.get(name);
      if (hit) common.push(hit);
      if (common.length >= limit) return common;
    }
    for (const entry of all) {
      if (common.some((c) => c.name === entry.name)) continue;
      common.push(entry);
      if (common.length >= limit) break;
    }
    return common;
  }

  return all
    .map((entry) => {
      let score = 0;
      if (entry.name === q) score = 300;
      else if (entry.name.startsWith(q)) score = 200;
      else if (entry.name.includes(q)) score = 100;
      else if (entry.tags.some((t) => t === q || t.startsWith(q))) score = 50;
      else if (entry.tags.some((t) => t.includes(q))) score = 25;
      return { entry, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      return a.entry.name.localeCompare(b.entry.name);
    })
    .slice(0, limit)
    .map((x) => x.entry);
}
