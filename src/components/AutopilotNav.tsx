import { Link, useRouterState } from "@tanstack/react-router";
import {
  Activity,
  CalendarCog,
  Clock,
  FlaskConical,
  HeartPulse,
  Scale,
  Settings,
  Wallet,
} from "lucide-react";
import { cn } from "@/lib/utils";

const ITEMS = [
  { to: "/autopilot", label: "Command Centre", icon: Activity, exact: true },
  { to: "/autopilot/brief", label: "Morning Brief", icon: Clock },
  { to: "/autopilot/timetable-healer", label: "Timetable Healer", icon: CalendarCog },
  { to: "/autopilot/fee-rescue", label: "Fee Rescue", icon: Wallet },
  { to: "/autopilot/early-warning", label: "Early Warning", icon: HeartPulse },
  { to: "/autopilot/workload", label: "Workload", icon: Scale },
  { to: "/autopilot/simulator", label: "Digital Twin", icon: FlaskConical },
  { to: "/autopilot/settings", label: "Settings & Audit", icon: Settings },
] as const;

export function AutopilotNav() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  return (
    <div className="mb-5 -mx-1 overflow-x-auto pb-1">
      <div className="flex min-w-max items-center gap-1.5 px-1">
        {ITEMS.map((item) => {
          const active = item.exact
            ? pathname === item.to
            : pathname.startsWith(item.to);
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors",
                active
                  ? "border-primary bg-primary text-primary-foreground shadow-sm"
                  : "border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <Icon className="size-3.5" />
              {item.label}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
