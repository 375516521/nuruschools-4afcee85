import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import { Loader2, ShieldCheck, UserPlus } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { AppShell, useSession } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { createTeacherAccount, updateTeacherAccess } from "@/lib/staff-admin.functions";
import { TEACHER_MODULES } from "@/lib/access";

export const Route = createFileRoute("/_authenticated/teachers")({
  component: TeachersPage,
});

interface TeacherRow {
  id: string;
  user_id: string;
  tsc_number: string | null;
  profiles: {
    id: string;
    full_name: string;
    username: string | null;
    email: string | null;
    phone: string | null;
  } | null;
}

const STRONG_PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{8,72}$/;

function TeachersPage() {
  const { data: session } = useSession();
  const schoolId = session?.profile?.school_id ?? null;
  const qc = useQueryClient();
  const formRef = useRef<HTMLFormElement>(null);

  const [editingTeacher, setEditingTeacher] = useState<TeacherRow | null>(null);
  const [selectedGrades, setSelectedGrades] = useState<string[]>([]);
  const [selectedModules, setSelectedModules] = useState<string[]>([]);

  const callCreate = useServerFn(createTeacherAccount);
  const callUpdateAccess = useServerFn(updateTeacherAccess);

  const { data: teachers = [], isLoading } = useQuery({
    queryKey: ["t-list", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("teachers")
        .select("id, user_id, tsc_number, profiles(id, full_name, username, email, phone)")
        .eq("school_id", schoolId!)
        .eq("is_active", true)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as TeacherRow[];
    },
  });

  const { data: grades = [] } = useQuery({
    queryKey: ["teacher-grades", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("grades")
        .select("id, name")
        .eq("school_id", schoolId!)
        .order("level_order");
      if (error) throw error;
      return data ?? [];
    },
  });

  useEffect(() => {
    if (!editingTeacher || !schoolId) return;
    let active = true;
    supabase
      .from("hoi_access")
      .select("grade_ids, modules")
      .eq("user_id", editingTeacher.user_id)
      .eq("school_id", schoolId)
      .maybeSingle()
      .then(({ data }) => {
        if (!active) return;
        setSelectedGrades((data?.grade_ids as string[] | null) ?? []);
        setSelectedModules((data?.modules as string[] | null) ?? []);
      });
    return () => {
      active = false;
    };
  }, [editingTeacher, schoolId]);

  const create = useMutation({
    mutationFn: async (fd: FormData) => {
      if (!schoolId) throw new Error("No school context found.");
      const fullName = String(fd.get("full_name") ?? "").trim();
      const username = String(fd.get("username") ?? "").trim().toLowerCase();
      const password = String(fd.get("password") ?? "");

      if (fullName.length < 2) {
        throw new Error("Enter the teacher's full name.");
      }
      if (!/^[a-z0-9._-]{3,40}$/i.test(username)) {
        throw new Error("Username: 3–40 chars using letters, numbers, dot, dash, or underscore.");
      }
      if (!STRONG_PASSWORD_REGEX.test(password)) {
        throw new Error(
          "Password must be 8+ characters with uppercase, lowercase, a number, and a symbol.",
        );
      }

      return callCreate({
        data: {
          school_id: schoolId,
          full_name: fullName,
          email: null,
          username,
          password,
          phone: null,
          tsc_number: null,
          subject_ids: [],
          grade_ids: [],
          modules: [],
          class_teacher_grade_id: null,
          class_teacher_stream_id: null,
        },
      });
    },
    onSuccess: () => {
      toast.success("Teacher account created successfully. They can now sign in.");
      formRef.current?.reset();
      void qc.invalidateQueries({ queryKey: ["t-list", schoolId] });
    },
    onError: (e: unknown) => {
      toast.error(e instanceof Error ? e.message : "Could not create teacher account.");
    },
  });

  const saveAccess = useMutation({
    mutationFn: async () => {
      if (!schoolId || !editingTeacher) throw new Error("No teacher selected.");
      if (selectedGrades.length === 0) throw new Error("Select at least one grade.");
      if (selectedModules.length === 0) throw new Error("Select at least one module.");

      return callUpdateAccess({
        data: {
          teacher_id: editingTeacher.user_id,
          school_id: schoolId,
          grade_ids: selectedGrades,
          modules: selectedModules,
        },
      });
    },
    onSuccess: () => {
      toast.success("Teacher access updated.");
      setEditingTeacher(null);
      void qc.invalidateQueries({ queryKey: ["hoi-access"] });
    },
    onError: (e: unknown) => {
      toast.error(e instanceof Error ? e.message : "Could not update teacher access.");
    },
  });

  return (
    <AppShell title="Teachers Management">
      <div className="space-y-6">
        <div className="card-karli p-4 sm:p-6">
          <h2 className="mb-4 flex items-center gap-2 font-display text-base font-semibold">
            <UserPlus className="size-4 text-primary" /> Create Teacher Account
          </h2>
          <form
            ref={formRef}
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate(new FormData(e.currentTarget));
            }}
            className="grid grid-cols-1 gap-3 sm:grid-cols-3"
          >
            <Input name="full_name" placeholder="Full Name" required />
            <Input name="username" placeholder="Username (e.g. john.kamau)" required />
            <Input
              name="password"
              type="password"
              minLength={8}
              placeholder="Password (Aa1! + 8+ chars)"
              required
            />
            <p className="text-xs text-muted-foreground sm:col-span-3">
              Password requires 8+ characters with an uppercase letter, lowercase letter, number, and symbol (e.g. Teacher@2026).
            </p>
            <div className="flex justify-end sm:col-span-3">
              <Button type="submit" disabled={create.isPending}>
                {create.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
                Create Teacher
              </Button>
            </div>
          </form>
        </div>

        <div className="card-karli p-4 sm:p-6">
          <h3 className="mb-3 text-sm font-semibold">Active Teachers ({teachers.length})</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[500px] text-sm">
              <thead>
                <tr className="border-b text-left text-xs font-semibold uppercase text-muted-foreground">
                  <th className="py-2">Name</th>
                  <th className="py-2">Username</th>
                  <th className="py-2">Phone</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {isLoading ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-muted-foreground">
                      Loading…
                    </td>
                  </tr>
                ) : teachers.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-muted-foreground">
                      No teachers registered yet.
                    </td>
                  </tr>
                ) : (
                  teachers.map((t) => (
                    <tr key={t.id}>
                      <td className="py-2.5 font-medium">{t.profiles?.full_name ?? "Teacher"}</td>
                      <td className="py-2.5 font-mono text-xs">{t.profiles?.username ?? "—"}</td>
                      <td className="py-2.5 text-muted-foreground">{t.profiles?.phone ?? "—"}</td>
                      <td className="py-2.5 text-right">
                        <Button size="sm" variant="outline" onClick={() => setEditingTeacher(t)}>
                          <ShieldCheck className="mr-1.5 size-3.5" /> Manage Access
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <Dialog open={!!editingTeacher} onOpenChange={(open) => !open && setEditingTeacher(null)}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>
                Manage Access — {editingTeacher?.profiles?.full_name ?? "Teacher"}
              </DialogTitle>
            </DialogHeader>
            <div className="grid gap-3 py-2 sm:grid-cols-2">
              <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-md border p-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase text-muted-foreground">Grades</p>
                  <button
                    type="button"
                    className="text-xs text-primary hover:underline"
                    onClick={() => {
                      const all = grades.map((g) => g.id);
                      setSelectedGrades(selectedGrades.length === all.length ? [] : all);
                    }}
                  >
                    {selectedGrades.length === grades.length ? "Clear" : "All"}
                  </button>
                </div>
                {grades.map((g) => (
                  <label key={g.id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={selectedGrades.includes(g.id)}
                      onCheckedChange={(v) =>
                        setSelectedGrades((prev) =>
                          v ? [...prev, g.id] : prev.filter((x) => x !== g.id),
                        )
                      }
                    />
                    {g.name}
                  </label>
                ))}
              </div>

              <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-md border p-2.5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase text-muted-foreground">Modules</p>
                  <button
                    type="button"
                    className="text-xs text-primary hover:underline"
                    onClick={() => {
                      const all = TEACHER_MODULES.map((m) => m.key);
                      setSelectedModules(selectedModules.length === all.length ? [] : all);
                    }}
                  >
                    {selectedModules.length === TEACHER_MODULES.length ? "Clear" : "All"}
                  </button>
                </div>
                {TEACHER_MODULES.map((m) => (
                  <label key={m.key} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={selectedModules.includes(m.key)}
                      onCheckedChange={(v) =>
                        setSelectedModules((prev) =>
                          v ? [...prev, m.key] : prev.filter((x) => x !== m.key),
                        )
                      }
                    />
                    {m.label}
                  </label>
                ))}
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setEditingTeacher(null)}>
                Cancel
              </Button>
              <Button onClick={() => saveAccess.mutate()} disabled={saveAccess.isPending}>
                {saveAccess.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : null}
                Save Access
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
