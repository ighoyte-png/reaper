"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { FavoritesSidebar } from "@/components/nav/favorites-sidebar";
import { ProjectColorBar } from "@/components/ui/project-color-bar";
import { inputClass } from "@/components/ui/form";
import { cn } from "@/lib/cn";
import { useData } from "@/lib/data/store";
import { projectIdsForPerson } from "@/lib/domain/project-access";
import {
  sortClientsByName,
  sortProjectsByClientThenName,
} from "@/lib/domain/sorting";
import {
  resolveProjectBySlugs,
  useAppHref,
} from "@/lib/hooks/use-app-href";
import { useClickUpSyncedProjectIds } from "@/addons/clickup/use-synced-project-ids";
import { useUrlFilters } from "@/lib/hooks/use-url-filters";
import { stripWorkspacePrefix } from "@/lib/paths";
import { scrollIntoNearest } from "@/lib/scroll-into-nearest";
import { UNCATEGORIZED_CLIENT_SLUG } from "@/lib/slug";
import { useViewAs } from "@/lib/view-as";
import type { Client, Project, ProjectStatus } from "@/lib/types";

type ClientFilter = "all" | "none" | string;
type StatusFilter = ProjectStatus | "all" | "clickup";

const PROJECT_FILTER_DEFAULTS: {
  q: string;
  client: string;
  status: string;
  pm: string;
} = {
  q: "",
  client: "all",
  status: "active",
  pm: "all",
};

const VALID_STATUS = new Set<string>([
  "active",
  "on_hold",
  "completed",
  "archived",
  "all",
  "clickup",
]);

const PROJECT_DETAIL_PATH =
  /^\/projects\/([^/]+)\/([^/]+)(?:\/|$)/;

/** Active client filter while viewing a project hub route. */
function clientFilterFromProjectPath(
  pathForNav: string,
  clients: Client[],
  projects: Project[],
): ClientFilter | null {
  const match = pathForNav.match(PROJECT_DETAIL_PATH);
  if (!match) return null;
  const clientSlug = match[1];
  const projectSlug = match[2];
  const project = resolveProjectBySlugs(
    clients,
    projects,
    clientSlug,
    projectSlug,
  );
  if (project) return project.client_id ?? "none";
  if (clientSlug === UNCATEGORIZED_CLIENT_SLUG) return "none";
  return clients.find((c) => c.slug === clientSlug)?.id ?? null;
}

function ClientNavButton({
  clientKey,
  active,
  onClick,
  label,
  count,
  color,
}: {
  clientKey: string;
  active: boolean;
  onClick: () => void;
  label: string;
  count: number;
  color?: string;
}) {
  return (
    <button
      type="button"
      data-client-nav={clientKey}
      onClick={onClick}
      className={cn(
        "flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors",
        active
          ? "bg-[var(--bg-elevated)] font-medium text-[var(--text)]"
          : "text-[var(--text-muted)] hover:bg-[var(--row-hover)] hover:text-[var(--text)]",
      )}
    >
      {color ? (
        <ProjectColorBar color={color} size="sm" />
      ) : (
        <ProjectColorBar color="var(--border)" size="sm" />
      )}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="text-[11px] tabular-nums text-[var(--text-muted)]">
        {count}
      </span>
    </button>
  );
}

function ProjectsClientNavInner({
  includeFavorites = true,
  className,
}: {
  includeFavorites?: boolean;
  className?: string;
}) {
  const {
    state,
    isPublicShare,
    myPerson,
  } = useData();
  const { syncedIds: clickupSyncedIds } = useClickUpSyncedProjectIds();
  const { effectivePersonId, showingAsManager } = useViewAs();
  const appHref = useAppHref();
  const router = useRouter();
  const pathname = usePathname();
  const pathForNav = stripWorkspacePrefix(pathname, state.organization.slug);
  const onProjectsList = pathForNav === "/projects";

  const { filters, setFilter, setFilters } = useUrlFilters(
    PROJECT_FILTER_DEFAULTS,
    { debounceMs: { q: 250 } },
  );
  const [offPageQuery, setOffPageQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (onProjectsList) setOffPageQuery("");
  }, [onProjectsList]);

  const query = onProjectsList ? filters.q : offPageQuery;
  const projectClientFilter = useMemo(
    () =>
      onProjectsList
        ? null
        : clientFilterFromProjectPath(
            pathForNav,
            state.clients,
            state.projects,
          ),
    [onProjectsList, pathForNav, state.clients, state.projects],
  );
  const clientFilter = (
    onProjectsList ? filters.client : (projectClientFilter ?? "all")
  ) as ClientFilter;
  const statusFilter = (
    onProjectsList && VALID_STATUS.has(filters.status)
      ? filters.status
      : "active"
  ) as StatusFilter;

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const root = rootRef.current;
      if (!root) return;
      // Skip hidden mounts (e.g. collapsed page rail while app sidebar is open).
      if (root.getClientRects().length === 0) return;
      const el = root.querySelector(
        `[data-client-nav="${CSS.escape(clientFilter)}"]`,
      );
      if (el instanceof HTMLElement) {
        scrollIntoNearest(el, { behavior: "smooth", block: "nearest" });
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [clientFilter, pathForNav]);

  const scopePersonId = effectivePersonId ?? myPerson?.id ?? null;

  const visibleProjects = useMemo(() => {
    if (showingAsManager || (isPublicShare && !scopePersonId)) {
      return state.projects;
    }
    if (!scopePersonId) return [];
    const ids = projectIdsForPerson(
      scopePersonId,
      state.assignments,
      state.tasks,
      state.project_members,
      state.projects,
    );
    return state.projects.filter((p) => ids.has(p.id));
  }, [
    showingAsManager,
    isPublicShare,
    scopePersonId,
    state.projects,
    state.assignments,
    state.tasks,
    state.project_members,
  ]);

  const statusScopedProjects = useMemo(() => {
    if (statusFilter === "all") return visibleProjects;
    if (statusFilter === "clickup") {
      return visibleProjects.filter((p) => clickupSyncedIds.has(p.id));
    }
    return visibleProjects.filter((p) => p.status === statusFilter);
  }, [visibleProjects, statusFilter, clickupSyncedIds]);

  useEffect(() => {
    if (!onProjectsList) return;
    const patch: Partial<typeof PROJECT_FILTER_DEFAULTS> = {};
    if (
      clientFilter !== "all" &&
      clientFilter !== "none" &&
      !state.clients.some((c) => c.id === clientFilter)
    ) {
      patch.client = "all";
    }
    if (!VALID_STATUS.has(filters.status)) {
      patch.status = "active";
    }
    if (Object.keys(patch).length) setFilters(patch);
  }, [
    onProjectsList,
    clientFilter,
    filters.status,
    state.clients,
    setFilters,
  ]);

  const projects = sortProjectsByClientThenName(
    statusScopedProjects,
    state.clients,
  );
  const clients = sortClientsByName(state.clients);
  const sidebarClients = useMemo(
    () => clients.filter((c) => (c.status ?? "active") !== "archived"),
    [clients],
  );

  const clientCounts = useMemo(() => {
    const counts = new Map<string | "none", number>();
    for (const p of projects) {
      const key = p.client_id ?? "none";
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [projects]);

  function pushProjectsFilters(next: {
    q?: string;
    client?: string;
  }) {
    const params = new URLSearchParams();
    const merged = {
      q: next.q ?? "",
      client: next.client ?? "all",
      status: "active",
      pm: "all",
    };
    for (const [k, v] of Object.entries(merged)) {
      if (
        v &&
        v !==
          PROJECT_FILTER_DEFAULTS[k as keyof typeof PROJECT_FILTER_DEFAULTS]
      ) {
        params.set(k, v);
      }
    }
    const qs = params.toString();
    router.push(qs ? `${appHref("/projects")}?${qs}` : appHref("/projects"));
  }

  function applyFilter(key: "q" | "client", value: string) {
    if (onProjectsList) {
      setFilter(key, value);
      return;
    }
    if (key === "q") {
      setOffPageQuery(value);
      return;
    }
    pushProjectsFilters({ client: value, q: offPageQuery });
  }

  useEffect(() => {
    if (onProjectsList || !offPageQuery.trim()) return;
    const id = window.setTimeout(() => {
      pushProjectsFilters({ q: offPageQuery });
    }, 250);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- navigate only when off-page query changes
  }, [offPageQuery, onProjectsList]);

  return (
    <div
      ref={rootRef}
      className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", className)}
    >
      <div className="shrink-0 border-b border-[var(--border)] p-2">
        <label className="relative block">
          <Search
            size={14}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(e) => applyFilter("q", e.target.value)}
            placeholder="Search…"
            className={cn(inputClass, "h-8 pl-8 text-sm")}
            aria-label="Search projects"
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {includeFavorites ? <FavoritesSidebar /> : null}
        <nav className="space-y-0.5 p-2" aria-label="Clients">
          <ClientNavButton
            clientKey="all"
            active={clientFilter === "all"}
            onClick={() => applyFilter("client", "all")}
            label="All clients"
            count={projects.length}
          />
          {sidebarClients.map((client) => (
            <ClientNavButton
              key={client.id}
              clientKey={client.id}
              active={clientFilter === client.id}
              onClick={() => applyFilter("client", client.id)}
              label={client.name}
              count={clientCounts.get(client.id) ?? 0}
              color={client.color}
            />
          ))}
          {(clientCounts.get("none") ?? 0) > 0 ||
          clientFilter === "none" ? (
            <ClientNavButton
              clientKey="none"
              active={clientFilter === "none"}
              onClick={() => applyFilter("client", "none")}
              label="No client"
              count={clientCounts.get("none") ?? 0}
            />
          ) : null}
        </nav>
      </div>
    </div>
  );
}

/** Client filter list + project search used by Projects page and app sidebar. */
export function ProjectsClientNav({
  includeFavorites = true,
  className,
}: {
  includeFavorites?: boolean;
  className?: string;
}) {
  return (
    <Suspense fallback={null}>
      <ProjectsClientNavInner
        includeFavorites={includeFavorites}
        className={className}
      />
    </Suspense>
  );
}
