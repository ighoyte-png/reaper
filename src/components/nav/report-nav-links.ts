import type { LucideIcon } from "lucide-react";
import {
  CalendarRange,
  ClipboardList,
  Gauge,
  LineChart,
} from "lucide-react";

/** Landing sections on /reports — used by reports page cards and sidebar accordion. */
export const reportNavLinks: {
  path: string;
  title: string;
  description: string;
  cta: string;
  icon: LucideIcon;
}[] = [
  {
    path: "/reports/utilization",
    title: "All People Utilization",
    description:
      "Utilization Percentage for All People Combined (Unless Disabled from Utilization Reporting)",
    cta: "Team Utilization vs Capacity by Week",
    icon: Gauge,
  },
  {
    path: "/reports/tasks",
    title: "All Project Tasks",
    description:
      "Overdue Tasks, Tasks Missing a Due Date, and Recently Completed Tasks.",
    cta: "Overdue, No Due Date, and Recently Completed Work",
    icon: ClipboardList,
  },
  {
    path: "/reports/timelines",
    title: "All Project Timelines",
    description: "Progress for Projects with a Defined Start and End Date",
    cta: "Overall Progress for Projects with Fixed Timelines",
    icon: CalendarRange,
  },
  {
    path: "/reports/budgets",
    title: "All Active Project Budgets",
    description:
      "Scheduled Hours and Contractor Expenses Tracked Against Project Budgets",
    cta: "Scheduled Hours and Contractor Expenses Tracked Against Project Budgets",
    icon: LineChart,
  },
];
