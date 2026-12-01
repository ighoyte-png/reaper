import type { LucideIcon } from "lucide-react";
import {
  CalendarDays,
  CircleDollarSign,
  FolderKanban,
  Globe,
  Puzzle,
  Share2,
  SlidersHorizontal,
  Smile,
  User,
  Users,
  Wrench,
} from "lucide-react";
import { isAdmin } from "@/lib/auth/roles";
import type { Profile } from "@/lib/types";

export type SettingsNavTab =
  | "account"
  | "members"
  | "preferences"
  | "project-defaults"
  | "currency"
  | "client-portal"
  | "custom-emojis"
  | "sharing"
  | "holidays"
  | "advanced"
  | "integrations";

export type SettingsNavTabItem = {
  id: SettingsNavTab;
  label: string;
  icon: LucideIcon;
};

const SETTINGS_TAB_META: Record<
  SettingsNavTab,
  { label: string; icon: LucideIcon }
> = {
  account: { label: "Account", icon: User },
  preferences: { label: "Preferences", icon: SlidersHorizontal },
  members: { label: "Members", icon: Users },
  "project-defaults": { label: "Project Defaults", icon: FolderKanban },
  currency: { label: "Currency Settings", icon: CircleDollarSign },
  "client-portal": { label: "Client Portal", icon: Globe },
  "custom-emojis": { label: "Custom Emojis", icon: Smile },
  sharing: { label: "Sharing", icon: Share2 },
  holidays: { label: "Holidays", icon: CalendarDays },
  advanced: { label: "Advanced", icon: Wrench },
  integrations: { label: "Integrations", icon: Puzzle },
};

function tabItem(id: SettingsNavTab): SettingsNavTabItem {
  const meta = SETTINGS_TAB_META[id];
  return { id, label: meta.label, icon: meta.icon };
}

export function settingsNavTabs(options: {
  canManage: boolean;
  role: Profile["role"] | null | undefined;
  showAdvanced: boolean;
}): SettingsNavTabItem[] {
  const admin = isAdmin(options.role);
  const items: SettingsNavTabItem[] = [
    tabItem("account"),
    tabItem("preferences"),
  ];
  if (options.canManage) {
    items.push(tabItem("members"));
  }
  if (admin) {
    items.push(
      tabItem("project-defaults"),
      tabItem("currency"),
      tabItem("client-portal"),
    );
  }
  if (options.canManage) {
    items.push(tabItem("custom-emojis"));
  }
  if (admin) {
    items.push(tabItem("sharing"), tabItem("holidays"));
  }
  if (options.showAdvanced) {
    items.push(tabItem("advanced"));
  }
  items.push(tabItem("integrations"));
  return items;
}

/** Active/hover row classes matching Projects client nav buttons. */
export function settingsNavRowClass(active: boolean) {
  return active
    ? "flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors bg-[var(--bg-elevated)] font-medium text-[var(--text)]"
    : "flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors text-[var(--text-muted)] hover:bg-[var(--row-hover)] hover:text-[var(--text)]";
}
