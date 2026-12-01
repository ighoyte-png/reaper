"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import {
  BarChart3,
  Building2,
  Check,
  ChevronDown,
  LogOut,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sun,
} from "lucide-react";
import { HoverPrefetchLink } from "@/components/nav/hover-prefetch-link";
import { primaryNavLinks } from "@/components/nav/nav-links";
import { PlatformAdminNavLink } from "@/components/nav/platform-admin-link";
import { ProjectsClientNav } from "@/components/nav/projects-client-nav";
import { reportNavLinks } from "@/components/nav/report-nav-links";
import {
  settingsNavRowClass,
  settingsNavTabs,
} from "@/components/nav/settings-nav-tabs";
import { PersonAvatar } from "@/components/people/person-avatar";
import { useTheme } from "@/components/theme/theme-provider";
import { ExpandPanel } from "@/components/ui/expand-panel";
import { cn } from "@/lib/cn";
import { isAdmin } from "@/lib/auth/roles";
import { useData } from "@/lib/data/store";
import { isUnreadBulletin } from "@/lib/domain/bulletins";
import { personAvatarColor } from "@/lib/domain/people";
import { useAppHref } from "@/lib/hooks/use-app-href";
import { stripWorkspacePrefix } from "@/lib/paths";
import {
  patchUserViewPrefs,
  useLiveUserViewPrefs,
} from "@/lib/user-view-prefs";
import { useViewAs } from "@/lib/view-as";

function sideLinkClass(active: boolean, collapsed: boolean) {
  return cn(
    "flex w-full cursor-pointer items-center rounded-md text-sm transition-colors",
    collapsed ? "justify-center px-0 py-2.5" : "gap-2.5 px-2.5 py-2",
    active
      ? "bg-[var(--bg-elevated)] font-medium text-[var(--text)]"
      : "text-[var(--text-muted)] hover:bg-[var(--row-hover)] hover:text-[var(--text)]",
  );
}

function menuItemClass(active?: boolean) {
  return cn(
    "flex w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors",
    active
      ? "bg-[var(--bg-elevated)] text-[var(--text)]"
      : "text-[var(--text)] hover:bg-[var(--row-hover)]",
  );
}

type AccordionKey = "projects" | "reports" | "settings";

function AppSidebarInner() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { logout, state, myPerson, profile, switchWorkspace, mode } =
    useData();
  const { theme, toggleTheme } = useTheme();
  const appHref = useAppHref();
  const pathForNav = stripWorkspacePrefix(pathname, state.organization.slug);
  const settingsTab = searchParams.get("tab") ?? "account";
  const {
    effectivePersonId,
    effectiveCanManage,
    clearViewAs,
    viewAsPersonId,
  } = useViewAs();
  const prefs = useLiveUserViewPrefs(profile?.id);
  const collapsed = prefs.navSidebarCollapsed;
  const [openSection, setOpenSection] = useState<AccordionKey | null>(null);
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);

  const isMemberContractor = Boolean(
    myPerson?.is_contractor && !effectiveCanManage,
  );
  const links = primaryNavLinks.filter((l) => {
    if (isMemberContractor && l.contractorMemberHidden) return false;
    if (l.memberOnly) return !effectiveCanManage;
    return effectiveCanManage || !l.manageOnly;
  });

  const showSettings = !viewAsPersonId;
  const settingsActive =
    pathForNav === "/settings" || pathForNav.startsWith("/settings/");
  const projectsActive =
    pathForNav === "/projects" || pathForNav.startsWith("/projects/");
  const reportsActive =
    pathForNav === "/reports" || pathForNav.startsWith("/reports/");

  const accountName =
    myPerson?.name?.trim() ||
    profile?.full_name?.trim() ||
    profile?.email?.trim() ||
    "";
  const workspaceName = state.organization.name?.trim() || "Workspace";
  const accountTitle = myPerson?.role_title?.trim() || "";
  const accountRole = profile?.role
    ? profile.role.charAt(0).toUpperCase() + profile.role.slice(1)
    : "";
  const identitySubtitle = [accountTitle, accountRole]
    .filter(Boolean)
    .join(" · ");

  const mentionPersonId = effectivePersonId ?? myPerson?.id ?? null;
  const manageWithoutPerson = effectiveCanManage && !mentionPersonId;
  const unreadMentions = useMemo(() => {
    if (!mentionPersonId) return new Set<string>();
    return new Set(
      (state.unread_mentions ?? [])
        .filter((r) => r.person_id === mentionPersonId && !r.read_at)
        .map((r) => {
          if (r.comment_id) return `comment:${r.comment_id}`;
          if (r.task_id) return `task:${r.task_id}`;
          if (r.assignment_id) return `assignment:${r.assignment_id}`;
          return "";
        })
        .filter(Boolean),
    );
  }, [mentionPersonId, state.unread_mentions]);
  const unreadBulletins = useMemo(
    () => new Set(state.unread_bulletin_ids ?? []),
    [state.unread_bulletin_ids],
  );
  const hasDashboardDot = useMemo(() => {
    if (mentionPersonId && unreadMentions.size > 0) return true;
    if (!mentionPersonId && !manageWithoutPerson) return false;
    return state.bulletins.some((b) =>
      isUnreadBulletin(
        b,
        mentionPersonId,
        profile?.id ?? null,
        unreadBulletins,
        {
          manageWithoutPerson,
          pods: state.pods,
          podMembers: state.pod_members,
        },
      ),
    );
  }, [
    mentionPersonId,
    manageWithoutPerson,
    state.bulletins,
    state.pods,
    state.pod_members,
    unreadMentions,
    unreadBulletins,
    profile?.id,
  ]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/platform/me");
        if (!res.ok) return;
        const body = (await res.json()) as { isPlatformAdmin?: boolean };
        if (!cancelled) setIsPlatformAdmin(Boolean(body.isPlatformAdmin));
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const showAdvancedTab =
    isAdmin(profile?.role) ||
    isPlatformAdmin ||
    (mode === "demo" && state.profiles.length > 1);

  const settingsTabs = useMemo(
    () =>
      settingsNavTabs({
        canManage: effectiveCanManage,
        role: profile?.role,
        showAdvanced: showAdvancedTab,
      }),
    [effectiveCanManage, profile?.role, showAdvancedTab],
  );

  // Auto-open the accordion for the current section when expanded.
  useEffect(() => {
    if (collapsed) {
      setOpenSection(null);
      return;
    }
    if (projectsActive) setOpenSection("projects");
    else if (reportsActive && effectiveCanManage) setOpenSection("reports");
    else if (settingsActive && showSettings) setOpenSection("settings");
  }, [
    collapsed,
    projectsActive,
    reportsActive,
    settingsActive,
    effectiveCanManage,
    showSettings,
  ]);

  function toggleCollapsed() {
    if (!profile?.id) return;
    patchUserViewPrefs(profile.id, {
      navSidebarCollapsed: !collapsed,
    });
  }

  function toggleSection(key: AccordionKey) {
    if (collapsed) return;
    setOpenSection((prev) => (prev === key ? null : key));
  }

  async function signOut() {
    clearViewAs();
    await logout();
    router.push("/login");
  }

  function renderLeafLink(link: (typeof links)[number]) {
    const fullHref = appHref(link.href);
    const active =
      pathForNav === link.href || pathForNav.startsWith(`${link.href}/`);
    const showDot = link.href === "/dashboard" && hasDashboardDot;
    const Icon = link.icon;
    return (
      <HoverPrefetchLink
        key={link.href}
        href={fullHref}
        title={collapsed ? link.label : undefined}
        className={sideLinkClass(active, collapsed)}
      >
        <Icon size={16} strokeWidth={1.75} className="shrink-0" />
        {!collapsed ? (
          <>
            <span className="min-w-0 flex-1 truncate">{link.label}</span>
            {showDot ? (
              <span
                className="h-2 w-2 shrink-0 rounded-full bg-[var(--status-attention)]"
                aria-label="New dashboard notifications"
              />
            ) : null}
          </>
        ) : showDot ? (
          <span
            className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[var(--status-attention)]"
            aria-label="New dashboard notifications"
          />
        ) : null}
      </HoverPrefetchLink>
    );
  }

  return (
    <aside
      className={cn(
        "hidden h-full shrink-0 flex-col border-r border-[var(--border)] bg-[var(--sidebar)] md:flex",
        "transition-[width] duration-200 ease-out motion-reduce:transition-none",
        collapsed ? "w-[3.25rem]" : "w-64",
      )}
      aria-label="Sidebar"
    >
      <div className="flex shrink-0 items-center justify-end border-b border-[var(--border)] p-1.5">
        <button
          type="button"
          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--row-hover)] hover:text-[var(--text)]"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          onClick={toggleCollapsed}
        >
          {collapsed ? (
            <PanelLeftOpen size={16} strokeWidth={1.75} />
          ) : (
            <PanelLeftClose size={16} strokeWidth={1.75} />
          )}
        </button>
      </div>

      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-x-hidden",
          openSection === "projects" && !collapsed
            ? "overflow-hidden"
            : "overflow-y-auto",
        )}
      >
        <nav
          className={cn(
            "flex flex-col gap-0.5 p-1.5",
            openSection === "projects" && !collapsed && "min-h-0 flex-1",
          )}
          aria-label="Main"
        >
          {links.map((link) => {
            if (link.href === "/projects") {
              const Icon = link.icon;
              if (collapsed) {
                return (
                  <HoverPrefetchLink
                    key={link.href}
                    href={appHref("/projects")}
                    title="Projects"
                    className={cn(
                      sideLinkClass(projectsActive, true),
                      "relative",
                    )}
                  >
                    <Icon size={16} strokeWidth={1.75} />
                  </HoverPrefetchLink>
                );
              }
              return (
                <div
                  key={link.href}
                  className={cn(
                    openSection === "projects" &&
                      "flex min-h-[12rem] flex-1 flex-col",
                  )}
                >
                  <button
                    type="button"
                    className={cn(sideLinkClass(projectsActive, false), "shrink-0")}
                    aria-expanded={openSection === "projects"}
                    onClick={() => toggleSection("projects")}
                  >
                    <Icon size={16} strokeWidth={1.75} className="shrink-0" />
                    <span className="min-w-0 flex-1 truncate text-left">
                      Projects
                    </span>
                    <ChevronDown
                      size={14}
                      strokeWidth={1.75}
                      className={cn(
                        "shrink-0 text-[var(--text-muted)] transition-transform duration-200 ease-out",
                        openSection === "projects" ? "rotate-0" : "-rotate-90",
                      )}
                    />
                  </button>
                  <ExpandPanel
                    open={openSection === "projects"}
                    className={
                      openSection === "projects"
                        ? "min-h-0 flex-1"
                        : undefined
                    }
                  >
                    <div className="flex min-h-0 flex-1 flex-col pb-1 pl-3">
                      <ProjectsClientNav includeFavorites={false} />
                    </div>
                  </ExpandPanel>
                </div>
              );
            }

            if (link.href === "/reports") {
              const Icon = link.icon;
              if (collapsed) {
                return (
                  <HoverPrefetchLink
                    key={link.href}
                    href={appHref("/reports")}
                    title="Reports"
                    className={sideLinkClass(reportsActive, true)}
                  >
                    <Icon size={16} strokeWidth={1.75} />
                  </HoverPrefetchLink>
                );
              }
              return (
                <div key={link.href}>
                  <button
                    type="button"
                    className={sideLinkClass(reportsActive, false)}
                    aria-expanded={openSection === "reports"}
                    onClick={() => toggleSection("reports")}
                  >
                    <Icon size={16} strokeWidth={1.75} className="shrink-0" />
                    <span className="min-w-0 flex-1 truncate text-left">
                      Reports
                    </span>
                    <ChevronDown
                      size={14}
                      strokeWidth={1.75}
                      className={cn(
                        "shrink-0 text-[var(--text-muted)] transition-transform duration-200 ease-out",
                        openSection === "reports" ? "rotate-0" : "-rotate-90",
                      )}
                    />
                  </button>
                  <ExpandPanel open={openSection === "reports"}>
                    <div className="space-y-0.5 pb-1 pl-3">
                      <HoverPrefetchLink
                        href={appHref("/reports")}
                        className={sideLinkClass(
                          pathForNav === "/reports",
                          false,
                        )}
                      >
                        <BarChart3
                          size={15}
                          strokeWidth={1.75}
                          className="shrink-0"
                        />
                        <span className="min-w-0 flex-1 truncate">Overview</span>
                      </HoverPrefetchLink>
                      {reportNavLinks.map((r) => {
                        const RIcon = r.icon;
                        const active =
                          pathForNav === r.path ||
                          pathForNav.startsWith(`${r.path}/`);
                        return (
                          <HoverPrefetchLink
                            key={r.path}
                            href={appHref(r.path)}
                            className={sideLinkClass(active, false)}
                          >
                            <RIcon
                              size={15}
                              strokeWidth={1.75}
                              className="shrink-0"
                            />
                            <span className="min-w-0 flex-1 truncate">
                              {r.title}
                            </span>
                          </HoverPrefetchLink>
                        );
                      })}
                    </div>
                  </ExpandPanel>
                </div>
              );
            }

            return (
              <div key={link.href} className="relative">
                {renderLeafLink(link)}
              </div>
            );
          })}
        </nav>

        {accountName ? (
          <div className="mt-auto shrink-0 border-t border-[var(--border)]">
            {!collapsed ? (
              <div className="flex items-start gap-3 px-3 py-3">
                <PersonAvatar
                  avatarUrl={myPerson?.avatar_url}
                  avatarAttachmentId={myPerson?.avatar_attachment_id}
                  name={accountName}
                  size="sm"
                  personId={myPerson?.id}
                  color={myPerson ? personAvatarColor(myPerson) : null}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold leading-tight text-[var(--text)]">
                    {accountName}
                  </p>
                  {identitySubtitle ? (
                    <p className="mt-0.5 truncate text-xs text-[var(--text-muted)]">
                      {identitySubtitle}
                    </p>
                  ) : null}
                  {state.memberships.length > 1 ? (
                    <div className="mt-2 space-y-0.5">
                      {state.memberships.map((m) => {
                        const active =
                          m.organization_id === state.organization.id;
                        return (
                          <button
                            key={m.organization_id}
                            type="button"
                            className={cn(
                              "flex w-full cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs",
                              active
                                ? "bg-[var(--bg-elevated)] font-medium text-[var(--text)]"
                                : "text-[var(--text-muted)] hover:bg-[var(--row-hover)] hover:text-[var(--text)]",
                            )}
                            onClick={() => {
                              if (active) return;
                              void switchWorkspace(m.org.slug, {
                                preservePath: true,
                              });
                            }}
                          >
                            <Building2
                              size={12}
                              strokeWidth={1.75}
                              className="shrink-0 opacity-70"
                            />
                            <span className="min-w-0 flex-1 truncate">
                              {m.org.name}
                            </span>
                            {active ? (
                              <Check
                                size={12}
                                strokeWidth={2}
                                className="shrink-0"
                              />
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="mt-1 flex items-center gap-1 truncate text-[11px] text-[var(--text-muted)]">
                      <Building2
                        size={11}
                        strokeWidth={1.75}
                        className="shrink-0 opacity-70"
                      />
                      <span className="truncate">{workspaceName}</span>
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex justify-center py-2">
                <PersonAvatar
                  avatarUrl={myPerson?.avatar_url}
                  avatarAttachmentId={myPerson?.avatar_attachment_id}
                  name={accountName}
                  size="team"
                  personId={myPerson?.id}
                  color={myPerson ? personAvatarColor(myPerson) : null}
                />
              </div>
            )}

            <div className={cn("space-y-0.5 p-1.5", !collapsed && "pt-0")}>
              {showSettings ? (
                collapsed ? (
                  <HoverPrefetchLink
                    href={appHref("/settings")}
                    title="Settings"
                    className={sideLinkClass(settingsActive, true)}
                  >
                    <Settings size={16} strokeWidth={1.75} />
                  </HoverPrefetchLink>
                ) : (
                  <div>
                    <button
                      type="button"
                      className={menuItemClass(settingsActive)}
                      aria-expanded={openSection === "settings"}
                      onClick={() => toggleSection("settings")}
                    >
                      <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--bg-elevated)] text-[var(--text-muted)]">
                        <Settings size={14} strokeWidth={1.75} />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-left text-sm font-medium">
                        Settings
                      </span>
                      <ChevronDown
                        size={14}
                        strokeWidth={1.75}
                        className={cn(
                          "shrink-0 text-[var(--text-muted)] transition-transform duration-200 ease-out",
                          openSection === "settings"
                            ? "rotate-0"
                            : "-rotate-90",
                        )}
                      />
                    </button>
                    <ExpandPanel open={openSection === "settings"}>
                      <div className="space-y-0.5 pb-1 pl-3">
                        {settingsTabs.map((tab) => {
                          const href = appHref(`/settings?tab=${tab.id}`);
                          const active =
                            settingsActive && settingsTab === tab.id;
                          const TabIcon = tab.icon;
                          return (
                            <Link
                              key={tab.id}
                              href={href}
                              className={settingsNavRowClass(active)}
                            >
                              <TabIcon
                                size={15}
                                strokeWidth={1.75}
                                className="shrink-0"
                              />
                              <span className="min-w-0 flex-1 truncate">
                                {tab.label}
                              </span>
                            </Link>
                          );
                        })}
                      </div>
                    </ExpandPanel>
                  </div>
                )
              ) : null}

              {!collapsed ? (
                <>
                  <button
                    type="button"
                    className={menuItemClass()}
                    onClick={() => toggleTheme()}
                  >
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--bg-elevated)] text-[var(--text-muted)]">
                      {theme === "dark" ? (
                        <Sun size={14} strokeWidth={1.75} />
                      ) : (
                        <Moon size={14} strokeWidth={1.75} />
                      )}
                    </span>
                    <span className="text-sm font-medium">Appearance</span>
                  </button>
                  <PlatformAdminNavLink variant="menu" />
                  <button
                    type="button"
                    className={cn(
                      menuItemClass(),
                      "text-[var(--text-muted)] hover:text-[var(--text)]",
                    )}
                    onClick={() => void signOut()}
                  >
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--bg-elevated)] text-[var(--text-muted)]">
                      <LogOut size={14} strokeWidth={1.75} />
                    </span>
                    <span className="text-sm font-medium">Sign out</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    title="Appearance"
                    className={sideLinkClass(false, true)}
                    onClick={() => toggleTheme()}
                  >
                    {theme === "dark" ? (
                      <Sun size={16} strokeWidth={1.75} />
                    ) : (
                      <Moon size={16} strokeWidth={1.75} />
                    )}
                  </button>
                  <button
                    type="button"
                    title="Sign out"
                    className={sideLinkClass(false, true)}
                    onClick={() => void signOut()}
                  >
                    <LogOut size={16} strokeWidth={1.75} />
                  </button>
                </>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </aside>
  );
}

export function AppSidebar() {
  return (
    <Suspense fallback={null}>
      <AppSidebarInner />
    </Suspense>
  );
}
