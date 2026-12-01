"use client";

import { cn } from "@/lib/cn";
import {
  settingsNavRowClass,
  type SettingsNavTabItem,
  type SettingsNavTab,
} from "@/components/nav/settings-nav-tabs";

/** Projects-aside-styled settings section list (page rail). */
export function SettingsSideNav({
  tabs,
  activeTab,
  onSelect,
  className,
}: {
  tabs: SettingsNavTabItem[];
  activeTab: SettingsNavTab;
  onSelect: (tab: SettingsNavTab) => void;
  className?: string;
}) {
  return (
    <nav
      className={cn("min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2", className)}
      aria-label="Settings sections"
    >
      {tabs.map((item) => {
        const Icon = item.icon;
        const active = activeTab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            className={settingsNavRowClass(active)}
            aria-current={active ? "page" : undefined}
            onClick={() => onSelect(item.id)}
          >
            <Icon size={15} strokeWidth={1.75} className="shrink-0" />
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

/** Compact horizontal settings tabs for phone. */
export function SettingsMobileNav({
  tabs,
  activeTab,
  onSelect,
  className,
}: {
  tabs: SettingsNavTabItem[];
  activeTab: SettingsNavTab;
  onSelect: (tab: SettingsNavTab) => void;
  className?: string;
}) {
  return (
    <nav
      className={cn(
        "flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--border)] pb-2 md:hidden",
        className,
      )}
      aria-label="Settings sections"
    >
      {tabs.map((item) => {
        const Icon = item.icon;
        const active = activeTab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            className={cn(
              "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm whitespace-nowrap transition-colors",
              active
                ? "bg-[var(--bg-elevated)] font-medium text-[var(--text)]"
                : "text-[var(--text-muted)] hover:bg-[var(--row-hover)] hover:text-[var(--text)]",
            )}
            aria-current={active ? "page" : undefined}
            onClick={() => onSelect(item.id)}
          >
            <Icon size={14} strokeWidth={1.75} className="shrink-0" />
            {item.label}
          </button>
        );
      })}
    </nav>
  );
}
