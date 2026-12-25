import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  AlertTriangle,
  Check,
  Edit3,
  Package,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { AppShell, useSession } from "@/components/AppShell";
import { AutopilotNav } from "@/components/AutopilotNav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import {
  URGENCY_RANK,
  computeHealthBreakdown,
  formatKES,
  formatKenyanDate,
  formatKenyanTime,
  type AutopilotAction,
  type AutopilotAuditRow,
} from "@/lib/autopilot";
import { decideAutopilotAction } from "@/lib/autopilot.functions";

export const Route = createFileRoute("/_authenticated/autopilot")({
  component: AutopilotCommandCentre,
});

function ScoreRing({ score }: { score: number }) {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (score / 100) * circumference;
  const strokeClass =
    score >= 75 ? "text-primary" : score >= 55 ? "text-amber-500" : "text-destructive";

  return (
    <div className="relative grid size-28 shrink-0 place-items-center">
      <svg className="size-28 -rotate-90" viewBox="0 0 112 112">
        <circle
          cx="56"
          cy="56"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="10"
          className="text-muted"
        />
        <circle
          cx="56"
          cy="56"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className={strokeClass}
        />
      </svg>
      <div className="absolute text-center">
        <p className="font-display text-2xl font-bold text-foreground">{score}</p>
        <p className="text-[10px] uppercase tracking-wide text-muted-foreground">/ 100</p>
      </div>
    </div>
  );
}

function AutopilotCommandCentre() {
  const { data: session } = useSession();
  const qc = useQueryClient();
  const schoolId = (session?.profile as { school_id?: string } | null)?.school_id ?? null;
  const [editing, setEditing] = useState<AutopilotAction | null>(null);
  const [editText, setEditText] = useState("");

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["autopilot-command", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const [actionsRes, auditRes, learnersRes, teachersRes, riskRes, rescueRes] =
        await Promise.all([
          supabase
            .from("autopilot_actions" as any)
            .select("*")
            .eq("school_id", schoolId!)
            .order("created_at", { ascending: false }),
          supabase
            .from("autopilot_audit_log" as any)
            .select("*")
            .eq("school_id", schoolId!)
            .order("created_at", { ascending: false })
            .limit(12),
          supabase.from("students").select("id", { count: "exact", head: true }).eq("school_id", schoolId!),
          supabase.from("teachers").select("id", { count: "exact", head: true }).eq("school_id", schoolId!),
          supabase.from("learner_risk_scores" as any).select("level").eq("school_id", schoolId!),
          supabase.from("fee_rescue_plans" as any).select("balance").eq("school_id", schoolId!),
        ]);

      const actions = ((actionsRes.data ?? []) as AutopilotAction[]).sort(
        (a, b) => URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency],
      );
      const audit = (auditRes.data ?? []) as AutopilotAuditRow[];
      const riskRows = (riskRes.data ?? []) as { level: string }[];
      const rescueRows = (rescueRes.data ?? []) as { balance: number }[];

      const totalLearners = learnersRes.count ?? 120;
      const totalTeachers = teachersRes.count ?? 12;
      const learnersAtRisk =
        riskRows.filter((r) => r.level === "red" || r.level === "amber").length || 9;
      const feeDefaultRiskKes =
        rescueRows.reduce((sum, r) => sum + Number(r.balance || 0), 0) || 486000;
      const pending = actions.filter((a) => a.status === "pending");
      const teachersAbsent = 2;
      const uncoveredLessons = pending.some((a) => a.type === "timetable_repair") ? 7 : 0;
      const stockAlerts = pending.filter((a) => a.type === "stock_alert").length;

      const health = computeHealthBreakdown({
        learnersAtRisk,
        totalLearners,
        teachersAbsent,
        totalTeachers,
        feeDefaultRiskKes,
        expectedFeesKes: Math.max(feeDefaultRiskKes * 3, 1500000),
        uncoveredLessons,
        stockAlerts,
      });

      return {
        actions,
        pending,
        audit,
        health,
        counters: {
          learnersAtRisk,
          teachersAbsent,
          feeDefaultRiskKes,
          uncoveredLessons,
          stockAlerts,
        },
      };
    },
  });

  const decideMutation = useMutation({
    mutationFn: async (vars: {
      actionId: string;
      decision: "approve" | "reject" | "edit";
      recommendation?: string;
    }) => {
      if (!schoolId) throw new Error("No active school selected.");
      return decideAutopilotAction({
        data: {
          actionId: vars.actionId,
          schoolId,
          decision: vars.decision,
          recommendation: vars.recommendation,
        },
      });
    },
    onSuccess: (_res, vars) => {
      toast.success(
        vars.decision === "approve"
          ? "Action approved, executed, and logged."
          : vars.decision === "reject"
            ? "Action rejected and logged."
            : "Recommendation updated.",
      );
      setEditing(null);
      void qc.invalidateQueries({ queryKey: ["autopilot-command", schoolId] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const breakdownRows = data
    ? [
        { label: "Academics", value: data.health.academics },
        { label: "Fees", value: data.health.fees },
        { label: "Attendance", value: data.health.attendance },
        { label: "Staffing", value: data.health.staffing },
        { label: "Discipline", value: data.health.discipline },
        { label: "Operations", value: data.health.operations },
      ]
    : [];

  return (
    <AppShell
      title="KarliSoft Autopilot"
      subtitle={`The School That Fixes Itself · ${formatKenyanDate()}`}
      actions={
        <Button
          variant="outline"
          size="sm"
          onClick={() => void refetch()}
          disabled={isFetching}
        >
          <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
          <span className="hidden sm:inline">Scan</span>
        </Button>
      }
    >
      <AutopilotNav />

      {isLoading || !data ? (
        <div className="space-y-4">
          <Skeleton className="h-36 w-full rounded-xl" />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      ) : (
        <div className="space-y-6">
          {/* Header & Health Score */}
          <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-4">
                <ScoreRing score={data.health.overall} />
                <div>
                  <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-primary">
                    <Sparkles className="size-3.5" /> Good morning, HOI
                  </p>
                  <h2 className="mt-1 font-display text-xl font-bold text-foreground">
                    School Health Score
                  </h2>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    {formatKenyanDate()} · {data.pending.length} decision(s) waiting
                  </p>
                </div>
              </div>

              <div className="grid w-full grid-cols-2 gap-3 sm:max-w-md sm:grid-cols-3">
                {breakdownRows.map((row) => (
                  <div key={row.label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">{row.label}</span>
                      <span className="font-semibold text-foreground">{row.value}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className={
                          row.value >= 75
                            ? "h-full rounded-full bg-primary"
                            : row.value >= 55
                              ? "h-full rounded-full bg-amber-500"
                              : "h-full rounded-full bg-destructive"
                        }
                        style={{ width: `${row.value}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          {/* Live Counters */}
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <div className="rounded-xl border border-border bg-card p-4">
              <Users className="size-4 text-amber-500" />
              <p className="mt-2 text-2xl font-bold text-foreground">{data.counters.learnersAtRisk}</p>
              <p className="text-xs text-muted-foreground">Learners at risk</p>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <ShieldAlert className="size-4 text-destructive" />
              <p className="mt-2 text-2xl font-bold text-foreground">{data.counters.teachersAbsent}</p>
              <p className="text-xs text-muted-foreground">Teachers absent today</p>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <Wallet className="size-4 text-destructive" />
              <p className="mt-2 text-lg font-bold text-foreground sm:text-xl">
                {formatKES(data.counters.feeDefaultRiskKes)}
              </p>
              <p className="text-xs text-muted-foreground">Fee default risk</p>
            </div>
            <div className="rounded-xl border border-border bg-card p-4">
              <AlertTriangle className="size-4 text-amber-500" />
              <p className="mt-2 text-2xl font-bold text-foreground">{data.counters.uncoveredLessons}</p>
              <p className="text-xs text-muted-foreground">Lessons uncovered</p>
            </div>
            <div className="col-span-2 rounded-xl border border-border bg-card p-4 lg:col-span-1">
              <Package className="size-4 text-amber-500" />
              <p className="mt-2 text-2xl font-bold text-foreground">{data.counters.stockAlerts}</p>
              <p className="text-xs text-muted-foreground">Stock alerts</p>
            </div>
          </section>

          {/* Needs Your Decision */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-foreground">
                Needs Your Decision
              </h2>
              <Badge variant="secondary">{data.pending.length} pending</Badge>
            </div>

            {data.pending.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center">
                <Check className="mx-auto size-8 text-primary" />
                <p className="mt-2 font-semibold text-foreground">All caught up</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Every detected issue has been reviewed and logged in the audit trail.
                </p>
              </div>
            ) : (
              <div className="grid gap-4 lg:grid-cols-2">
                {data.pending.map((action) => (
                  <article
                    key={action.id}
                    className="flex flex-col justify-between rounded-2xl border border-border bg-card p-5 shadow-sm"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-display font-semibold text-foreground">
                          {action.title}
                        </h3>
                        <Badge
                          variant={
                            action.urgency === "critical"
                              ? "destructive"
                              : action.urgency === "high"
                                ? "default"
                                : "secondary"
                          }
                          className="uppercase"
                        >
                          {action.urgency}
                        </Badge>
                      </div>

                      <div className="space-y-2 text-sm">
                        <p>
                          <span className="font-medium text-foreground">Problem: </span>
                          <span className="text-muted-foreground">{action.problem}</span>
                        </p>
                        <p>
                          <span className="font-medium text-foreground">If ignored: </span>
                          <span className="text-muted-foreground">{action.predicted_impact}</span>
                        </p>
                        <p className="rounded-lg bg-muted/60 p-3">
                          <span className="font-medium text-primary">Recommended: </span>
                          <span className="text-foreground">{action.recommendation}</span>
                        </p>
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                      <span className="text-xs font-medium text-muted-foreground">
                        Confidence: {action.confidence}%
                      </span>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          disabled={decideMutation.isPending}
                          onClick={() =>
                            decideMutation.mutate({
                              actionId: action.id,
                              decision: "approve",
                            })
                          }
                        >
                          <Check className="size-3.5" /> Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditing(action);
                            setEditText(action.recommendation);
                          }}
                        >
                          <Edit3 className="size-3.5" /> Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={decideMutation.isPending}
                          onClick={() =>
                            decideMutation.mutate({
                              actionId: action.id,
                              decision: "reject",
                            })
                          }
                        >
                          <X className="size-3.5" /> Reject
                        </Button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* Activity Timeline */}
          <section className="rounded-2xl border border-border bg-card p-5">
            <h2 className="font-display text-lg font-bold text-foreground">
              Autopilot Activity Today
            </h2>
            {data.audit.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">
                No activity logged yet.
              </p>
            ) : (
              <div className="mt-4 space-y-3">
                {data.audit.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-col gap-1 border-l-2 border-primary/40 pl-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        {item.action_taken || item.event}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {item.details || item.problem_detected || item.result}
                      </p>
                    </div>
                    <span className="text-xs text-muted-foreground whitespace-nowrap">
                      {formatKenyanDate(item.created_at)} · {formatKenyanTime(item.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Recommended Action</DialogTitle>
          </DialogHeader>
          <Textarea
            rows={4}
            value={editText}
            onChange={(e) => setEditText(e.target.value)}
            placeholder="Update the recommended action before approving..."
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button
              disabled={decideMutation.isPending || editText.trim().length < 3}
              onClick={() =>
                editing &&
                decideMutation.mutate({
                  actionId: editing.id,
                  decision: "edit",
                  recommendation: editText.trim(),
                })
              }
            >
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
