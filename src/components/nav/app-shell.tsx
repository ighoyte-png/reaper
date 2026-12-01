"use client";

import { useEffect, useState, lazy, Suspense } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AppNavbar } from "@/components/nav/app-navbar";
import { AppSidebar } from "@/components/nav/app-sidebar";
import { FavoritesBookmarksBar } from "@/components/nav/favorite-project-tabs";
import { MobileNavProvider } from "@/components/nav/mobile-nav";
import { ViewAsBanner } from "@/components/nav/view-as-banner";
import { SeatLimitBanner } from "@/components/nav/seat-limit-banner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { useData } from "@/lib/data/store";
import { useAppHref } from "@/lib/hooks/use-app-href";
import { loginPathWithNext, stripWorkspacePrefix } from "@/lib/paths";
import { useLiveUserViewPrefs } from "@/lib/user-view-prefs";
import { ViewAsProvider, useViewAs } from "@/lib/view-as";
import { NotificationPermissionBanner } from "@/components/notifications/notification-permission-banner";
import { NotificationCenter } from "@/components/notifications/notification-center";
import { fetchIsPlatformAdmin } from "@/components/nav/platform-admin-link";
import { UtilityNotificationsProvider } from "@/lib/utility-notifications";

const ClickUpOutboxPoller = lazy(() =>
  import("@/addons/clickup").then((m) => ({
    default: m.ClickUpOutboxPoller,
  })),
);

const InviteTeamWizard = lazy(() =>
  import("@/components/onboarding/invite-team-wizard").then((m) => ({
    default: m.InviteTeamWizard,
  })),
);

const WelcomeMemberWizard = lazy(() =>
  import("@/components/onboarding/welcome-member-wizard").then((m) => ({
    default: m.WelcomeMemberWizard,
  })),
);

function isSchedulePath(pathname: string, workspaceSlug: string): boolean {
  const path = stripWorkspacePrefix(pathname, workspaceSlug);
  return path === "/schedule" || path.startsWith("/schedule/");
}

/** Paths members cannot access — redirect here while Viewing As a member. */
function isManageOnlyPath(pathname: string, workspaceSlug: string): boolean {
  const path = stripWorkspacePrefix(pathname, workspaceSlug);
  // Members may open Tasks report as "My Tasks"; other reports stay manage-only.
  if (path === "/reports/tasks" || path.startsWith("/reports/tasks/")) {
    return false;
  }
  return (
    path === "/reports" ||
    path.startsWith("/reports/") ||
    path === "/clients" ||
    path.startsWith("/clients/") ||
    path === "/people" ||
    path.startsWith("/people/") ||
    path === "/templates" ||
    path.startsWith("/templates/")
  );
}

function isSettingsPath(pathname: string, workspaceSlug: string): boolean {
  const path = stripWorkspacePrefix(pathname, workspaceSlug);
  return path === "/settings" || path.startsWith("/settings/");
}

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <MobileNavProvider>
      <AppShellInner>{children}</AppShellInner>
    </MobileNavProvider>
  );
}

function AppShellInner({ children }: { children: React.ReactNode }) {
  const { ready, isAuthenticated, isPlatformOnly, state, logout, profile } =
    useData();
  const sidebarNav = useLiveUserViewPrefs(profile?.id).navLayout === "sidebar";
  const router = useRouter();
  const pathname = usePathname();
  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);

  useEffect(() => {
    if (!ready) return;
    if (!isAuthenticated && !pathname.startsWith("/login")) {
      const search =
        typeof window !== "undefined" ? window.location.search : "";
      router.replace(loginPathWithNext(`${pathname}${search}`));
    }
  }, [ready, isAuthenticated, pathname, router]);

  useEffect(() => {
    if (!ready || !isAuthenticated) return;
    if (isPlatformOnly) {
      router.replace("/admin");
    }
  }, [ready, isAuthenticated, isPlatformOnly, router]);

  useEffect(() => {
    if (!ready || !isAuthenticated || isPlatformOnly) return;
    let cancelled = false;
    void fetchIsPlatformAdmin().then((ok) => {
      if (!cancelled) setIsPlatformAdmin(ok);
    });
    return () => {
      cancelled = true;
    };
  }, [ready, isAuthenticated, isPlatformOnly]);

  if (!ready) {
    return (
      <div className="flex h-dvh items-center justify-center text-sm text-[var(--text-muted)]">
        Loading…
      </div>
    );
  }

  if (!isAuthenticated || isPlatformOnly) {
    return (
      <div className="flex h-dvh items-center justify-center text-sm text-[var(--text-muted)]">
        Redirecting…
      </div>
    );
  }

  const approval = state.organization.approval_status ?? "approved";
  // Platform operators may Enter a pending/rejected org to inspect it.
  if (
    !isPlatformAdmin &&
    (approval === "pending" || approval === "rejected")
  ) {
    const rejected = approval === "rejected";
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3 bg-[var(--page-bg)] p-6 text-center text-[var(--text)]">
        <h1 className="text-sm font-semibold">
          {rejected ? "Account not approved" : "Pending approval"}
        </h1>
        <p className="max-w-sm text-sm text-[var(--text-muted)]">
          {rejected
            ? state.organization.rejection_reason
              ? `${state.organization.name || "This workspace"} was not approved: ${state.organization.rejection_reason}`
              : `${state.organization.name || "This workspace"} was not approved by a platform administrator.`
            : `${state.organization.name || "This workspace"} is waiting for platform approval.`}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Link
            href="/pending-approval"
            className="rounded-md px-3 py-1.5 text-sm text-[var(--accent)] underline"
          >
            Details
          </Link>
          <Button
            variant="secondary"
            onClick={async () => {
              await logout();
              router.push("/login");
            }}
          >
            Sign out
          </Button>
        </div>
      </div>
    );
  }

  if (state.organization.disabled_at) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3 bg-[var(--page-bg)] p-6 text-center text-[var(--text)]">
        <h1 className="text-sm font-semibold">Workspace disabled</h1>
        <p className="max-w-sm text-sm text-[var(--text-muted)]">
          {state.organization.name || "This workspace"} has been disabled by a
          platform administrator.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {isPlatformAdmin ? (
            <Link
              href="/admin"
              className="rounded-md bg-[var(--accent)] px-3 py-1.5 text-sm text-[var(--accent-fg)]"
            >
              Open Platform
            </Link>
          ) : null}
          <Button
            variant="secondary"
            onClick={async () => {
              await logout();
              router.push("/login");
            }}
          >
            Sign out
          </Button>
        </div>
      </div>
    );
  }

  return (
    <ViewAsProvider>
      <UtilityNotificationsProvider>
        <div className="flex h-dvh flex-col overflow-hidden bg-[var(--page-bg)] text-[var(--text)]">
          <AppNavbar />
          <FavoritesBookmarksBar />
          <NotificationPermissionBanner />
          <SeatLimitBanner />
          <ViewAsBanner />
          <ViewAsRouteGuard />
          <div
            className={cn(
              "relative flex min-h-0 min-w-0 flex-1 overflow-hidden outline-none",
              sidebarNav ? "flex-row" : "flex-col",
            )}
          >
            {sidebarNav ? <AppSidebar /> : null}
            <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              {children}
              <NotificationCenter />
              <Suspense fallback={null}>
                <ClickUpOutboxPoller />
              </Suspense>
              <Suspense fallback={null}>
                <InviteTeamWizard />
              </Suspense>
              <Suspense fallback={null}>
                <WelcomeMemberWizard />
              </Suspense>
            </div>
          </div>
        </div>
      </UtilityNotificationsProvider>
    </ViewAsProvider>
  );
}

function ViewAsRouteGuard() {
  const pathname = usePathname();
  const router = useRouter();
  const { viewAsPersonId, effectiveCanManage } = useViewAs();
  const { state, myPerson } = useData();
  const appHref = useAppHref();

  const isMemberContractor = Boolean(
    myPerson?.is_contractor && !effectiveCanManage,
  );

  useEffect(() => {
    const slug = state.organization.slug;

    if (viewAsPersonId) {
      // Always keep Settings on the signed-in account — never the View As target.
      if (isSettingsPath(pathname, slug)) {
        router.replace(appHref("/dashboard"));
        return;
      }
      if (!effectiveCanManage && isManageOnlyPath(pathname, slug)) {
        router.replace(appHref("/dashboard"));
        return;
      }
    }

    if (isMemberContractor) {
      if (
        isSchedulePath(pathname, slug) ||
        isManageOnlyPath(pathname, slug)
      ) {
        router.replace(appHref("/dashboard"));
      }
    }
  }, [
    viewAsPersonId,
    effectiveCanManage,
    isMemberContractor,
    pathname,
    router,
    state.organization.slug,
    appHref,
  ]);

  return null;
}
