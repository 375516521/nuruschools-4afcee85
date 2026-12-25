import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  Check,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { AppShell, useSession } from "@/components/AppShell";
import { AutopilotNav } from "@/components/AutopilotNav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import {
  generateTimetableRepair,
  type TimetableLesson,
  type TriggerType,
} from "@/lib/autopilot";

export const Route = createFileRoute("/_authenticated/autopilot_/timetable-healer")({
  component: TimetableHealerPage,
});

const SAMPLE_TEACHERS = [
  { id: "t1", name: "Mr. Otieno" },
  { id: "t2", name: "Ms. Wanjiku" },
  { id: "t3", name: "Mr. Kamau" },
  { id: "t4", name: "Mrs. Akinyi" },
  { id: "t5", name: "Mr. Kiprop" },
];

const SAMPLE_LESSONS: TimetableLesson[] = [
  { id: "l1", streamName: "Grade 7 East", day: 1, period: 1, subjectName: "Mathematics", teacherId: "t1", teacherName: "Mr. Otieno" },
  { id: "l2", streamName: "Grade 7 East", day: 1, period: 2, subjectName: "Science", teacherId: "t2", teacherName: "Ms. Wanjiku", isDouble: true },
  { id: "l3", streamName: "Grade 7 East", day: 1, period: 3, subjectName: "English", teacherId: "t3", teacherName: "Mr. Kamau" },
  { id: "l4", streamName: "Grade 8 West", day: 1, period: 1, subjectName: "Kiswahili", teacherId: "t4", teacherName: "Mrs. Akinyi" },
  { id: "l5", streamName: "Grade 8 West", day: 1, period: 2, subjectName: "Mathematics", teacherId: "t1", teacherName: "Mr. Otieno" },
  { id: "l6", streamName: "Grade 8 West", day: 1, period: 5, subjectName: "Games & Clubs", teacherId: "t5", teacherName: "Mr. Kiprop", protected: true },
];

function TimetableHealerPage() {
  const { data: session } = useSession();
  const schoolId = (session?.profile as { school_id?: string } | null)?.school_id ?? null;

  const [trigger, setTrigger] = useState<TriggerType>("teacher_absence");
  const [absentTeacherId, setAbsentTeacherId] = useState("t1");
  const [variantSeed, setVariantSeed] = useState(0);
  const [proposalActive, setProposalActive] = useState(false);

  const { data: teacherList } = useQuery({
    queryKey: ["ap-healer-teachers", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("teachers")
        .select("id, full_name")
        .eq("school_id", schoolId!)
        .order("full_name");
      if (!data || data.length === 0) return SAMPLE_TEACHERS;
      return data.map((t) => ({ id: t.id, name: t.full_name || "Teacher" }));
    },
  });

  const teachers = teacherList && teacherList.length > 0 ? teacherList : SAMPLE_TEACHERS;
  const effectiveAbsentId =
    teachers.some((t) => t.id === absentTeacherId) ? absentTeacherId : teachers[0]?.id ?? "t1";

  const repair = useMemo(
    () =>
      generateTimetableRepair({
        lessons: SAMPLE_LESSONS,
        absentTeacherId: effectiveAbsentId,
        teachers: SAMPLE_TEACHERS,
        trigger,
        variantSeed,
      }),
    [effectiveAbsentId, trigger, variantSeed],
  );

  const approveMut = useMutation({
    mutationFn: async () => {
      if (!schoolId || !session?.user?.id) throw new Error("Missing school session.");
      const { error } = await supabase.from("timetable_repairs" as any).insert({
        school_id: schoolId,
        trigger_type: trigger,
        absent_teacher_id:
          trigger === "teacher_absence" && /^[0-9a-f-]{36}$/i.test(effectiveAbsentId)
            ? effectiveAbsentId
            : null,
        changes: repair.changes,
        status: "approved",
        approved_by: session.user.id,
      });
      if (error) throw new Error(error.message);

      await supabase.from("autopilot_audit_log" as any).insert({
        school_id: schoolId,
        event: "timetable_repair_approved",
        problem_detected: `Trigger: ${trigger.replace("_", " ")}`,
        action_taken: repair.proofText,
        result: "Repair saved and approved",
        user_id: session.user.id,
      });
    },
    onSuccess: () => {
      toast.success("Timetable repair approved and logged.");
      setProposalActive(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <AppShell
      title="Timetable Healer"
      subtitle="Zero double-bookings · Protected games & clubs · Respects HOI lesson loads"
    >
      <AutopilotNav />

      <section className="rounded-2xl border border-border bg-card p-5 space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">Disruption mode</p>
            <Select value={trigger} onValueChange={(v) => setTrigger(v as TriggerType)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="teacher_absence">Teacher Absence</SelectItem>
                <SelectItem value="room_unavailable">Room Unavailable</SelectItem>
                <SelectItem value="exam_week">Exam Week Mode</SelectItem>
                <SelectItem value="games_day">Games Day</SelectItem>
                <SelectItem value="public_holiday">Public Holiday</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {trigger === "teacher_absence" ? (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">Select absent teacher</p>
              <Select value={effectiveAbsentId} onValueChange={setAbsentTeacherId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {teachers.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}

          <div className="flex items-end">
            <Button
              className="w-full"
              onClick={() => {
                setProposalActive(true);
                setVariantSeed(0);
              }}
            >
              <Sparkles className="size-4" />
              {trigger === "teacher_absence" ? "Simulate Teacher Absence" : "Rebuild Affected Day"}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
          <ShieldCheck className="size-4 text-primary" />
          <span>{repair.proofText}</span>
        </div>
      </section>

      {/* BEFORE vs AFTER */}
      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-border bg-card p-5">
          <h2 className="font-display font-semibold text-foreground">BEFORE</h2>
          <div className="mt-3 space-y-2">
            {SAMPLE_LESSONS.map((l) => (
              <div
                key={l.id}
                className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-sm"
              >
                <div>
                  <p className="font-medium text-foreground">
                    P{l.period} · {l.streamName} — {l.subjectName}
                  </p>
                  <p className="text-xs text-muted-foreground">{l.teacherName}</p>
                </div>
                {l.protected ? <Badge variant="secondary">Protected</Badge> : null}
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-2xl border border-primary/40 bg-card p-5">
          <h2 className="font-display font-semibold text-foreground">
            AFTER (Proposed Repair)
          </h2>
          <div className="mt-3 space-y-2">
            {repair.afterLessons.map((l) => {
              const changed = repair.changes.find((c) => c.lessonId === l.id);
              return (
                <div
                  key={l.id}
                  className={
                    changed
                      ? "rounded-lg border border-primary/50 bg-primary/5 px-3 py-2 text-sm"
                      : "rounded-lg border border-border px-3 py-2 text-sm"
                  }
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium text-foreground">
                      P{l.period} · {l.streamName} — {l.subjectName}
                    </p>
                    {changed ? (
                      <Badge variant={changed.action === "protected" ? "secondary" : "default"}>
                        {changed.action}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {l.teacherName}
                    {changed ? ` — ${changed.note}` : ""}
                  </p>
                </div>
              );
            })}
          </div>

          {proposalActive ? (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button disabled={approveMut.isPending} onClick={() => approveMut.mutate()}>
                <Check className="size-4" /> Approve Repair
              </Button>
              <Button
                variant="outline"
                onClick={() => setVariantSeed((s) => s + 1)}
              >
                <RefreshCw className="size-4" /> Try Another Option
              </Button>
              <Button variant="ghost" onClick={() => setProposalActive(false)}>
                <X className="size-4" /> Reject
              </Button>
            </div>
          ) : null}
        </section>
      </div>
    </AppShell>
  );
}
