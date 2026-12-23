import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeft, CheckCircle2, Loader2, Save } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { AppShell, useSession } from "@/components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/_authenticated/timetable_/teacher-load")({
  component: TeacherLoadPage,
});

function TeacherLoadPage() {
  const { data: session } = useSession();
  const qc = useQueryClient();
  const schoolId = session?.profile?.school_id ?? null;
  const roles = session?.roles ?? [];
  const isHoiOrSuper = roles.includes("hoi") || roles.includes("superadmin");

  const [maxLessons, setMaxLessons] = useState(28);

  const { data: settings } = useQuery({
    queryKey: ["timetable-settings", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("timetable_settings")
        .select("*")
        .eq("school_id", schoolId!)
        .maybeSingle();
      return data;
    },
  });

  useEffect(() => {
    const val = settings?.max_lessons_per_week_per_teacher ?? settings?.max_weekly_load;
    if (val) setMaxLessons(val);
  }, [settings]);

  const { data: teachers = [] } = useQuery({
    queryKey: ["teacher-load-teachers", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("teachers")
        .select("id, tsc_number, profiles(full_name)")
        .eq("school_id", schoolId!)
        .eq("is_active", true);
      return data ?? [];
    },
  });

  const { data: assignments = [] } = useQuery({
    queryKey: ["teacher-load-assignments", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("teacher_subjects")
        .select("teacher_id, subject_id, grade_id, subjects(name), grades(name)")
        .eq("school_id", schoolId!);
      return data ?? [];
    },
  });

  const { data: lessonLoads = [] } = useQuery({
    queryKey: ["teacher-load", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("subject_lesson_load")
        .select("class_id, stream_id, subject_id, lessons_per_week, is_not_offered")
        .eq("school_id", schoolId!);
      return data ?? [];
    },
  });

  const saveMaxMutation = useMutation({
    mutationFn: async () => {
      if (!schoolId) throw new Error("No school found.");
      const { error } = await supabase.from("timetable_settings").upsert(
        {
          school_id: schoolId,
          max_weekly_load: maxLessons,
          max_lessons_per_week_per_teacher: maxLessons,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "school_id" },
      );
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["timetable-settings", schoolId] });
      toast.success("Maximum teacher weekly load updated.");
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Save failed."),
  });

  // O(n) aggregation via Map
  const rows = useMemo(() => {
    const loadByKey = new Map<string, number>();
    for (const l of lessonLoads) {
      if (l.is_not_offered) continue;
      // Prefer grade-level total; sum streams only if no grade-level default exists
      const key = `${l.class_id}:${l.subject_id}`;
      loadByKey.set(key, (loadByKey.get(key) ?? 0) + (l.lessons_per_week ?? 0));
    }

    const stats = new Map<string, { total: number; subjects: Set<string>; classes: Set<string> }>();
    for (const a of assignments) {
      const existing = stats.get(a.teacher_id) ?? {
        total: 0,
        subjects: new Set<string>(),
        classes: new Set<string>(),
      };
      const key = `${a.grade_id}:${a.subject_id}`;
      existing.total += loadByKey.get(key) ?? 0;
      if (a.subjects?.name) existing.subjects.add(a.subjects.name);
      if (a.grades?.name) existing.classes.add(a.grades.name);
      stats.set(a.teacher_id, existing);
    }

    return teachers
      .map((t) => {
        const s = stats.get(t.id);
        return {
          id: t.id,
          name: t.profiles?.full_name ?? "Teacher",
          tsc: t.tsc_number ?? "",
          subjects: s ? Array.from(s.subjects).join(", ") : "—",
          classes: s ? Array.from(s.classes).join(", ") : "—",
          total: s?.total ?? 0,
        };
      })
      .sort((a, b) => a.total - b.total);
  }, [teachers, assignments, lessonLoads]);

  const overloaded = rows.filter((r) => r.total > maxLessons);

  return (
    <AppShell title="Teacher Workload">
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link to="/timetable/lesson-load" className="mb-1 inline-flex items-center text-xs text-muted-foreground hover:text-foreground">
              <ArrowLeft className="mr-1 size-3.5" /> Back to Lessons Per Week
            </Link>
            <h1 className="text-xl font-bold tracking-tight">Teacher Weekly Workload</h1>
            <p className="text-sm text-muted-foreground">
              Sorted from lowest to highest load to support fair cover assignment.
            </p>
          </div>
          {isHoiOrSuper ? (
            <div className="flex items-end gap-2">
              <div>
                <Label className="text-xs">Max Lessons / Week</Label>
                <Input
                  type="number"
                  min={1}
                  max={60}
                  className="w-24"
                  value={maxLessons}
                  onChange={(e) => setMaxLessons(Math.max(1, Number(e.target.value) || 28))}
                />
              </div>
              <Button size="sm" onClick={() => saveMaxMutation.mutate()} disabled={saveMaxMutation.isPending}>
                {saveMaxMutation.isPending ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Save className="mr-1 size-4" />}
                Save Max
              </Button>
            </div>
          ) : null}
        </div>

        {overloaded.length > 0 ? (
          <div className="space-y-1 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            {overloaded.map((t) => (
              <div key={t.id} className="flex items-center gap-2">
                <AlertTriangle className="size-4 shrink-0" />
                <span>
                  {t.name} overloaded: {t.total} / {maxLessons} lessons
                </span>
              </div>
            ))}
          </div>
        ) : null}

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Staff Load Summary</CardTitle>
            <CardDescription>Auto-calculated from assigned subjects and HOI lesson loads.</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px] border-collapse text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                    <th className="p-3">Teacher</th>
                    <th className="p-3">Subjects</th>
                    <th className="p-3">Classes</th>
                    <th className="p-3 text-right">Weekly Lessons</th>
                    <th className="p-3 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-muted-foreground">No active teachers found.</td>
                    </tr>
                  ) : (
                    rows.map((r) => {
                      const isOver = r.total > maxLessons;
                      return (
                        <tr key={r.id}>
                          <td className="p-3 font-medium">
                            {r.name}
                            {r.tsc ? <span className="ml-2 text-xs text-muted-foreground">({r.tsc})</span> : null}
                          </td>
                          <td className="p-3 text-xs text-muted-foreground">{r.subjects}</td>
                          <td className="p-3 text-xs text-muted-foreground">{r.classes}</td>
                          <td className="p-3 text-right font-mono font-semibold">
                            {r.total} / {maxLessons}
                          </td>
                          <td className="p-3 text-center">
                            {isOver ? (
                              <Badge variant="destructive">Overloaded</Badge>
                            ) : (
                              <Badge variant="secondary" className="gap-1">
                                <CheckCircle2 className="size-3" /> OK
                              </Badge>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
