import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { BookOpen, Plus, Calendar, FileText, CheckCircle, AlertCircle, Award } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";

export const Route = createFileRoute("/_authenticated/homework")({
  component: HomeworkPage,
});

export default function HomeworkPage() {
  const { data: session } = useSession();
  const queryClient = useQueryClient();
  const schoolId = (session?.profile as { school_id?: string } | null)?.school_id;

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedHwForGrading, setSelectedHwForGrading] = useState<any | null>(null);

  // Form states
  const [classId, setClassId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [attachmentUrl, setAttachmentUrl] = useState("");

  // Marking modal states
  const [markStudentId, setMarkStudentId] = useState<string | null>(null);
  const [score, setScore] = useState<number>(18);
  const [comment, setComment] = useState("");

  const { data: grades = [] } = useQuery({
    queryKey: ["grades", schoolId],
    enabled: !!schoolId,
    queryFn: async () => (await supabase.from("grades").select("id, name").eq("school_id", schoolId!)).data ?? [],
  });

  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects", classId],
    enabled: !!classId,
    queryFn: async () => (await supabase.from("subjects").select("id, name").eq("grade_id", classId)).data ?? [],
  });

  const { data: homeworkList = [] } = useQuery({
    queryKey: ["homework-list", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("homework")
        .select("*, grades(name), subjects(name)")
        .eq("school_id", schoolId!)
        .order("created_at", { ascending: false });
      return data ?? [];
    },
  });

  // Fetch submissions and defaulters for selected homework
  const { data: submissions = [] } = useQuery({
    queryKey: ["submissions", selectedHwForGrading?.id],
    enabled: !!selectedHwForGrading?.id,
    queryFn: async () => {
      const { data } = await supabase
        .from("homework_submissions")
        .select("*, students(id, first_name, last_name, adm_no)")
        .eq("homework_id", selectedHwForGrading.id);
      return data ?? [];
    },
  });

  const { data: classStudents = [] } = useQuery({
    queryKey: ["class-students", selectedHwForGrading?.class_id],
    enabled: !!selectedHwForGrading?.class_id,
    queryFn: async () => {
      const { data } = await supabase
        .from("students")
        .select("id, first_name, last_name, adm_no")
        .eq("grade_id", selectedHwForGrading.class_id)
        .eq("status", "active");
      return data ?? [];
    },
  });

  // Calculate defaulters: Students enrolled in class who have not submitted
  const submittedStudentIds = new Set(submissions.map((s) => s.student_id));
  const defaulters = classStudents.filter((s) => !submittedStudentIds.has(s.id));

  // Create Homework Mutation
  const createMutation = useMutation({
    mutationFn: async () => {
      if (!schoolId) throw new Error("School not found");
      const { error } = await supabase.from("homework").insert({
        school_id: schoolId,
        class_id: classId,
        subject_id: subjectId,
        title,
        instructions,
        due_date: new Date(dueDate).toISOString(),
        attachment_url: attachmentUrl || null,
        max_marks: 20,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["homework-list", schoolId] });
      setCreateOpen(false);
      setTitle("");
      setInstructions("");
      setDueDate("");
      toast.success("Homework published successfully!");
    },
    onError: (err: Error) => toast.error(err.message),
  });

  // Grade Submission Mutation
  const gradeMutation = useMutation({
    mutationFn: async () => {
      if (!selectedHwForGrading || !markStudentId) return;
      const { error } = await supabase.from("homework_submissions").upsert({
        homework_id: selectedHwForGrading.id,
        student_id: markStudentId,
        marks: score,
        comment,
        status: "graded",
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["submissions", selectedHwForGrading?.id] });
      setMarkStudentId(null);
      toast.success("Marks recorded out of 20!");
    },
  });

  return (
    <div className="container max-w-6xl mx-auto py-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Homework & E-Learning</h1>
          <p className="text-sm text-muted-foreground">Publish assignments, track student uploads, view defaulters, and record marks.</p>
        </div>
        <Dialog open={createOpen} onOpenChange={setCreateOpen}>
          <DialogTrigger asChild>
            <Button className="gap-2"><Plus className="size-4" /> Create Homework</Button>
          </DialogTrigger>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>New Homework Assignment</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-2">
              <div>
                <Label>Class / Grade</Label>
                <Select value={classId} onValueChange={setClassId}>
                  <SelectTrigger><SelectValue placeholder="Select class" /></SelectTrigger>
                  <SelectContent>
                    {grades.map((g) => <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Subject</Label>
                <Select value={subjectId} onValueChange={setSubjectId} disabled={!classId}>
                  <SelectTrigger><SelectValue placeholder="Select subject" /></SelectTrigger>
                  <SelectContent>
                    {subjects.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Title</Label>
                <Input placeholder="e.g. Fractions & Decimals Exercise 4" value={title} onChange={(e) => setTitle(e.target.value)} />
              </div>
              <div>
                <Label>Instructions</Label>
                <Textarea placeholder="Read pages 45-48 and complete questions 1 to 10..." value={instructions} onChange={(e) => setInstructions(e.target.value)} />
              </div>
              <div>
                <Label>Due Date & Time</Label>
                <Input type="datetime-local" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </div>
              <div>
                <Label>Resource Link / PDF URL (Optional)</Label>
                <Input placeholder="https://..." value={attachmentUrl} onChange={(e) => setAttachmentUrl(e.target.value)} />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button onClick={() => createMutation.mutate()} disabled={!title || !classId || !subjectId || !dueDate || createMutation.isPending}>
                Publish
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      {/* Homework Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {homeworkList.map((hw: any) => (
          <Card key={hw.id} className="hover:shadow-md transition-shadow flex flex-col justify-between">
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <Badge variant="outline">{hw.grades?.name}</Badge>
                <Badge className="bg-primary/10 text-primary hover:bg-primary/20">{hw.subjects?.name}</Badge>
              </div>
              <CardTitle className="text-base font-bold mt-2">{hw.title}</CardTitle>
              <CardDescription className="line-clamp-2">{hw.instructions}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 pt-0">
              <div className="text-xs text-muted-foreground flex items-center gap-1">
                <Calendar className="size-3.5" /> Due: {new Date(hw.due_date).toLocaleDateString()} at {new Date(hw.due_date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </div>
              <Button
                variant="secondary"
                className="w-full text-xs gap-2"
                onClick={() => setSelectedHwForGrading(hw)}
              >
                <Award className="size-3.5" /> Submissions & Marking
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Submissions & Defaulters Modal */}
      <Dialog open={!!selectedHwForGrading} onOpenChange={() => setSelectedHwForGrading(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between">
              <span>{selectedHwForGrading?.title} — Submissions</span>
              <Badge variant="outline">Max 20 Marks</Badge>
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-6 py-2">
            {/* Defaulters Section */}
            {defaulters.length > 0 && (
              <div className="p-4 bg-destructive/10 border border-destructive/30 rounded-lg space-y-2">
                <div className="flex items-center gap-2 text-destructive font-semibold text-sm">
                  <AlertCircle className="size-4" /> Defaulters List ({defaulters.length} Not Submitted)
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  {defaulters.map((d) => (
                    <Badge key={d.id} variant="destructive" className="font-normal">
                      {d.first_name} {d.last_name} ({d.adm_no})
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            {/* Submitted Students Table */}
            <div className="border rounded-md divide-y">
              <div className="grid grid-cols-12 bg-muted/60 p-3 font-semibold text-xs">
                <div className="col-span-6">Student</div>
                <div className="col-span-3 text-center">Marks (/20)</div>
                <div className="col-span-3 text-right">Action</div>
              </div>
              {submissions.length === 0 ? (
                <div className="p-4 text-center text-sm text-muted-foreground">No submissions recorded yet.</div>
              ) : (
                submissions.map((sub: any) => (
                  <div key={sub.id} className="grid grid-cols-12 items-center p-3 text-sm">
                    <div className="col-span-6 font-medium">
                      {sub.students?.first_name} {sub.students?.last_name}
                      <span className="text-xs text-muted-foreground block">Adm: {sub.students?.adm_no}</span>
                    </div>
                    <div className="col-span-3 text-center">
                      {sub.marks !== null ? (
                        <Badge variant="default">{sub.marks} / 20</Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">Ungraded</span>
                      )}
                    </div>
                    <div className="col-span-3 flex justify-end">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setMarkStudentId(sub.student_id);
                          setScore(sub.marks ?? 18);
                          setComment(sub.comment ?? "");
                        }}
                      >
                        Grade
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* In-place Grading Box */}
            {markStudentId && (
              <div className="p-4 border rounded-lg bg-card space-y-3">
                <h4 className="font-semibold text-sm">Record Grade (out of 20)</h4>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <Label className="text-xs">Marks (0 - 20)</Label>
                    <Input type="number" min={0} max={20} value={score} onChange={(e) => setScore(Number(e.target.value))} />
                  </div>
                  <div>
                    <Label className="text-xs">Teacher Remarks</Label>
                    <Input placeholder="Well done!" value={comment} onChange={(e) => setComment(e.target.value)} />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="ghost" size="sm" onClick={() => setMarkStudentId(null)}>Cancel</Button>
                  <Button size="sm" onClick={() => gradeMutation.mutate()}>Save Mark</Button>
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
