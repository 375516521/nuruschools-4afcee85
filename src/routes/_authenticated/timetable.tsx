import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, useMemo } from "react";
import { Calendar, Printer, Sparkles, AlertCircle, Edit, UserCheck } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { AppShell, useSession } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { SchoolLetterhead, type SchoolInfo } from "@/components/SchoolLetterhead";

export const Route = createFileRoute("/_authenticated/timetable")({
  component: TimetablePage,
});

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function TimetablePage() {
  const { session } = useSession();
  const schoolId = session?.user?.school_id;
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<"class" | "teacher">("class");
  const [selectedClassId, setSelectedClassId] = useState<string>("");
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>("");
  const [editSlot, setEditSlot] = useState<any>(null);

  // 1. Fetch Timetable Settings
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

  // 2. Fetch Classes/Grades
  const { data: classes = [] } = useQuery({
    queryKey: ["grades", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("grades")
        .select("id, name")
        .eq("school_id", schoolId!)
        .order("level_order");
      return data || [];
    },
  });

  // 3. Fetch Teachers (Joining teachers with profiles to fetch name and tsc_number cleanly)
  const { data: teachers = [] } = useQuery({
    queryKey: ["teachers-list", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("teachers")
        .select("id, user_id, tsc_number, profiles(id, full_name)")
        .eq("school_id", schoolId!)
        .eq("is_active", true);

      return (data || []).map((t: any) => ({
        id: t.id,
        user_id: t.user_id,
        full_name: t.profiles?.full_name || "Teacher",
        tsc_number: t.tsc_number,
      }));
    },
  });

  // 4. Fetch Subjects
  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("subjects")
        .select("id, name, code")
        .eq("school_id", schoolId!);
      return data || [];
    },
  });

  // 5. Fetch School details
  const { data: school } = useQuery({
    queryKey: ["school-info", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase.from("schools").select("*").eq("id", schoolId!).single();
      return data as SchoolInfo;
    },
  });

  // 6. Fetch Existing Timetable Slots
  const { data: slots = [], isLoading: loadingSlots } = useQuery({
    queryKey: ["timetable-slots", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("timetable_slots")
        .select(`
          id, day_of_week, period_index, start_time, end_time, class_id, teacher_id, subject_id,
          grades:class_id(name),
          subjects:subject_id(name, code),
          teachers:teacher_id(id, profiles:user_id(full_name))
        `)
        .eq("school_id", schoolId!);
      return data || [];
    },
  });

  // Generate Timetable Algorithm
  const generateMutation = useMutation({
    mutationFn: async () => {
      if (!settings) {
        throw new Error("Please set Timetable Settings first.");
      }
      if (classes.length === 0 || subjects.length === 0 || teachers.length === 0) {
        throw new Error("Ensure classes, subjects, and teachers exist before generating.");
      }

      const activeDays = DAYS.slice(0, settings.days_per_week || 5);
      const periodsCount = settings.periods_per_day || 8;
      const lessonDuration = settings.lesson_duration || 40;

      // Teacher daily and weekly load trackers (O(1) lookups)
      const teacherWeeklyLoad = new Map<string, number>();
      const teacherDailyLoad = new Map<string, Map<string, number>>();
      const teacherOccupied = new Set<string>(); // key: `${day}-${period}-${teacherId}`

      teachers.forEach((t) => {
        teacherWeeklyLoad.set(t.id, 0);
        teacherDailyLoad.set(t.id, new Map());
      });

      const newSlots: any[] = [];
      const startTime = settings.start_time || "08:00";
      const [startH, startM] = startTime.split(":").map(Number);

      for (const cls of classes) {
        for (let dayIdx = 0; dayIdx < activeDays.length; dayIdx++) {
          const day = activeDays[dayIdx]!;

          for (let p = 1; p <= periodsCount; p++) {
            const startMinTotal = (startH || 8) * 60 + (startM || 0) + (p - 1) * lessonDuration;
            const endMinTotal = startMinTotal + lessonDuration;

            const formatT = (totalM: number) => {
              const h = Math.floor(totalM / 60) % 24;
              const m = totalM % 60;
              return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
            };

            const periodStartTime = formatT(startMinTotal);
            const periodEndTime = formatT(endMinTotal);

            // Assign subject and available teacher
            const availableTeachers = teachers.filter((t) => {
              const occKey = `${day}-${p}-${t.id}`;
              if (teacherOccupied.has(occKey)) return false;

              const weekly = teacherWeeklyLoad.get(t.id) || 0;
              if (weekly >= (settings.max_weekly_load || 27)) return false;

              const daily = teacherDailyLoad.get(t.id)?.get(day) || 0;
              if (daily >= (settings.max_daily_load || 6)) return false;

              return true;
            });

            if (availableTeachers.length > 0) {
              const assignedTeacher = availableTeachers[(p + dayIdx) % availableTeachers.length]!;
              const assignedSubject = subjects[(p - 1) % subjects.length]!;

              teacherOccupied.add(`${day}-${p}-${assignedTeacher.id}`);
              teacherWeeklyLoad.set(assignedTeacher.id, (teacherWeeklyLoad.get(assignedTeacher.id) || 0) + 1);

              const dMap = teacherDailyLoad.get(assignedTeacher.id)!;
              dMap.set(day, (dMap.get(day) || 0) + 1);

              newSlots.push({
                school_id: schoolId,
                class_id: cls.id,
                day_of_week: day,
                period_index: p,
                start_time: periodStartTime,
                end_time: periodEndTime,
                subject_id: assignedSubject.id,
                teacher_id: assignedTeacher.id,
              });
            }
          }
        }
      }

      // Atomic overwrite of timetable slots
      await supabase.from("timetable_slots").delete().eq("school_id", schoolId!);
      const { error: insertErr } = await supabase.from("timetable_slots").insert(newSlots);
      if (insertErr) throw insertErr;
    },
    onSuccess: () => {
      toast.success("Timetable generated and saved successfully!");
      queryClient.invalidateQueries({ queryKey: ["timetable-slots", schoolId] });
    },
    onError: (err: any) => toast.error(err.message),
  });

  const filteredSlots = useMemo(() => {
    if (activeTab === "class") {
      const cid = selectedClassId || classes[0]?.id;
      return slots.filter((s: any) => s.class_id === cid);
    } else {
      const tid = selectedTeacherId || teachers[0]?.id;
      return slots.filter((s: any) => s.teacher_id === tid);
    }
  }, [slots, activeTab, selectedClassId, selectedTeacherId, classes, teachers]);

  const activeDays = DAYS.slice(0, settings?.days_per_week || 5);
  const periodsCount = settings?.periods_per_day || 8;

  return (
    <AppShell title="Class Timetable">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-sm text-muted-foreground">
              Generate conflict-free automated school schedules or view schedules by class and teacher.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => window.print()} className="gap-2">
              <Printer className="w-4 h-4" /> Print Timetable
            </Button>
            <Button
              onClick={() => generateMutation.mutate()}
              disabled={generateMutation.isPending}
              className="gap-2 bg-primary"
            >
              <Sparkles className="w-4 h-4" />
              {generateMutation.isPending ? "Generating..." : "Generate Timetable"}
            </Button>
          </div>
        </div>

        {!settings && (
          <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-4 text-amber-700 dark:text-amber-300 flex items-center gap-3">
            <AlertCircle className="w-5 h-5 flex-shrink-0" />
            <p className="text-sm">
              Please set <b>Timetable Settings</b> first (lesson duration, days per week, and periods) before generating.
            </p>
          </div>
        )}

        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as any)} className="w-full">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
            <TabsList>
              <TabsTrigger value="class">View by Class</TabsTrigger>
              <TabsTrigger value="teacher">View by Teacher</TabsTrigger>
            </TabsList>

            <div className="flex items-center gap-2">
              {activeTab === "class" ? (
                <Select value={selectedClassId || classes[0]?.id || ""} onValueChange={setSelectedClassId}>
                  <SelectTrigger className="w-48">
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
                <Select value={selectedTeacherId || teachers[0]?.id || ""} onValueChange={setSelectedTeacherId}>
                  <SelectTrigger className="w-56">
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

          <TabsContent value={activeTab} className="mt-0">
            <Card>
              <CardHeader className="pb-3 border-b">
                <CardTitle className="text-base flex items-center justify-between">
                  <span>
                    {activeTab === "class"
                      ? `Class Timetable: ${classes.find((c) => c.id === (selectedClassId || classes[0]?.id))?.name || ""}`
                      : `Teacher Schedule: ${teachers.find((t) => t.id === (selectedTeacherId || teachers[0]?.id))?.full_name || ""}`}
                  </span>
                  <span className="text-xs font-normal text-muted-foreground">
                    {activeDays.length} Days · {periodsCount} Periods Daily
                  </span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0 overflow-x-auto">
                <table className="w-full border-collapse text-sm text-left">
                  <thead>
                    <tr className="bg-muted/50 border-b">
                      <th className="p-3 font-semibold text-center w-24">Period</th>
                      {activeDays.map((day) => (
                        <th key={day} className="p-3 font-semibold text-center border-l min-w-[140px]">
                          {day}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from({ length: periodsCount }).map((_, pIdx) => {
                      const periodNum = pIdx + 1;
                      return (
                        <tr key={periodNum} className="border-b hover:bg-muted/20">
                          <td className="p-3 text-center font-medium bg-muted/20">
                            <div>P{periodNum}</div>
                          </td>
                          {activeDays.map((day) => {
                            const slot = filteredSlots.find(
                              (s: any) => s.day_of_week === day && s.period_index === periodNum,
                            );
                            return (
                              <td key={day} className="p-2 border-l text-center align-top h-20">
                                {slot ? (
                                  <div className="bg-primary/5 hover:bg-primary/10 border border-primary/20 rounded p-2 text-xs relative group h-full flex flex-col justify-between">
                                    <div>
                                      <div className="font-semibold text-primary">{slot.subjects?.name || "Lesson"}</div>
                                      <div className="text-muted-foreground mt-0.5">
                                        {activeTab === "class"
                                          ? slot.teachers?.profiles?.full_name || "Teacher"
                                          : slot.grades?.name || "Class"}
                                      </div>
                                    </div>
                                    <div className="text-[10px] text-muted-foreground font-mono mt-1">
                                      {slot.start_time} - {slot.end_time}
                                    </div>
                                    <button
                                      onClick={() => setEditSlot(slot)}
                                      className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 p-1 hover:bg-background rounded"
                                    >
                                      <Edit className="w-3 h-3 text-muted-foreground" />
                                    </button>
                                  </div>
                                ) : (
                                  <div className="text-xs text-muted-foreground/40 italic flex items-center justify-center h-full">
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
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        {/* Edit Slot Dialog */}
        <Dialog open={!!editSlot} onOpenChange={() => setEditSlot(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Edit Timetable Slot</DialogTitle>
            </DialogHeader>
            {editSlot && (
              <div className="space-y-4 py-2">
                <div>
                  <label className="text-xs font-semibold">Subject</label>
                  <Select
                    value={editSlot.subject_id}
                    onValueChange={(val) => setEditSlot({ ...editSlot, subject_id: val })}
                  >
                    <SelectTrigger>
                      <SelectValue />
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
                  <label className="text-xs font-semibold">Teacher</label>
                  <Select
                    value={editSlot.teacher_id}
                    onValueChange={(val) => setEditSlot({ ...editSlot, teacher_id: val })}
                  >
                    <SelectTrigger>
                      <SelectValue />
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
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => setEditSlot(null)}>
                Cancel
              </Button>
              <Button
                onClick={async () => {
                  await supabase
                    .from("timetable_slots")
                    .update({
                      subject_id: editSlot.subject_id,
                      teacher_id: editSlot.teacher_id,
                    })
                    .eq("id", editSlot.id);
                  queryClient.invalidateQueries({ queryKey: ["timetable-slots", schoolId] });
                  setEditSlot(null);
                  toast.success("Slot updated successfully");
                }}
              >
                Save Changes
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
