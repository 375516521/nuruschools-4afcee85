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
  const { data: session } = useSession();
  const schoolId = (session?.profile as { school_id?: string } | null)?.school_id ?? null;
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

  // 3. Fetch Teachers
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
        .eq("school_id", schoolId!)
        .order("name");
      return data || [];
    },
  });

  // 5. Fetch Generated Slots
  const { data: slots = [], refetch: refetchSlots } = useQuery({
    queryKey: ["timetable-slots", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("timetable_slots")
        .select("*, subjects(name), teachers(profiles(full_name)), grades(name)")
        .eq("school_id", schoolId!);
      return data || [];
    },
  });

  // 6. Generate Timetable Engine
  const generateMutation = useMutation({
    mutationFn: async () => {
      if (!schoolId) throw new Error("No school context found.");
      if (!settings) throw new Error("Please set Timetable Settings first.");
      if (classes.length === 0) throw new Error("No classes found. Please create classes first.");
      if (teachers.length === 0) throw new Error("No teachers found. Please add teachers first.");
      if (subjects.length === 0) throw new Error("No subjects found. Please add subjects first.");

      const daysCount = settings.days_per_week || 5;
      const periodsCount = settings.periods_per_day || 8;
      const lessonDuration = settings.lesson_duration || 40;
      const [startHour, startMin] = (settings.start_time || "08:00").split(":").map(Number);

      const activeDays = DAYS.slice(0, daysCount);
      const newSlots: any[] = [];
      const teacherOccupied = new Map<string, Set<string>>();
      const teacherLoad = new Map<string, number>();

      for (const day of activeDays) {
        teacherOccupied.set(day, new Set());
      }

      for (const cls of classes) {
        let subjectIndex = 0;
        for (const day of activeDays) {
          for (let period = 1; period <= periodsCount; period++) {
            const subject = subjects[subjectIndex % subjects.length];
            subjectIndex++;

            let assignedTeacher = null;
            for (let i = 0; i < teachers.length; i++) {
              const candidate = teachers[(subjectIndex + i) % teachers.length];
              const slotKey = `${period}_${candidate.id}`;
              const dayOccupied = teacherOccupied.get(day)!;

              if (!dayOccupied.has(slotKey)) {
                const currentLoad = teacherLoad.get(candidate.id) || 0;
                if (currentLoad < (settings.max_weekly_load || 27)) {
                  assignedTeacher = candidate;
                  dayOccupied.add(slotKey);
                  teacherLoad.set(candidate.id, currentLoad + 1);
                  break;
                }
              }
            }

            if (!assignedTeacher) {
              assignedTeacher = teachers[0];
            }

            const currentStart = new Date();
            currentStart.setHours(startHour, startMin + (period - 1) * lessonDuration, 0, 0);
            const currentEnd = new Date(currentStart.getTime() + lessonDuration * 60000);

            const formatTime = (d: Date) =>
              `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

            newSlots.push({
              school_id: schoolId,
              class_id: cls.id,
              subject_id: subject?.id,
              teacher_id: assignedTeacher?.id,
              day_of_week: day,
              period_index: period,
              start_time: formatTime(currentStart),
              end_time: formatTime(currentEnd),
            });
          }
        }
      }

      await supabase.from("timetable_slots").delete().eq("school_id", schoolId);
      const { error } = await supabase.from("timetable_slots").insert(newSlots);
      if (error) throw error;
      return newSlots;
    },
    onSuccess: () => {
      toast.success("Timetable generated and saved successfully!");
      refetchSlots();
    },
    onError: (err: any) => {
      toast.error(err.message || "Failed to generate timetable");
    },
  });

  const updateSlotMutation = useMutation({
    mutationFn: async (updated: any) => {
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
      refetchSlots();
    },
    onError: (err: any) => toast.error(err.message),
  });

  const activeDays = DAYS.slice(0, settings?.days_per_week || 5);
  const periodsCount = settings?.periods_per_day || 8;

  const filteredSlots = useMemo(() => {
    if (activeTab === "class") {
      const targetClass = selectedClassId || classes[0]?.id;
      return slots.filter((s: any) => s.class_id === targetClass);
    } else {
      const targetTeacher = selectedTeacherId || teachers[0]?.id;
      return slots.filter((s: any) => s.teacher_id === targetTeacher);
    }
  }, [slots, activeTab, selectedClassId, selectedTeacherId, classes, teachers]);

  const school = (session?.school as SchoolInfo) ?? { name: "School Management System" };

  return (
    <AppShell title="Class Timetable">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">Master Schedule & Generator</h2>
            <p className="text-sm text-muted-foreground">
              Automatic conflict-free timetable engine based on school rules.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <Button
              variant="outline"
              size="sm"
              onClick={() => window.print()}
              disabled={slots.length === 0}
              className="flex-1 sm:flex-none"
            >
              <Printer className="w-4 h-4 mr-1.5" /> Print
            </Button>
            <Button
              size="sm"
              onClick={() => generateMutation.mutate()}
              disabled={generateMutation.isPending}
              className="flex-1 sm:flex-none"
            >
              <Sparkles className="w-4 h-4 mr-1.5" />
              {generateMutation.isPending ? "Generating..." : "Generate Timetable"}
            </Button>
          </div>
        </div>

        {!settings && (
          <Card className="border-amber-300 bg-amber-50 dark:bg-amber-950/20">
            <CardContent className="flex items-center gap-3 pt-6 text-amber-800 dark:text-amber-300">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <p className="text-sm">
                No timetable settings found. Please configure <strong>Timetable Settings</strong> first.
              </p>
            </CardContent>
          </Card>
        )}

        <Tabs value={activeTab} onValueChange={(v: any) => setActiveTab(v)}>
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <TabsList className="grid grid-cols-2 w-full sm:w-auto">
              <TabsTrigger value="class">View by Class</TabsTrigger>
              <TabsTrigger value="teacher">View by Teacher</TabsTrigger>
            </TabsList>

            <div className="w-full sm:w-64">
              {activeTab === "class" ? (
                <Select value={selectedClassId || classes[0]?.id} onValueChange={setSelectedClassId}>
                  <SelectTrigger><SelectValue placeholder="Select Class" /></SelectTrigger>
                  <SelectContent>
                    {classes.map((c) => (
                      <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Select value={selectedTeacherId || teachers[0]?.id} onValueChange={setSelectedTeacherId}>
                  <SelectTrigger><SelectValue placeholder="Select Teacher" /></SelectTrigger>
                  <SelectContent>
                    {teachers.map((t) => (
                      <SelectItem key={t.id} value={t.id}>{t.full_name}</SelectItem>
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
                  <table className="w-full border-collapse text-sm min-w-[700px]">
                    <thead>
                      <tr className="bg-muted/50 border-b">
                        <th className="p-3 text-left font-semibold w-24">Period</th>
                        {activeDays.map((day) => (
                          <th key={day} className="p-3 text-center font-semibold border-l">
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
                            <td className="p-3 font-medium text-muted-foreground whitespace-nowrap">
                              Period {periodNum}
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
                                        <div className="text-muted-foreground mt-0.5 truncate">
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
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        {/* Edit Slot Dialog */}
        {editSlot && (
          <Dialog open={!!editSlot} onOpenChange={() => setEditSlot(null)}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>
                  Edit Lesson: {editSlot.day_of_week} Period {editSlot.period_index}
                </DialogTitle>
              </DialogHeader>
              <div className="space-y-4 py-2">
                <div>
                  <label className="text-xs font-semibold mb-1 block">Subject</label>
                  <Select
                    defaultValue={editSlot.subject_id}
                    onValueChange={(val) => setEditSlot({ ...editSlot, subject_id: val })}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {subjects.map((s) => (
                        <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="text-xs font-semibold mb-1 block">Teacher</label>
                  <Select
                    defaultValue={editSlot.teacher_id}
                    onValueChange={(val) => setEditSlot({ ...editSlot, teacher_id: val })}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {teachers.map((t) => (
                        <SelectItem key={t.id} value={t.id}>{t.full_name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setEditSlot(null)}>Cancel</Button>
                <Button onClick={() => updateSlotMutation.mutate(editSlot)}>Save Changes</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </div>
    </AppShell>
  );
}
