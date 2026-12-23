import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  Edit,
  Printer,
  Settings2,
  Sparkles,
  UserCog,
} from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { AppShell, useSession } from "@/components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export const Route = createFileRoute("/_authenticated/timetable")({
  component: TimetablePage,
});

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

interface SlotRow {
  id: string;
  school_id: string;
  class_id: string;
  day: string;
  period: number;
  subject_id: string | null;
  teacher_id: string | null;
  start_time: string;
  end_time: string;
  subjects?: { name: string } | null;
  teachers?: { profiles?: { full_name: string | null } | null } | null;
  grades?: { name: string } | null;
}

function TimetablePage() {
  const { data: session } = useSession();
  const schoolId = session?.profile?.school_id ?? null;
  const roles = session?.roles ?? [];
  const isHoiOrSuper = roles.includes("hoi") || roles.includes("superadmin");
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<"class" | "teacher">("class");
  const [selectedClassId, setSelectedClassId] = useState<string>("");
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>("");
  const [editSlot, setEditSlot] = useState<SlotRow | null>(null);
  const [showChecker, setShowChecker] = useState(false);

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

  const { data: classes = [] } = useQuery({
    queryKey: ["grades", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("grades")
        .select("id, name")
        .eq("school_id", schoolId!)
        .order("level_order");
      return data ?? [];
    },
  });

  const { data: teachers = [] } = useQuery({
    queryKey: ["teachers-list", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("teachers")
        .select("id, user_id, tsc_number, profiles(id, full_name)")
        .eq("school_id", schoolId!)
        .eq("is_active", true);

      return (data ?? []).map((t) => ({
        id: t.id,
        user_id: t.user_id,
        full_name: t.profiles?.full_name ?? "Teacher",
        tsc_number: t.tsc_number,
      }));
    },
  });

  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("subjects")
        .select("id, name, code, grade_id")
        .eq("school_id", schoolId!)
        .order("name");
      return data ?? [];
    },
  });

  const { data: slots = [], refetch: refetchSlots } = useQuery({
    queryKey: ["timetable-slots", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("timetable_slots")
        .select("*, subjects(name), teachers(profiles(full_name)), grades(name)")
        .eq("school_id", schoolId!);
      if (error) throw error;
      return (data ?? []) as SlotRow[];
    },
  });

  const { data: lessonLoads = [] } = useQuery({
    queryKey: ["subject-lesson-load-all", schoolId],
    enabled: !!schoolId && showChecker,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("subject_lesson_load")
        .select("class_id, stream_id, subject_id, lessons_per_week, is_not_offered, subjects(name), grades(name)")
        .eq("school_id", schoolId!);
      if (error) throw error;
      return data ?? [];
    },
  });

  const generateMutation = useMutation({
    mutationFn: async () => {
      if (!schoolId) throw new Error("No school context found.");
      if (!settings) throw new Error("Please set Timetable Settings first.");
      if (classes.length === 0) throw new Error("No classes found. Please create classes first.");
      if (teachers.length === 0) throw new Error("No teachers found. Please add teachers first.");
      if (subjects.length === 0) throw new Error("No subjects found. Please add subjects first.");

      const daysCount = settings.days_per_week ?? 5;
      const periodsCount = settings.periods_per_day ?? 8;
      const lessonDuration = settings.lesson_duration ?? 40;
      const [startHour = 8, startMin = 0] = (settings.start_time ?? "08:00")
        .split(":")
        .map((n) => Number(n) || 0);
      const maxWeeklyLoad = settings.max_weekly_load ?? 27;

      const subjectsByGrade = new Map<string, typeof subjects>();
      for (const s of subjects) {
        if (!s.grade_id) continue;
        const list = subjectsByGrade.get(s.grade_id) ?? [];
        list.push(s);
        subjectsByGrade.set(s.grade_id, list);
      }

      const activeDays = DAYS.slice(0, daysCount);
      const newSlots: Array<{
        school_id: string;
        class_id: string;
        subject_id: string | null;
        teacher_id: string | null;
        day: string;
        period: number;
        start_time: string;
        end_time: string;
      }> = [];

      const teacherOccupied = new Map<string, Set<string>>();
      const teacherLoad = new Map<string, number>();
      for (const day of activeDays) {
        teacherOccupied.set(day, new Set());
      }

      const formatTime = (d: Date) =>
        `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

      for (const cls of classes) {
        const classSubjects = subjectsByGrade.get(cls.id) ?? subjects;
        if (classSubjects.length === 0) continue;

        let subjectIndex = 0;
        for (const day of activeDays) {
          const dayOccupied = teacherOccupied.get(day)!;

          for (let period = 1; period <= periodsCount; period++) {
            const subject = classSubjects[subjectIndex % classSubjects.length];
            subjectIndex++;

            let assignedTeacher: (typeof teachers)[number] | null = null;
            for (let i = 0; i < teachers.length; i++) {
              const candidate = teachers[(subjectIndex + i) % teachers.length];
              if (!candidate) continue;
              const slotKey = `${period}_${candidate.id}`;
              const currentLoad = teacherLoad.get(candidate.id) ?? 0;

              if (!dayOccupied.has(slotKey) && currentLoad < maxWeeklyLoad) {
                assignedTeacher = candidate;
                dayOccupied.add(slotKey);
                teacherLoad.set(candidate.id, currentLoad + 1);
                break;
              }
            }

            const currentStart = new Date();
            currentStart.setHours(startHour, startMin + (period - 1) * lessonDuration, 0, 0);
            const currentEnd = new Date(currentStart.getTime() + lessonDuration * 60000);

            newSlots.push({
              school_id: schoolId,
              class_id: cls.id,
              subject_id: subject?.id ?? null,
              teacher_id: assignedTeacher?.id ?? null,
              day,
              period,
              start_time: formatTime(currentStart),
              end_time: formatTime(currentEnd),
            });
          }
        }
      }

      const { error: delError } = await supabase
        .from("timetable_slots")
        .delete()
        .eq("school_id", schoolId);
      if (delError) throw delError;

      const { error: insError } = await supabase.from("timetable_slots").insert(newSlots);
      if (insError) throw insError;
      return newSlots;
    },
    onSuccess: () => {
      toast.success("Timetable generated and saved successfully!");
      void refetchSlots();
    },
    onError: (err: unknown) => {
      toast.error(err instanceof Error ? err.message : "Failed to generate timetable");
    },
  });

  const updateSlotMutation = useMutation({
    mutationFn: async (updated: SlotRow) => {
      const { error } = await supabase
        .from("timetable_slots")
        .update({
          subject_id: updated.subject_id,
          teacher_id: updated.teacher_id,
        })
        .eq("id", updated.id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Lesson updated.");
      setEditSlot(null);
      queryClient.invalidateQueries({ queryKey: ["timetable-slots", schoolId] });
    },
    onError: (err: unknown) => toast.error(err instanceof Error ? err.message : "Update failed."),
  });

  const activeDays = DAYS.slice(0, settings?.days_per_week ?? 5);
  const periodsCount = settings?.periods_per_day ?? 8;

  const targetClassId = selectedClassId || classes[0]?.id || "";
  const targetTeacherId = selectedTeacherId || teachers[0]?.id || "";

  // O(n) grid lookup map: "day:period" -> SlotRow
  const slotMap = useMemo(() => {
    const map = new Map<string, SlotRow>();
    for (const s of slots) {
      const matches =
        activeTab === "class" ? s.class_id === targetClassId : s.teacher_id === targetTeacherId;
      if (matches) {
        map.set(`${s.day}:${s.period}`, s);
      }
    }
    return map;
  }, [slots, activeTab, targetClassId, targetTeacherId]);

  // O(n) timetable checker comparing timetable_slots vs subject_lesson_load
  const checkerRows = useMemo(() => {
    if (!showChecker) return [];
    const scheduledCount = new Map<string, number>();
    for (const s of slots) {
      if (!s.subject_id) continue;
      const key = `${s.class_id}:${s.subject_id}`;
      scheduledCount.set(key, (scheduledCount.get(key) ?? 0) + 1);
    }

    return lessonLoads
      .filter((l) => !l.is_not_offered)
      .map((l) => {
        const key = `${l.class_id}:${l.subject_id}`;
        const scheduled = scheduledCount.get(key) ?? 0;
        const diff = scheduled - l.lessons_per_week;
        return {
          key: `${l.class_id}:${l.stream_id ?? "grade"}:${l.subject_id}`,
          className: l.grades?.name ?? "Class",
          subjectName: l.subjects?.name ?? "Subject",
          expected: l.lessons_per_week,
          scheduled,
          diff,
        };
      })
      .sort((a, b) => a.diff - b.diff);
  }, [showChecker, slots, lessonLoads]);

  return (
    <AppShell title="Class Timetable">
      <div className="space-y-6">
        <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-lg font-semibold">Master Schedule &amp; Generator</h2>
            <p className="text-sm text-muted-foreground">
              Automatic conflict-free timetable engine based on school rules.
            </p>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            {isHoiOrSuper ? (
              <>
                <Link to="/timetable/lesson-load">
                  <Button variant="outline" size="sm" className="gap-1.5">
                    <Settings2 className="size-4" /> Lessons/Week
                  </Button>
                </Link>
                <Link to="/timetable/teacher-load">
                  <Button variant="outline" size="sm" className="gap-1.5">
                    <UserCog className="size-4" /> Teacher Load
                  </Button>
                </Link>
                <Button
                  variant={showChecker ? "default" : "outline"}
                  size="sm"
                  onClick={() => setShowChecker((v) => !v)}
                  className="gap-1.5"
                >
                  <ClipboardCheck className="size-4" /> Check Timetable
                </Button>
              </>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              onClick={() => window.print()}
              disabled={slots.length === 0}
              className="gap-1.5"
            >
              <Printer className="size-4" /> Print
            </Button>
            <Button
              size="sm"
              onClick={() => generateMutation.mutate()}
              disabled={generateMutation.isPending}
              className="gap-1.5"
            >
              <Sparkles className="size-4" />
              {generateMutation.isPending ? "Generating…" : "Generate Timetable"}
            </Button>
          </div>
        </div>

        {!settings ? (
          <Card className="border-destructive/40 bg-destructive/5">
            <CardContent className="flex items-center gap-3 pt-6 text-destructive">
              <AlertCircle className="size-5 shrink-0" />
              <p className="text-sm">
                No timetable settings found. Please configure <strong>Timetable Settings</strong> first.
              </p>
            </CardContent>
          </Card>
        ) : null}

        {showChecker ? (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Timetable Check vs HOI Lessons Per Week</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] border-collapse text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50 text-left text-xs uppercase text-muted-foreground">
                      <th className="p-3">Class</th>
                      <th className="p-3">Subject</th>
                      <th className="p-3 text-center">Set</th>
                      <th className="p-3 text-center">Timetabled</th>
                      <th className="p-3 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {checkerRows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="p-6 text-center text-muted-foreground">
                          No lesson loads configured yet. Open <strong>Lessons/Week</strong> to set targets.
                        </td>
                      </tr>
                    ) : (
                      checkerRows.map((row) => (
                        <tr key={row.key}>
                          <td className="p-3 font-medium">{row.className}</td>
                          <td className="p-3">{row.subjectName}</td>
                          <td className="p-3 text-center font-mono">{row.expected}</td>
                          <td className="p-3 text-center font-mono">{row.scheduled}</td>
                          <td className="p-3 text-center">
                            {row.diff === 0 ? (
                              <Badge variant="secondary" className="gap-1">
                                <CheckCircle2 className="size-3" /> OK
                              </Badge>
                            ) : row.diff < 0 ? (
                              <Badge variant="destructive">Missing {Math.abs(row.diff)}</Badge>
                            ) : (
                              <Badge variant="outline">Extra {row.diff}</Badge>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        ) : null}

        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as "class" | "teacher")}>
          <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
            <TabsList className="grid w-full grid-cols-2 sm:w-auto">
              <TabsTrigger value="class">View by Class</TabsTrigger>
              <TabsTrigger value="teacher">View by Teacher</TabsTrigger>
            </TabsList>

            <div className="w-full sm:w-64">
              {activeTab === "class" ? (
                <Select value={targetClassId} onValueChange={setSelectedClassId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select Class" />
                  </SelectTrigger>
                  <SelectContent>
                    {classes.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Select value={targetTeacherId} onValueChange={setSelectedTeacherId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select Teacher" />
                  </SelectTrigger>
                  <SelectContent>
                    {teachers.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.full_name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          </div>

          <TabsContent value={activeTab} className="mt-4">
            <Card>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[700px] border-collapse text-sm">
                    <thead>
                      <tr className="border-b bg-muted/50">
                        <th className="w-24 p-3 text-left font-semibold">Period</th>
                        {activeDays.map((day) => (
                          <th key={day} className="border-l p-3 text-center font-semibold">
                            {day}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {Array.from({ length: periodsCount }).map((_, idx) => {
                        const periodNum = idx + 1;
                        return (
                          <tr key={periodNum} className="border-b hover:bg-muted/20">
                            <td className="whitespace-nowrap p-3 font-medium text-muted-foreground">
                              Period {periodNum}
                            </td>
                            {activeDays.map((day) => {
                              const slot = slotMap.get(`${day}:${periodNum}`);
                              return (
                                <td key={day} className="h-20 border-l p-2 text-center align-top">
                                  {slot ? (
                                    <div className="group relative flex h-full flex-col justify-between rounded border border-primary/20 bg-primary/5 p-2 text-xs hover:bg-primary/10">
                                      <div>
                                        <div className="font-semibold text-primary">
                                          {slot.subjects?.name ?? "Lesson"}
                                        </div>
                                        <div className="mt-0.5 truncate text-muted-foreground">
                                          {activeTab === "class"
                                            ? (slot.teachers?.profiles?.full_name ?? "Unassigned")
                                            : (slot.grades?.name ?? "Class")}
                                        </div>
                                      </div>
                                      <div className="mt-1 font-mono text-[10px] text-muted-foreground">
                                        {slot.start_time.slice(0, 5)} - {slot.end_time.slice(0, 5)}
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => setEditSlot(slot)}
                                        className="absolute right-1 top-1 rounded p-1 opacity-0 hover:bg-background group-hover:opacity-100"
                                        aria-label="Edit slot"
                                      >
                                        <Edit className="size-3 text-muted-foreground" />
                                      </button>
                                    </div>
                                  ) : (
                                    <div className="flex h-full items-center justify-center text-xs italic text-muted-foreground/40">
                                      Free
                                    </div>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        {editSlot ? (
          <Dialog open={!!editSlot} onOpenChange={() => setEditSlot(null)}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>
                  Edit Lesson: {editSlot.day} Period {editSlot.period}
                </DialogTitle>
              </DialogHeader>
              <div className="space-y-4 py-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold">Subject</label>
                  <Select
                    value={editSlot.subject_id ?? ""}
                    onValueChange={(val) => setEditSlot({ ...editSlot, subject_id: val })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Choose subject" />
                    </SelectTrigger>
                    <SelectContent>
                      {subjects.map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold">Teacher</label>
                  <Select
                    value={editSlot.teacher_id ?? ""}
                    onValueChange={(val) => setEditSlot({ ...editSlot, teacher_id: val })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Choose teacher" />
                    </SelectTrigger>
                    <SelectContent>
                      {teachers.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          {t.full_name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setEditSlot(null)}>
                  Cancel
                </Button>
                <Button
                  onClick={() => updateSlotMutation.mutate(editSlot)}
                  disabled={updateSlotMutation.isPending}
                >
                  Save Changes
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        ) : null}
      </div>
    </AppShell>
  );
}
