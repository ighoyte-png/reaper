"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  addMonths,
  eachDayOfInterval,
  endOfMonth,
  endOfWeek,
  format,
  isSameMonth,
  parseISO,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import { toDateKey } from "@/lib/domain/dates";
import { inputClass } from "@/components/ui/form";

type Props = {
  value: string;
  onChange: (next: string) => void;
  min?: string;
  max?: string;
  disabled?: boolean;
  className?: string;
  /** Shown at the bottom of the open calendar popover only. */
  pickerFooter?: ReactNode;
};

/**
 * Compact date field with a custom month popover (so we can attach a footer
 * note). Falls back to typing a yyyy-mm-dd value in the text field.
 */
export function DatePickerField({
  value,
  onChange,
  min,
  max,
  disabled,
  className,
  pickerFooter,
}: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  const selected = value ? parseISO(value) : null;
  const [viewMonth, setViewMonth] = useState(() =>
    startOfMonth(selected ?? new Date()),
  );

  // Depend on the date string (not a fresh Date object) so parent re-renders
  // do not snap the visible month back while the user is navigating.
  useEffect(() => {
    if (!open) return;
    setViewMonth(startOfMonth(value ? parseISO(value) : new Date()));
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const days = useMemo(() => {
    const start = startOfWeek(startOfMonth(viewMonth), { weekStartsOn: 1 });
    const end = endOfWeek(endOfMonth(viewMonth), { weekStartsOn: 1 });
    return eachDayOfInterval({ start, end });
  }, [viewMonth]);

  function isOutOfBounds(key: string) {
    if (min && key < min) return true;
    if (max && key > max) return true;
    return false;
  }

  return (
    <div ref={rootRef} className="relative">
      <input
        type="text"
        inputMode="numeric"
        placeholder="YYYY-MM-DD"
        disabled={disabled}
        className={cn(inputClass, "cursor-pointer", className)}
        value={value}
        aria-expanded={open}
        aria-controls={listId}
        onChange={(e) => {
          const next = e.target.value.trim();
          if (/^\d{4}-\d{2}-\d{2}$/.test(next) && !isOutOfBounds(next)) {
            onChange(next);
          } else if (next === "") {
            onChange("");
          }
        }}
        onClick={() => {
          if (!disabled) setOpen(true);
        }}
        onFocus={() => {
          if (!disabled) setOpen(true);
        }}
        readOnly
      />
      {open && !disabled ? (
        <div
          id={listId}
          role="dialog"
          aria-label="Choose date"
          className="absolute left-0 z-50 mt-1 w-[17.5rem] rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--bg)] p-2 shadow-lg"
        >
          <div className="mb-2 flex items-center justify-between gap-1">
            <button
              type="button"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--row-hover)] hover:text-[var(--text)]"
              aria-label="Previous month"
              onClick={() => setViewMonth((m) => addMonths(m, -1))}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="text-sm font-medium tabular-nums">
              {format(viewMonth, "MMM yyyy")}
            </div>
            <button
              type="button"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--row-hover)] hover:text-[var(--text)]"
              aria-label="Next month"
              onClick={() => setViewMonth((m) => addMonths(m, 1))}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <div className="mb-1 grid grid-cols-7 gap-0.5 text-center text-[10px] font-medium text-[var(--text-muted)]">
            {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => (
              <div key={d} className="py-0.5">
                {d}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-0.5">
            {days.map((day) => {
              const key = toDateKey(day);
              const inMonth = isSameMonth(day, viewMonth);
              const blocked = isOutOfBounds(key);
              const isSelected = value === key;
              return (
                <button
                  key={key}
                  type="button"
                  disabled={blocked}
                  className={cn(
                    "h-8 rounded-md text-xs tabular-nums",
                    !inMonth && "opacity-35",
                    blocked && "cursor-not-allowed opacity-30",
                    !blocked &&
                      !isSelected &&
                      "hover:bg-[var(--row-hover)] text-[var(--text)]",
                    isSelected &&
                      "bg-[var(--accent)] font-medium text-[var(--accent-fg)]",
                  )}
                  onClick={() => {
                    if (blocked) return;
                    onChange(key);
                    setOpen(false);
                  }}
                >
                  {format(day, "d")}
                </button>
              );
            })}
          </div>
          {pickerFooter ? (
            <div className="mt-2 border-t border-[var(--border)] pt-2 text-[11px] leading-snug text-[var(--text-muted)]">
              {pickerFooter}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
