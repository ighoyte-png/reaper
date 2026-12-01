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

export function settingsNavTabs(options: {
  canManage: boolean;
  role: Profile["role"] | null | undefined;
  showAdvanced: boolean;
}): { id: SettingsNavTab; label: string }[] {
  const admin = isAdmin(options.role);
  const items: { id: SettingsNavTab; label: string }[] = [
    { id: "account", label: "Account" },
    { id: "preferences", label: "Preferences" },
  ];
  if (options.canManage) {
    items.push({ id: "members", label: "Members" });
  }
  if (admin) {
    items.push(
      { id: "project-defaults", label: "Project Defaults" },
      { id: "currency", label: "Currency Settings" },
      { id: "client-portal", label: "Client Portal" },
    );
  }
  if (options.canManage) {
    items.push({ id: "custom-emojis", label: "Custom Emojis" });
  }
  if (admin) {
    items.push(
      { id: "sharing", label: "Sharing" },
      { id: "holidays", label: "Holidays" },
    );
  }
  if (options.showAdvanced) {
    items.push({ id: "advanced", label: "Advanced" });
  }
  items.push({ id: "integrations", label: "Integrations" });
  return items;
}
