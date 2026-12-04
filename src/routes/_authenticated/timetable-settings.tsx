import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, useEffect } from "react";
import { Clock, Save, AlertTriangle, ShieldAlert, Home } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";

export const Route = createFileRoute("/_authenticated/timetable-settings")({
  component: TimetableSettingsPage,
});

export default function TimetableSettingsPage() {
  const { data: session } = useSession();
  const queryClient = useQueryClient();
  const schoolId = (session?.profile as { school_id?: string } | null)?.school_id;
  const isHoiOrSuper = session?.roles.includes("hoi") || session?.roles.includes("superadmin");

  const { data: settings, isLoading } = useQuery({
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
      const { data } = await supabase.from("grades").select("id, name, level_order").eq("school_id", schoolId!).order("level_order");
      return data ?? [];
    },
  });

  const [selectedClassId, setSelectedClassId] = useState<string>("");

  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects", selectedClassId],
    enabled: !!selectedClassId,
    queryFn: async () => {
      const { data } = await supabase.from("subjects").select("id, name, code").eq("grade_id", selectedClassId);
      return data ?? [];
    },
  });

  const [daysPerWeek, setDaysPerWeek] = useState(5);
  const [periodsPerDay, setPeriodsPerDay] = useState(8);
  const [lessonDuration, setLessonDuration] = useState(40);
  const [startTime, setStartTime] = useState("08:00");
  const [breakStart, setBreakStart] = useState("10:30");
  const [breakEnd, setBreakEnd] = useState("11:00");
  const [lunchStart, setLunchStart] = useState("13:00");
  const [lunchEnd, setLunchEnd] = useState("14:00");

  const [classSubjectLessons, setClassSubjectLessons] = useState<Record<string, Record<string, number>>>({});

  const [maxWeeklyLoad, setMaxWeeklyLoad] = useState(27);
  const [minWeeklyLoad, setMinWeeklyLoad] = useState(18);
  const [maxDailyLoad, setMaxDailyLoad] = useState(6);

  const [morningSubjects, setMorningSubjects] = useState<string[]>(["Mathematics", "English", "Integrated Science"]);
  const [afternoonSubjects, setAfternoonSubjects] = useState<string[]>(["Physical Education", "Creative Arts", "Music"]);
  const [allowDoubleScience, setAllowDoubleScience] = useState(true);

  useEffect(() => {
    if (settings) {
      setDaysPerWeek(settings.days_per_week ?? 5);
      setPeriodsPerDay(settings.periods_per_day ?? 8);
      setLessonDuration(settings.lesson_duration ?? 40);
      setStartTime(settings.start_time?.slice(0, 5) ?? "08:00");
      setBreakStart(settings.break_start?.slice(0, 5) ?? "10:30");
      setBreakEnd(settings.break_end?.slice(0, 5) ?? "11:00");
      setLunchStart(settings.lunch_start?.slice(0, 5) ?? "13:00");
      setLunchEnd(settings.lunch_end?.slice(0, 5) ?? "14:00");
      setMaxWeeklyLoad(settings.max_weekly_load ?? 27);
      setMinWeeklyLoad(settings.min_weekly_load ?? 18);
      setMaxDailyLoad(settings.max_daily_load ?? 6);
      if (settings.morning_subjects) setMorningSubjects(settings.morning_subjects);
      if (settings.afternoon_subjects) setAfternoonSubjects(settings.afternoon_subjects);
      setAllowDoubleScience(settings.allow_double_science ?? true);
      if (settings.class_subject_lessons) {
        setClassSubjectLessons(settings.class_subject_lessons as Record<string, Record<string, number>>);
      }
    }
  }, [settings]);

  useEffect(() => {
    if (grades.length > 0 && !selectedClassId) {
      setSelectedClassId(grades[0]?.id ?? "");
    }
  }, [grades, selectedClassId]);

  const totalLessonsPerWeek = daysPerWeek * periodsPerDay;
  const currentClassLessons = selectedClassId ? (classSubjectLessons[selectedClassId] || {}) : {};
  const currentClassAllocatedTotal = Object.values(currentClassLessons).reduce((a, b) => a + (Number(b) || 0), 0);
  const isClassBalanced = currentClassAllocatedTotal === totalLessonsPerWeek;

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!schoolId) throw new Error("School not found");
      const payload = {
        school_id: schoolId,
        days_per_week: daysPerWeek,
        periods_per_day: periodsPerDay,
        lesson_duration: lessonDuration,
        start_time: startTime,
        break_start: breakStart,
        break_end: breakEnd,
        lunch_start: lunchStart,
        lunch_end: lunchEnd,
        max_weekly_load: maxWeeklyLoad,
        min_weekly_load: minWeeklyLoad,
        max_daily_load: maxDailyLoad,
        morning_subjects: morningSubjects,
        afternoon_subjects: afternoonSubjects,
        allow_double_science: allowDoubleScience,
        class_subject_lessons: classSubjectLessons,
        updated_at: new Date().toISOString(),
      };
      const { error } = await supabase.from("timetable_settings").upsert(payload, { onConflict: "school_id" });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["timetable-settings", schoolId] });
      toast.success("Timetable settings saved successfully");
    },
    onError: (err: Error) => {
      toast.error(err.message || "Failed to save settings");
    },
  });

  if (!isHoiOrSuper) {
    return (
      <div className="flex flex-col items-center justify-center p-12 text-center">
        <ShieldAlert className="size-16 text-destructive mb-4" />
        <h2 className="text-xl font-bold">Access Restricted</h2>
        <p className="text-muted-foreground mt-2">Only the Head of Institution (HOI) or Super Admin can configure timetable settings.</p>
      </div>
    );
  }

  const handleLessonChange = (subjectId: string, count: number) => {
    if (!selectedClassId) return;
    setClassSubjectLessons((prev) => ({
      ...prev,
      [selectedClassId]: {
        ...(prev[selectedClassId] || {}),
        [subjectId]: Math.max(0, count),
      },
    }));
  };

  return (
    <div className="container max-w-5xl mx-auto py-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Timetable Settings</h1>
          <p className="text-sm text-muted-foreground">Configure school periods, teacher workloads, and subject constraints.</p>
        </div>
        <div className="flex items-center gap-2">
          <Link to="/dashboard">
            <Button variant="outline" className="gap-2">
              <Home className="size-4" /> Home
            </Button>
          </Link>
          <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending} className="gap-2">
            <Save className="size-4" /> Save Settings
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Clock className="size-5 text-primary" /> SECTION 1: School Week Setup
          </CardTitle>
          <CardDescription>Define timetable dimensions, lesson lengths, and bell schedule.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
            <div>
              <Label>Days Per Week</Label>
              <Select value={String(daysPerWeek)} onValueChange={(v) => setDaysPerWeek(Number(v))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="5">5 Days (Mon - Fri)</SelectItem>
                  <SelectItem value="6">6 Days (Mon - Sat)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Periods Per Day</Label>
              <Input type="number" min={4} max={12} value={periodsPerDay} onChange={(e) => setPeriodsPerDay(Number(e.target.value))} />
            </div>
            <div>
              <Label>Lesson Duration (Mins)</Label>
              <Input type="number" min={30} max={60} value={lessonDuration} onChange={(e) => setLessonDuration(Number(e.target.value))} />
            </div>
            <div className="p-3 bg-muted rounded-lg flex flex-col justify-center">
              <span className="text-xs text-muted-foreground font-medium">Total Lessons / Week</span>
              <span className="text-2xl font-bold text-primary">{totalLessonsPerWeek}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-4 pt-2 border-t">
            <div>
              <Label className="text-xs">Start Time</Label>
              <Input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Tea Break Start</Label>
              <Input type="time" value={breakStart} onChange={(e) => setBreakStart(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Tea Break End</Label>
              <Input type="time" value={breakEnd} onChange={(e) => setBreakEnd(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Lunch Start</Label>
              <Input type="time" value={lunchStart} onChange={(e) => setLunchStart(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Lunch End</Label>
              <Input type="time" value={lunchEnd} onChange={(e) => setLunchEnd(e.target.value)} />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <CardTitle className="text-lg">SECTION 2: Lessons Per Subject Per Class</CardTitle>
              <CardDescription>Allocate the exact number of periods per subject for each class.</CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={isClassBalanced ? "default" : "destructive"} className="text-sm px-3 py-1">
                Total: {currentClassAllocatedTotal} / {totalLessonsPerWeek}
              </Badge>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="w-full sm:w-72">
            <Label>Select Class</Label>
            <Select value={selectedClassId} onValueChange={setSelectedClassId}>
              <SelectTrigger><SelectValue placeholder="Choose a grade/class" /></SelectTrigger>
              <SelectContent>
                {grades.map((g) => (
                  <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {!isClassBalanced && (
            <div className="flex items-center gap-2 p-3 bg-destructive/10 text-destructive text-sm rounded-md">
              <AlertTriangle className="size-4 shrink-0" />
              <span>Warning: Total allocated ({currentClassAllocatedTotal}) does not match required ({totalLessonsPerWeek}) lessons per week.</span>
            </div>
          )}

          <div className="border rounded-md divide-y">
            <div className="grid grid-cols-12 bg-muted/60 p-3 font-semibold text-xs">
              <div className="col-span-8">Subject Name</div>
              <div className="col-span-4 text-right">Lessons Per Week</div>
            </div>
            {subjects.length === 0 ? (
              <div className="p-4 text-center text-sm text-muted-foreground">No subjects found for this class.</div>
            ) : (
              subjects.map((s) => (
                <div key={s.id} className="grid grid-cols-12 items-center p-3 text-sm">
                  <div className="col-span-8 font-medium">{s.name} <span className="text-xs text-muted-foreground">({s.code})</span></div>
                  <div className="col-span-4 flex justify-end">
                    <Input
                      type="number"
                      min={0}
                      max={15}
                      className="w-20 text-right"
                      placeholder="0"
                      value={currentClassLessons[s.id] !== undefined ? currentClassLessons[s.id] : ""}
                      onChange={(e) => {
                        const val = e.target.value === "" ? 0 : Number(e.target.value);
                        handleLessonChange(s.id, val);
                      }}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">SECTION 3: Teacher Load Rules</CardTitle>
          <CardDescription>Protect teachers from burnout with weekly and daily lesson limits.</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
            <div>
              <Label>Max Lessons Per Week</Label>
              <Input type="number" value={maxWeeklyLoad} onChange={(e) => setMaxWeeklyLoad(Number(e.target.value))} />
              <p className="text-xs text-muted-foreground mt-1">Default 27 (TSC standard)</p>
            </div>
            <div>
              <Label>Min Lessons Per Week</Label>
              <Input type="number" value={minWeeklyLoad} onChange={(e) => setMinWeeklyLoad(Number(e.target.value))} />
              <p className="text-xs text-muted-foreground mt-1">Default 18</p>
            </div>
            <div>
              <Label>Max Lessons Per Day</Label>
              <Input type="number" value={maxDailyLoad} onChange={(e) => setMaxDailyLoad(Number(e.target.value))} />
              <p className="text-xs text-muted-foreground mt-1">Default 6</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">SECTION 4: Subject Placement Rules</CardTitle>
          <CardDescription>Configure pedagogical rules for morning cognition vs afternoon practicals.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label className="text-sm font-semibold">Morning-Only Subjects (Cognitive heavy)</Label>
            <div className="flex flex-wrap gap-4 pt-1">
              {["Mathematics", "English", "Integrated Science", "Kiswahili"].map((sub) => (
                <div key={sub} className="flex items-center space-x-2">
                  <Checkbox
                    id={`m-${sub}`}
                    checked={morningSubjects.includes(sub)}
                    onCheckedChange={(checked) => {
                      setMorningSubjects((prev) =>
                        checked ? [...prev, sub] : prev.filter((x) => x !== sub)
                      );
                    }}
                  />
                  <Label htmlFor={`m-${sub}`} className="text-sm font-normal cursor-pointer">{sub}</Label>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t">
            <Label className="text-sm font-semibold">Afternoon-Only Subjects (Physical & Creative)</Label>
            <div className="flex flex-wrap gap-4 pt-1">
              {["Physical Education", "Creative Arts", "Music", "Pastoral / PPI"].map((sub) => (
                <div key={sub} className="flex items-center space-x-2">
                  <Checkbox
                    id={`a-${sub}`}
                    checked={afternoonSubjects.includes(sub)}
                    onCheckedChange={(checked) => {
                      setAfternoonSubjects((prev) =>
                        checked ? [...prev, sub] : prev.filter((x) => x !== sub)
                      );
                    }}
                  />
                  <Label htmlFor={`a-${sub}`} className="text-sm font-normal cursor-pointer">{sub}</Label>
                </div>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between pt-3 border-t">
            <div>
              <Label className="font-semibold">Allow Double Science Lessons</Label>
              <p className="text-xs text-muted-foreground">Pair consecutive Science periods for laboratory practicals.</p>
            </div>
            <Switch checked={allowDoubleScience} onCheckedChange={setAllowDoubleScience} />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
