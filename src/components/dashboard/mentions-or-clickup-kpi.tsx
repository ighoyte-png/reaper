"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { HeartPulse, MessageSquare, type LucideIcon } from "lucide-react";
import type { ClickUpSyncHealth } from "@/addons/clickup/health";
import { panelClass } from "@/components/ui/panel";
import { useAppHref } from "@/lib/hooks/use-app-href";
import { cn } from "@/lib/cn";

function statusLabel(status: ClickUpSyncHealth["status"]) {
  switch (status) {
    case "ok":
      return "Healthy";
    case "degraded":
      return "Degraded";
    case "down":
      return "Down";
    default:
      return "Off";
  }
}

function statusCardClass(status: ClickUpSyncHealth["status"]) {
  switch (status) {
    case "ok":
      return "!border-0 bg-[var(--status-healthy)]/20";
    case "degraded":
      return "!border-0 bg-[var(--status-near)]/25";
    case "down":
      return "!border-0 bg-[var(--status-over)]/20";
    default:
      return undefined;
  }
}

function statusTextClass(status: ClickUpSyncHealth["status"]) {
  switch (status) {
    case "ok":
      return "text-[var(--status-healthy)]";
    case "degraded":
      return "text-[var(--status-near)]";
    case "down":
      return "text-[var(--status-over)]";
    default:
      return "text-[var(--text-muted)]";
  }
}

function KpiShell({
  title,
  icon: Icon,
  children,
  className,
  href,
}: {
  title: string;
  icon: LucideIcon;
  children: ReactNode;
  className?: string;
  href?: string;
}) {
  const body = (
    <>
      <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
        <Icon size={12} strokeWidth={1.75} className="shrink-0" aria-hidden />
        {title}
      </h3>
      <div className="space-y-2">{children}</div>
    </>
  );

  const shellClass = cn(
    panelClass({ padded: false, className: "p-3" }),
    href && "transition-colors hover:bg-[var(--row-hover)]",
    className,
  );

  if (href) {
    return (
      <Link href={href} className={cn(shellClass, "block")}>
        {body}
      </Link>
    );
  }

  return <section className={shellClass}>{body}</section>;
}

function NewMentionsKpi({ unreadCount }: { unreadCount: number }) {
  return (
    <KpiShell
      title="New Mentions"
      icon={MessageSquare}
      className={
        unreadCount > 0 ? "!border-0 bg-[var(--status-attention-wash)]" : undefined
      }
    >
      <div
        className={cn(
          "text-sm font-semibold tabular-nums",
          unreadCount > 0 && "text-[var(--status-attention)]",
        )}
      >
        {`${unreadCount} to review`}
      </div>
    </KpiShell>
  );
}

/**
 * Admin KPI slot: ClickUp Sync Health when two-way sync is on; otherwise New Mentions.
 * Non-admins always see New Mentions.
 */
export function MentionsOrClickUpKpi({
  unreadCount,
  isAdmin,
}: {
  unreadCount: number;
  isAdmin: boolean;
}) {
  const appHref = useAppHref();
  const [health, setHealth] = useState<ClickUpSyncHealth | null>(null);
  const [ready, setReady] = useState(!isAdmin);

  useEffect(() => {
    if (!isAdmin) {
      setHealth(null);
      setReady(true);
      return;
    }

    let cancelled = false;
    setReady(false);

    void (async () => {
      try {
        const res = await fetch("/api/addons/clickup/health");
        const json = (await res.json().catch(() => ({}))) as {
          health?: ClickUpSyncHealth;
        };
        if (cancelled) return;
        if (!res.ok) {
          setHealth(null);
          return;
        }
        setHealth(json.health ?? null);
      } catch {
        if (!cancelled) setHealth(null);
      } finally {
        if (!cancelled) setReady(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  const clickupActive =
    Boolean(health?.addonEnabled) &&
    Boolean(health?.webhookEnabled) &&
    health?.status !== "off";

  if (!isAdmin || !ready || !health || !clickupActive) {
    return <NewMentionsKpi unreadCount={unreadCount} />;
  }

  return (
    <KpiShell
      title="ClickUp Sync Health"
      icon={HeartPulse}
      href={appHref("/integrations/clickup")}
      className={statusCardClass(health.status)}
    >
      <div
        className={cn(
          "text-sm font-semibold tabular-nums",
          statusTextClass(health.status),
        )}
      >
        {statusLabel(health.status)}
      </div>
      {health.statusReason ? (
        <p className="line-clamp-2 text-[11px] leading-snug text-[var(--text-muted)]">
          {health.statusReason}
        </p>
      ) : null}
    </KpiShell>
  );
}
