"use client";

import { useCallback, useLayoutEffect, useState } from "react";

export type ScheduleProjectTimelineMutePrefs = {
  /** When true, gray out schedule columns outside each project's start/end. */
  showTimelineMute: boolean;
};

export const DEFAULT_SCHEDULE_PROJECT_TIMELINE_MUTE_PREFS: ScheduleProjectTimelineMutePrefs =
  {
    showTimelineMute: false,
  };

/** Dispatched after prefs are written so other mounts can re-read. */
export const SCHEDULE_PROJECT_TIMELINE_MUTE_PREFS_EVENT =
  "reaper-schedule-project-timeline-mute-prefs";

function storageKey(profileId: string, projectId: string) {
  return `reaper-schedule-project-timeline-mute:${profileId}:${projectId}`;
}

function isBool(value: unknown): value is boolean {
  return value === true || value === false;
}

export function readScheduleProjectTimelineMutePrefs(
  profileId: string | null | undefined,
  projectId: string | null | undefined,
): ScheduleProjectTimelineMutePrefs {
  if (!profileId || !projectId || typeof window === "undefined") {
    return { ...DEFAULT_SCHEDULE_PROJECT_TIMELINE_MUTE_PREFS };
  }
  try {
    const raw = localStorage.getItem(storageKey(profileId, projectId));
    if (!raw) {
      return { ...DEFAULT_SCHEDULE_PROJECT_TIMELINE_MUTE_PREFS };
    }
    const parsed = JSON.parse(raw) as Partial<ScheduleProjectTimelineMutePrefs>;
    return {
      showTimelineMute: isBool(parsed.showTimelineMute)
        ? parsed.showTimelineMute
        : DEFAULT_SCHEDULE_PROJECT_TIMELINE_MUTE_PREFS.showTimelineMute,
    };
  } catch {
    return { ...DEFAULT_SCHEDULE_PROJECT_TIMELINE_MUTE_PREFS };
  }
}

export function writeScheduleProjectTimelineMutePrefs(
  profileId: string | null | undefined,
  projectId: string | null | undefined,
  prefs: ScheduleProjectTimelineMutePrefs,
): void {
  if (!profileId || !projectId || typeof window === "undefined") return;
  try {
    localStorage.setItem(
      storageKey(profileId, projectId),
      JSON.stringify(prefs),
    );
    window.dispatchEvent(new Event(SCHEDULE_PROJECT_TIMELINE_MUTE_PREFS_EVENT));
  } catch {
    /* ignore quota / private mode */
  }
}

/**
 * Live prefs for schedule project-timeline mute — restores last view per
 * user + project filter (same localStorage pattern as task list view prefs).
 * `projectId` may be `"all"` when the schedule is not filtered to one project.
 */
export function useScheduleProjectTimelineMutePrefs(
  profileId: string | null | undefined,
  projectId: string | null | undefined,
) {
  const [prefs, setPrefsState] = useState<ScheduleProjectTimelineMutePrefs>(
    () => readScheduleProjectTimelineMutePrefs(profileId, projectId),
  );

  useLayoutEffect(() => {
    setPrefsState(readScheduleProjectTimelineMutePrefs(profileId, projectId));

    function sync() {
      setPrefsState(readScheduleProjectTimelineMutePrefs(profileId, projectId));
    }
    window.addEventListener(SCHEDULE_PROJECT_TIMELINE_MUTE_PREFS_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(
        SCHEDULE_PROJECT_TIMELINE_MUTE_PREFS_EVENT,
        sync,
      );
      window.removeEventListener("storage", sync);
    };
  }, [profileId, projectId]);

  const setPrefs = useCallback(
    (
      next:
        | ScheduleProjectTimelineMutePrefs
        | ((
            prev: ScheduleProjectTimelineMutePrefs,
          ) => ScheduleProjectTimelineMutePrefs),
    ) => {
      setPrefsState((prev) => {
        const resolved = typeof next === "function" ? next(prev) : next;
        writeScheduleProjectTimelineMutePrefs(profileId, projectId, resolved);
        return resolved;
      });
    },
    [profileId, projectId],
  );

  return { prefs, setPrefs };
}
