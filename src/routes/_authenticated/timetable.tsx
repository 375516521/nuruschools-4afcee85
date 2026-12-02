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
  component: TimetableGeneratorPage,
});

export default function TimetableGeneratorPage() {
  const { data: session } = useSession();
  const queryClient = useQueryClient();
  const schoolId = (session?.profile as { school_id?: string } | null)?.school_id;
  const schoolInfo = (session as any)?.school as SchoolInfo;

  const [selectedClassId, setSelectedClassId] = useState<string>("");
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>("");
  const [editSlot, setEditSlot] = useState<any | null>(null);

  // 1. Fetch Timetable Settings
  const { data: settings } = useQuery({
    queryKey: ["timetable-settings", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase.from("timetable_settings").select("*").eq("school_id", schoolId!).maybeSingle();
      return data;
    },
  });

  // 2. Fetch Grades, Subjects, Teachers, Teacher_Subjects
  const { data: grades = [] } = useQuery({
    queryKey: ["grades", schoolId],
    enabled: !!schoolId,
    queryFn: async () => (await supabase.from("grades").select("id, name, level_order").eq("school_id", schoolId!).order("level_order")).data ?? [],
  });

  const { data: teachers = [] } = useQuery({
    queryKey: ["teachers", schoolId],
    enabled: !!schoolId,
    queryFn: async () => (await supabase.from("profiles").select("id, full_name, tsc_number").eq("school_id", schoolId!)).data ?? [],
  });

  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects", schoolId],
    enabled: !!schoolId,
    queryFn: async () => (await supabase.from("subjects").select("id, name, code, grade_id").eq("school_id", schoolId!)).data ?? [],
  });

  const { data: teacherSubjects = [] } = useQuery({
    queryKey: ["teacher_subjects", schoolId],
    enabled: !!schoolId,
    queryFn: async () => (await supabase.from("teacher_subjects").select("id, teacher_id, subject_id, grade_id").eq("school_id", schoolId!)).data ?? [],
  });

  // 3. Fetch Generated Slots
  const { data: slots = [], isLoading: loadingSlots } = useQuery({
    queryKey: ["timetable-slots", schoolId],
    enabled: !!schoolId,
    queryFn: async () => (await supabase.from("timetable_slots").select("*").eq("school_id", schoolId!)).data ?? [],
  });

  const days = settings?.days_per_week === 6
    ? ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
    : ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

  const periodsPerDay = settings?.periods_per_day || 8;

  // Effective filters - default to first grade so grid is never mixed-class
  const activeClassId = selectedClassId || grades[0]?.id || "";
  const activeTeacherId = selectedTeacherId || "";

  // Timetable Generator Algorithm (Constraint Satisfaction)
  const generateMutation = useMutation({
    mutationFn: async () => {
      if (!schoolId || !settings) throw new Error("Settings not configured");

      const classSubjectLessons = (settings.class_subject_lessons || {}) as Record<string, Record<string, number>>;
      const maxWeekly = settings.max_weekly_load || 27;
      const maxDaily = settings.max_daily_load || 6;

      const teacherWeeklyLoad: Record<string, number> = {};
      const teacherDailyLoad: Record<string, Record<string, number>> = {};
      const newSlots: any[] = [];
      const teacherDailySchedule: Record<string, Record<string, Set<number>>> = {};

      for (const t of teachers) {
        teacherDailySchedule[t.id] = {};
        teacherDailyLoad[t.id] = {};
        for (const d of days) {
          teacherDailySchedule[t.id][d] = new Set();
          teacherDailyLoad[t.id][d] = 0;
        }
      }

      // Build subject-teacher lookup map
      const subjectToTeacher: Record<string, string> = {};
      for (const ts of teacherSubjects) {
        if (ts.subject_id && ts.teacher_id) {
          subjectToTeacher[`${ts.grade_id}_${ts.subject_id}`] = ts.teacher_id;
        }
      }

      // Generate for each grade
      for (const g of grades) {
        const alloc = classSubjectLessons[g.id] || {};
        const subjectPool: string[] = [];
        for (const [subId, count] of Object.entries(alloc)) {
          for (let i = 0; i < count; i++) subjectPool.push(subId);
        }

        let poolIndex = 0;
        for (let p = 1; p <= periodsPerDay; p++) {
          for (const d of days) {
            if (poolIndex >= subjectPool.length) break;
            const subId = subjectPool[poolIndex];
            const teacherId = subjectToTeacher[`${g.id}_${subId}`] || null;

            // Check if teacher is overloaded
            if (teacherId) {
              const currentLoad = (teacherWeeklyLoad[teacherId] || 0) + 1;
              if (currentLoad > maxWeekly) {
                const tObj = teachers.find(t => t.id === teacherId);
                throw new Error(`Teacher ${tObj?.full_name || teacherId} exceeds max weekly load of ${maxWeekly} lessons.`);
              }
              if ((teacherDailyLoad[teacherId]?.[d] || 0) + 1 > maxDaily) {
                continue;
              }
              if (teacherDailySchedule[teacherId]?.[d]?.has(p)) {
                // Conflict: Teacher already teaching in another class at this period
                continue;
              }
              teacherWeeklyLoad[teacherId] = currentLoad;
              teacherDailyLoad[teacherId][d] = (teacherDailyLoad[teacherId][d] || 0) + 1;
              teacherDailySchedule[teacherId][d].add(p);
            }

            newSlots.push({
              school_id: schoolId,
              class_id: g.id,
              day: d,
              period: p,
              subject_id: subId,
              teacher_id: teacherId,
              start_time: "08:00:00",
              end_time: "08:40:00",
            });
            poolIndex++;
          }
        }
      }

      // Clear existing slots & insert new
      await supabase.from("timetable_slots").delete().eq("school_id", schoolId);
      const { error } = await supabase.from("timetable_slots").insert(newSlots);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["timetable-slots", schoolId] });
      toast.success("Timetable generated successfully without conflicts!");
    },
    onError: (err: Error) => {
      toast.error(err.message);
    },
  });

  // Lookups O(1)
  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s.name])), [subjects]);
  const teacherMap = useMemo(() => new Map(teachers.map((t) => [t.id, t.full_name])), [teachers]);

  // O(n) build once, O(1) lookup per cell - was O(n) per cell before
  const slotMap = useMemo(() => {
    const m = new Map<string, any>();
    for (const s of slots) {
      m.set(`${s.class_id}|${s.day}|${s.period}`, s);
      // Also allow teacher-view lookup: teacher|day|period (first match)
      const tKey = `${s.teacher_id}|${s.day}|${s.period}`;
      if (!m.has(tKey)) m.set(tKey, s);
    }
    return m;
  }, [slots]);

  const filteredSlots = useMemo(() => {
    if (selectedClassId) return slots.filter((s) => s.class_id === selectedClassId);
    if (selectedTeacherId) return slots.filter((s) => s.teacher_id === selectedTeacherId);
    if (activeClassId) return slots.filter((s) => s.class_id === activeClassId);
    return slots;
  }, [slots, selectedClassId, selectedTeacherId, activeClassId]);

  return (
    <AppShell title="School Timetable">
      <div className="space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 print:hidden">
          <div>
            <p className="text-sm text-muted-foreground">View and manage automated conflict-free weekly schedules.</p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => window.print()} className="gap-2">
              <Printer className="size-4" /> Print PDF
            </Button>
            <Button onClick={() => generateMutation.mutate()} disabled={generateMutation.isPending} className="gap-2">
              <Sparkles className="size-4" /> {generateMutation.isPending ? "Generating..." : "Generate Timetable"}
            </Button>
          </div>
        </div>

        <div className="print:block hidden mb-6">
          <SchoolLetterhead school={schoolInfo} documentTitle="OFFICIAL MASTER TIMETABLE" />
        </div>

        <Tabs defaultValue="by-class" className="space-y-4 print:hidden">
          <TabsList>
            <TabsTrigger value="by-class">View by Class</TabsTrigger>
            <TabsTrigger value="by-teacher">View by Teacher</TabsTrigger>
          </TabsList>

          <TabsContent value="by-class" className="space-y-4">
            <div className="w-64">
              <Select value={selectedClassId || grades[0]?.id || ""} onValueChange={(v) => { setSelectedClassId(v); setSelectedTeacherId(""); }}>
                <SelectTrigger><SelectValue placeholder="Select Class" /></SelectTrigger>
                <SelectContent>
                  {grades.map((g) => <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </TabsContent>

          <TabsContent value="by-teacher" className="space-y-4">
            <div className="w-64">
              <Select value={selectedTeacherId} onValueChange={(v) => { setSelectedTeacherId(v); setSelectedClassId(""); }}>
                <SelectTrigger><SelectValue placeholder="Select Teacher" /></SelectTrigger>
                <SelectContent>
                  {teachers.map((t) => <SelectItem key={t.id} value={t.id}>{t.full_name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </TabsContent>
        </Tabs>

        {/* Grid: Periods (Rows) x Days (Columns) */}
        <div className="border rounded-lg overflow-x-auto bg-card">
          <table className="w-full text-xs sm:text-sm border-collapse min-w-[700px]">
            <thead>
              <tr className="bg-muted text-muted-foreground border-b">
                <th className="p-3 border-r w-24 text-center">Period</th>
                {days.map((d) => (
                  <th key={d} className="p-3 border-r text-center font-semibold">{d}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: periodsPerDay }, (_, i) => i + 1).map((periodNum) => (
                <tr key={periodNum} className="border-b hover:bg-muted/30">
                  <td className="p-3 border-r font-medium text-center bg-muted/40">
                    Period {periodNum}
                    <div className="text-[10px] text-muted-foreground">40 mins</div>
                  </td>
                  {days.map((day) => {
                    const slot = selectedTeacherId
                      ? slotMap.get(`${selectedTeacherId}|${day}|${periodNum}`)
                      : slotMap.get(`${activeClassId}|${day}|${periodNum}`);
                    return (
                      <td key={day} className="p-2 border-r text-center align-top min-w-[120px]">
                        {slot ? (
                          <div className="p-2 bg-primary/10 rounded border border-primary/20 space-y-1 group relative">
                            <div className="font-semibold text-primary">{subjectMap.get(slot.subject_id) || "Lesson"}</div>
                            <div className="text-[11px] text-muted-foreground">{teacherMap.get(slot.teacher_id) || "Unassigned"}</div>
                            <button
                              onClick={() => setEditSlot(slot)}
                              className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 transition-opacity p-1 bg-white rounded shadow text-xs print:hidden"
                            >
                              <Edit className="size-3" />
                            </button>
                          </div>
                        ) : (
                          <div className="text-muted-foreground/40 py-2">-</div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {loadingSlots && <p className="text-sm text-muted-foreground">Loading timetable...</p>}

        {/* Edit Slot Dialog */}
        <Dialog open={!!editSlot} onOpenChange={() => setEditSlot(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Edit Timetable Slot</DialogTitle>
            </DialogHeader>
            {editSlot && (
              <div className="space-y-4 py-2">
                <div>
                  <label className="text-sm font-medium">Subject</label>
                  <Select
                    value={editSlot.subject_id || ""}
                    onValueChange={(v) => setEditSlot({ ...editSlot, subject_id: v })}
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
                  <label className="text-sm font-medium">Teacher</label>
                  <Select
                    value={editSlot.teacher_id || ""}
                    onValueChange={(v) => setEditSlot({ ...editSlot, teacher_id: v })}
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
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => setEditSlot(null)}>Cancel</Button>
              <Button
                onClick={async () => {
                  if (!editSlot) return;
                  await supabase.from("timetable_slots").update({
                    subject_id: editSlot.subject_id,
                    teacher_id: editSlot.teacher_id,
                  }).eq("id", editSlot.id);
                  queryClient.invalidateQueries({ queryKey: ["timetable-slots", schoolId] });
                  setEditSlot(null);
                  toast.success("Slot updated");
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
