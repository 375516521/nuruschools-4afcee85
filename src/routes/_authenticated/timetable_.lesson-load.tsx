import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Copy,
  Loader2,
  Save,
  ShieldAlert,
} from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { AppShell, useSession } from "@/components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

export const Route = createFileRoute("/_authenticated/timetable_/lesson-load")({
  component: LessonLoadPage,
});

interface LoadRow {
  subject_id: string;
  lessons_per_week: number;
  lesson_duration_minutes: number;
  double_lesson_allowed: boolean;
  is_not_offered: boolean;
}

const WHOLE_GRADE_VALUE = "__grade__";

function LessonLoadPage() {
  const { data: session } = useSession();
  const qc = useQueryClient();
  const schoolId = session?.profile?.school_id ?? null;
  const roles = session?.roles ?? [];
  const isHoiOrSuper = roles.includes("hoi") || roles.includes("superadmin");

  const [selectedGradeId, setSelectedGradeId] = useState("");
  const [selectedStreamId, setSelectedStreamId] = useState<string>(WHOLE_GRADE_VALUE);
  const [copyTargetStreamId, setCopyTargetStreamId] = useState("");
  const [rows, setRows] = useState<Record<string, LoadRow>>({});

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

  const { data: grades = [] } = useQuery({
    queryKey: ["grades", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("grades")
        .select("id, name, level_order")
        .eq("school_id", schoolId!)
        .order("level_order");
      return data ?? [];
    },
  });

  useEffect(() => {
    if (grades.length > 0 && !selectedGradeId) {
      setSelectedGradeId(grades[0]?.id ?? "");
    }
  }, [grades, selectedGradeId]);

  const { data: streams = [] } = useQuery({
    queryKey: ["streams", schoolId, selectedGradeId],
    enabled: !!schoolId && !!selectedGradeId,
    queryFn: async () => {
      const { data } = await supabase
        .from("streams")
        .select("id, name, grade_id")
        .eq("school_id", schoolId!)
        .eq("grade_id", selectedGradeId)
        .order("name");
      return data ?? [];
    },
  });

  useEffect(() => {
    setSelectedStreamId(WHOLE_GRADE_VALUE);
    setCopyTargetStreamId("");
  }, [selectedGradeId]);

  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects-by-grade", schoolId, selectedGradeId],
    enabled: !!schoolId && !!selectedGradeId,
    queryFn: async () => {
      const { data } = await supabase
        .from("subjects")
        .select("id, name, code")
        .eq("school_id", schoolId!)
        .eq("grade_id", selectedGradeId)
        .order("name");
      return data ?? [];
    },
  });

  const activeStreamUuid = selectedStreamId === WHOLE_GRADE_VALUE ? null : selectedStreamId;

  const { data: savedLoads = [], isLoading: loadingLoads } = useQuery({
    queryKey: ["subject-lesson-load", schoolId, selectedGradeId, activeStreamUuid],
    enabled: !!schoolId && !!selectedGradeId,
    queryFn: async () => {
      let query = supabase
        .from("subject_lesson_load")
        .select("*")
        .eq("school_id", schoolId!)
        .eq("class_id", selectedGradeId);

      query = activeStreamUuid
        ? query.eq("stream_id", activeStreamUuid)
        : query.is("stream_id", null);

      const { data, error } = await query;
      if (error) throw error;
      return data ?? [];
    },
  });

  const defaultDuration = settings?.lesson_duration ?? 40;

  useEffect(() => {
    const savedBySubject = new Map<string, (typeof savedLoads)[number]>();
    for (const item of savedLoads) {
      savedBySubject.set(item.subject_id, item);
    }

    const next: Record<string, LoadRow> = {};
    for (const s of subjects) {
      const existing = savedBySubject.get(s.id);
      next[s.id] = {
        subject_id: s.id,
        lessons_per_week: existing?.lessons_per_week ?? 0,
        lesson_duration_minutes: existing?.lesson_duration_minutes ?? defaultDuration,
        double_lesson_allowed: existing?.double_lesson_allowed ?? false,
        is_not_offered: existing?.is_not_offered ?? false,
      };
    }
    setRows(next);
  }, [subjects, savedLoads, defaultDuration]);

  const availablePeriods =
    (settings?.days_per_week ?? settings?.school_days_per_week ?? 5) *
    (settings?.periods_per_day ?? 8);

  const totalSet = useMemo(
    () =>
      Object.values(rows).reduce(
        (sum, r) => sum + (r.is_not_offered ? 0 : Number(r.lessons_per_week) || 0),
        0,
      ),
    [rows],
  );

  const invalidOffered = useMemo(
    () => Object.values(rows).filter((r) => !r.is_not_offered && (r.lessons_per_week ?? 0) <= 0),
    [rows],
  );

  const overflow = totalSet - availablePeriods;
  const isExact = totalSet === availablePeriods && invalidOffered.length === 0;

  function updateRow(subjectId: string, patch: Partial<LoadRow>) {
    setRows((prev) => {
      const current = prev[subjectId] ?? {
        subject_id: subjectId,
        lessons_per_week: 0,
        lesson_duration_minutes: defaultDuration,
        double_lesson_allowed: false,
        is_not_offered: false,
      };
      return { ...prev, [subjectId]: { ...current, ...patch } };
    });
  }

  async function saveForStream(streamId: string | null) {
    if (!schoolId || !selectedGradeId) throw new Error("Select a class first.");
    const list = Object.values(rows);
    if (list.length === 0) throw new Error("No subjects found for this class.");

    const invalid = list.find((r) => !r.is_not_offered && r.lessons_per_week <= 0);
    if (invalid) {
      throw new Error(
        "Every offered subject must have at least 1 lesson per week, or be marked Not Offered.",
      );
    }

    const now = new Date().toISOString();
    let deleteQuery = supabase
      .from("subject_lesson_load")
      .delete()
      .eq("school_id", schoolId)
      .eq("class_id", selectedGradeId);
    deleteQuery = streamId ? deleteQuery.eq("stream_id", streamId) : deleteQuery.is("stream_id", null);
    const { error: delError } = await deleteQuery;
    if (delError) throw delError;

    const payload = list.map((r) => ({
      school_id: schoolId,
      class_id: selectedGradeId,
      stream_id: streamId,
      subject_id: r.subject_id,
      lessons_per_week: r.is_not_offered ? 0 : r.lessons_per_week,
      lesson_duration_minutes: r.lesson_duration_minutes,
      double_lesson_allowed: r.double_lesson_allowed,
      is_not_offered: r.is_not_offered,
      updated_at: now,
    }));

    const { error: insError } = await supabase.from("subject_lesson_load").insert(payload);
    if (insError) throw insError;
  }

  const saveMutation = useMutation({
    mutationFn: () => saveForStream(activeStreamUuid),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["subject-lesson-load", schoolId, selectedGradeId] });
      qc.invalidateQueries({ queryKey: ["teacher-load", schoolId] });
      toast.success("Lesson load saved.");
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Failed to save."),
  });

  const copyToStreamMutation = useMutation({
    mutationFn: async (targetStreamId: string) => {
      if (!targetStreamId) throw new Error("Choose a destination stream first.");
      await saveForStream(targetStreamId);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["subject-lesson-load", schoolId, selectedGradeId] });
      toast.success("Lesson load copied to selected stream.");
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Copy failed."),
  });

  const copyAllStreamsMutation = useMutation({
    mutationFn: async () => {
      if (streams.length === 0) throw new Error("This grade has no streams yet.");
      for (const st of streams) {
        await saveForStream(st.id);
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["subject-lesson-load", schoolId, selectedGradeId] });
      toast.success("Lesson load copied to all streams in this grade.");
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Copy failed."),
  });

  if (!isHoiOrSuper) {
    return (
      <AppShell title="Lessons Per Week">
        <div className="mx-auto flex max-w-md flex-col items-center p-10 text-center">
          <ShieldAlert className="mb-3 size-12 text-destructive" />
          <h2 className="text-lg font-bold">HOI Access Only</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Only the Head of Institution or Super Admin can edit lesson loads per week.
          </p>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell title="Lessons Per Week">
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link to="/timetable" className="mb-1 inline-flex items-center text-xs text-muted-foreground hover:text-foreground">
              <ArrowLeft className="mr-1 size-3.5" /> Back to Timetable
            </Link>
            <h1 className="text-xl font-bold tracking-tight">HOI Lesson Load Settings</h1>
            <p className="text-sm text-muted-foreground">
              Set weekly lessons, duration, and double-lesson rules per class or stream.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/timetable/teacher-load">
              <Button variant="outline" size="sm">Teacher Workload</Button>
            </Link>
            <Button
              size="sm"
              onClick={() => saveMutation.mutate()}
              disabled={saveMutation.isPending || invalidOffered.length > 0}
              className="gap-1.5"
            >
              {saveMutation.isPending ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
              Save
            </Button>
          </div>
        </div>

        <Card>
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base">Class &amp; Stream Scope</CardTitle>
                <CardDescription>Choose a grade and optionally a specific stream (e.g. Grade 7 East).</CardDescription>
              </div>
              <Badge
                variant={overflow > 0 ? "destructive" : isExact ? "default" : "secondary"}
                className="gap-1.5 px-3 py-1 text-sm"
              >
                {isExact ? <CheckCircle2 className="size-4" /> : null}
                Total set: {totalSet} / Available: {availablePeriods} periods
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <Label>Grade / Class</Label>
                <Select value={selectedGradeId} onValueChange={setSelectedGradeId}>
                  <SelectTrigger><SelectValue placeholder="Select grade" /></SelectTrigger>
                  <SelectContent>
                    {grades.map((g) => (
                      <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label>Stream</Label>
                <Select value={selectedStreamId} onValueChange={setSelectedStreamId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={WHOLE_GRADE_VALUE}>All / Grade Default</SelectItem>
                    {streams.map((st) => (
                      <SelectItem key={st.id} value={st.id}>{st.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label>Copy to Other Stream</Label>
                <div className="flex gap-2">
                  <Select value={copyTargetStreamId} onValueChange={setCopyTargetStreamId}>
                    <SelectTrigger><SelectValue placeholder="Target stream" /></SelectTrigger>
                    <SelectContent>
                      {streams
                        .filter((st) => st.id !== activeStreamUuid)
                        .map((st) => (
                          <SelectItem key={st.id} value={st.id}>{st.name}</SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                  <Button
                    variant="outline"
                    size="icon"
                    title="Copy to selected stream"
                    disabled={!copyTargetStreamId || copyToStreamMutation.isPending}
                    onClick={() => copyToStreamMutation.mutate(copyTargetStreamId)}
                  >
                    <Copy className="size-4" />
                  </Button>
                </div>
              </div>

              <div className="flex items-end">
                <Button
                  variant="outline"
                  className="w-full gap-1.5"
                  disabled={streams.length === 0 || copyAllStreamsMutation.isPending}
                  onClick={() => copyAllStreamsMutation.mutate()}
                >
                  <Copy className="size-4" /> Copy to All Streams
                </Button>
              </div>
            </div>

            {overflow > 0 ? (
              <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
                <AlertTriangle className="size-4 shrink-0" />
                <span>Too many lessons. Remove {overflow} lesson(s) or add periods in Timetable Settings.</span>
              </div>
            ) : null}

            {invalidOffered.length > 0 ? (
              <div className="flex items-center gap-2 rounded-md border border-border bg-muted p-3 text-xs text-muted-foreground">
                <AlertTriangle className="size-4 shrink-0" />
                <span>
                  {invalidOffered.length} subject(s) have 0 lessons. Enter at least 1 lesson or mark them Not Offered to enable Save.
                </span>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                    <th className="p-3">Subject</th>
                    <th className="p-3 text-center">Lessons / Week</th>
                    <th className="p-3 text-center">Duration (Mins)</th>
                    <th className="p-3 text-center">Double Allowed</th>
                    <th className="p-3 text-center">Not Offered</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {loadingLoads ? (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-muted-foreground">Loading subjects…</td>
                    </tr>
                  ) : subjects.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-muted-foreground">No subjects configured for this grade.</td>
                    </tr>
                  ) : (
                    subjects.map((s) => {
                      const row = rows[s.id] ?? {
                        subject_id: s.id,
                        lessons_per_week: 0,
                        lesson_duration_minutes: defaultDuration,
                        double_lesson_allowed: false,
                        is_not_offered: false,
                      };
                      return (
                        <tr key={s.id} className={row.is_not_offered ? "opacity-60" : ""}>
                          <td className="p-3 font-medium">
                            {s.name}{" "}
                            <span className="text-xs font-normal text-muted-foreground">({s.code})</span>
                          </td>
                          <td className="p-3 text-center">
                            <Input
                              type="number"
                              min={0}
                              max={20}
                              disabled={row.is_not_offered}
                              className="mx-auto w-20 text-center"
                              value={row.lessons_per_week}
                              onChange={(e) =>
                                updateRow(s.id, { lessons_per_week: Math.max(0, Number(e.target.value) || 0) })
                              }
                            />
                          </td>
                          <td className="p-3 text-center">
                            <Input
                              type="number"
                              min={20}
                              max={120}
                              disabled={row.is_not_offered}
                              className="mx-auto w-20 text-center"
                              value={row.lesson_duration_minutes}
                              onChange={(e) =>
                                updateRow(s.id, { lesson_duration_minutes: Math.max(20, Number(e.target.value) || defaultDuration) })
                              }
                            />
                          </td>
                          <td className="p-3 text-center">
                            <div className="flex justify-center">
                              <Switch
                                disabled={row.is_not_offered}
                                checked={row.double_lesson_allowed}
                                onCheckedChange={(checked) => updateRow(s.id, { double_lesson_allowed: checked })}
                              />
                            </div>
                          </td>
                          <td className="p-3 text-center">
                            <div className="flex justify-center">
                              <Checkbox
                                checked={row.is_not_offered}
                                onCheckedChange={(checked) =>
                                  updateRow(s.id, {
                                    is_not_offered: !!checked,
                                    lessons_per_week: checked ? 0 : row.lessons_per_week,
                                  })
                                }
                              />
                            </div>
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
