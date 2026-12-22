import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, useRef } from "react";
import { Loader2, UserPlus, Star, ShieldCheck, Pencil } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { AppShell, useSession } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { createTeacherAccount, updateTeacherAccess } from "@/lib/staff-admin.functions";
import { TEACHER_MODULES, useAllowedGrades, useHoiAccess } from "@/lib/access";
import { logAudit } from "@/lib/audit";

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

function TeachersPage() {
  const { data: session } = useSession();
  const schoolId = (session?.profile as { school_id?: string } | null)?.school_id ?? null;
  const qc = useQueryClient();
  const formRef = useRef<HTMLFormElement>(null);
  const [editingTeacher, setEditingTeacher] = useState<TeacherRow | null>(null);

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

  const { data: info } = useQuery({
    queryKey: ["signatories", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const [{ data: g }, { data: sub }, { data: ct }] = await Promise.all([
        supabase.from("grades").select("id, name").eq("school_id", schoolId!).order("level_order"),
        supabase.from("subjects").select("id, name").eq("school_id", schoolId!).order("name"),
        supabase.from("class_teachers").select("grade_id, stream_id, user_id").eq("school_id", schoolId!),
      ]);
      return { grades: g ?? [], subjects: sub ?? [], classTeachers: ct ?? [] };
    },
  });

  const create = useMutation({
    mutationFn: async (fd: FormData) => {
      if (!schoolId) throw new Error("No school context");
      const fullName = String(fd.get("full_name") || "").trim();
      const username = String(fd.get("username") || "").trim().toLowerCase();
      const password = String(fd.get("password") || "").trim();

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
      void qc.invalidateQueries({ queryKey: ["t-list"] });
    },
    onError: (e: Error) => toast.error(e.message),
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
            className="grid grid-cols-1 sm:grid-cols-3 gap-3"
          >
            <Input name="full_name" placeholder="Full Name" required />
            <Input name="username" placeholder="Username (e.g. john)" required />
            <Input name="password" type="password" placeholder="Password (min 8 chars)" required />
            <div className="sm:col-span-3 flex justify-end">
              <Button type="submit" disabled={create.isPending}>
                {create.isPending ? <Loader2 className="size-4 animate-spin mr-2" /> : null}
                Create Teacher
              </Button>
            </div>
          </form>
        </div>

        <div className="card-karli p-4 sm:p-6">
          <h3 className="mb-3 font-semibold text-sm">Active Teachers ({teachers.length})</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[500px]">
              <thead>
                <tr className="border-b text-left text-xs font-semibold text-muted-foreground uppercase">
                  <th className="py-2">Name</th>
                  <th className="py-2">Username</th>
                  <th className="py-2">Phone</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {isLoading ? (
                  <tr><td colSpan={4} className="py-6 text-center text-muted-foreground">Loading...</td></tr>
                ) : teachers.length === 0 ? (
                  <tr><td colSpan={4} className="py-6 text-center text-muted-foreground">No teachers registered yet.</td></tr>
                ) : (
                  teachers.map((t) => (
                    <tr key={t.id}>
                      <td className="py-2.5 font-medium">{t.profiles?.full_name}</td>
                      <td className="py-2.5 font-mono text-xs">{t.profiles?.username || "—"}</td>
                      <td className="py-2.5 text-muted-foreground">{t.profiles?.phone || "—"}</td>
                      <td className="py-2.5 text-right">
                        <Button size="sm" variant="outline" onClick={() => setEditingTeacher(t)}>
                          Manage Access
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
