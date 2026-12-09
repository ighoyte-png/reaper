"use client";

import { useCallback, useLayoutEffect, useState } from "react";

export type ScheduleTentativeCapacityPrefs = {
  /** When true, include tentative assignments in Schedule day/week capacity bars (view-only). */
  includeTentativeInCapacity: boolean;
};

export const DEFAULT_SCHEDULE_TENTATIVE_CAPACITY_PREFS: ScheduleTentativeCapacityPrefs =
  {
    includeTentativeInCapacity: false,
  };

/** Dispatched after prefs are written so other mounts can re-read. */
export const SCHEDULE_TENTATIVE_CAPACITY_PREFS_EVENT =
  "reaper-schedule-tentative-capacity-prefs";

function storageKey(profileId: string) {
  return `reaper-schedule-tentative-capacity:${profileId}`;
}

function isBool(value: unknown): value is boolean {
  return value === true || value === false;
}

export function readScheduleTentativeCapacityPrefs(
  profileId: string | null | undefined,
): ScheduleTentativeCapacityPrefs {
  if (!profileId || typeof window === "undefined") {
    return { ...DEFAULT_SCHEDULE_TENTATIVE_CAPACITY_PREFS };
  }
  try {
    const raw = localStorage.getItem(storageKey(profileId));
    if (!raw) {
      return { ...DEFAULT_SCHEDULE_TENTATIVE_CAPACITY_PREFS };
    }
    const parsed = JSON.parse(raw) as Partial<ScheduleTentativeCapacityPrefs>;
    return {
      includeTentativeInCapacity: isBool(parsed.includeTentativeInCapacity)
        ? parsed.includeTentativeInCapacity
        : DEFAULT_SCHEDULE_TENTATIVE_CAPACITY_PREFS.includeTentativeInCapacity,
    };
  } catch {
    return { ...DEFAULT_SCHEDULE_TENTATIVE_CAPACITY_PREFS };
  }
}

export function writeScheduleTentativeCapacityPrefs(
  profileId: string | null | undefined,
  prefs: ScheduleTentativeCapacityPrefs,
): void {
  if (!profileId || typeof window === "undefined") return;
  try {
    localStorage.setItem(storageKey(profileId), JSON.stringify(prefs));
    window.dispatchEvent(new Event(SCHEDULE_TENTATIVE_CAPACITY_PREFS_EVENT));
  } catch {
    /* ignore quota / private mode */
  }
}

/**
 * Live per-user prefs for including tentative assignments in Schedule day/week
 * capacity bars. View-only — never affects dashboards, reports, or budgets.
 */
export function useScheduleTentativeCapacityPrefs(
  profileId: string | null | undefined,
) {
  const [prefs, setPrefsState] = useState<ScheduleTentativeCapacityPrefs>(() =>
    readScheduleTentativeCapacityPrefs(profileId),
  );

  useLayoutEffect(() => {
    setPrefsState(readScheduleTentativeCapacityPrefs(profileId));

    function sync() {
      setPrefsState(readScheduleTentativeCapacityPrefs(profileId));
    }
    window.addEventListener(SCHEDULE_TENTATIVE_CAPACITY_PREFS_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(SCHEDULE_TENTATIVE_CAPACITY_PREFS_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [profileId]);

  const setPrefs = useCallback(
    (
      next:
        | ScheduleTentativeCapacityPrefs
        | ((
            prev: ScheduleTentativeCapacityPrefs,
          ) => ScheduleTentativeCapacityPrefs),
    ) => {
      setPrefsState((prev) => {
        const resolved = typeof next === "function" ? next(prev) : next;
        writeScheduleTentativeCapacityPrefs(profileId, resolved);
        return resolved;
      });
    },
    [profileId],
  );

  return { prefs, setPrefs };
}
