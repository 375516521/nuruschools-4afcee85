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
  head: () => ({
    meta: [
      { title: "Teachers & class teachers | Karlisoft" },
      { name: "description", content: "Create teacher logins, assign classes, learning areas, modules and class teachers." },
      { property: "og:title", content: "Teachers & class teachers | Karlisoft" },
      { property: "og:description", content: "Manage teacher accounts and class teachers for your school." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

const NONE = "__none__";

// Strong password: 8+ chars, uppercase + lowercase + number + symbol
function validatePassword(pw: string): string | null {
  if (pw.length < 8) return "Password must be at least 8 characters.";
  if (!/[A-Z]/.test(pw)) return "Password must include an uppercase letter.";
  if (!/[a-z]/.test(pw)) return "Password must include a lowercase letter.";
  if (!/[0-9]/.test(pw)) return "Password must include a number.";
  if (!/[^A-Za-z0-9]/.test(pw)) return "Password must include a symbol (e.g. ! @ #).";
  return null;
}

function TeachersPage() {
  const { data: session } = useSession();
  const roles = session?.roles ?? [];
  if (session && !roles.includes("superadmin") && !roles.includes("hoi")) {
    return (
      <AppShell title="Teachers">
        <div className="card-karli p-5 text-sm text-muted-foreground">
          Only the Head of Institution or super admin can manage teachers.
        </div>
      </AppShell>
    );
  }
  return <TeachersInner />;
}

type Teacher = { id: string; user_id: string | null; full_name: string; email: string | null; phone: string | null; is_active: boolean };

function TeachersInner() {
  const { data: session } = useSession();
  const qc = useQueryClient();
  const schoolId = (session?.profile as { school_id?: string } | null)?.school_id ?? null;
  const isSuper = (session?.roles ?? []).includes("superadmin");
  const { data: myAccess } = useHoiAccess(session?.user?.id ?? null);
  const { data: grades } = useAllowedGrades(schoolId, isSuper, myAccess ?? null);
  const callCreate = useServerFn(createTeacherAccount);
  const callUpdate = useServerFn(updateTeacherAccess);
  const formRef = useRef<HTMLFormElement>(null);

  const [editing, setEditing] = useState<Teacher | null>(null);
  const [editGrades, setEditGrades] = useState<string[]>([]);
  const [editSubjects, setEditSubjects] = useState<string[]>([]);
  const [editModules, setEditModules] = useState<string[]>([]);
  const [editActive, setEditActive] = useState(true);

  const update = useMutation({
    mutationFn: async () => {
      if (!editing) throw new Error("Choose a teacher.");
      return callUpdate({ data: { teacher_id: editing.id, grade_ids: editGrades, subject_ids: editSubjects, modules: editModules, is_active: editActive } });
    },
    onSuccess: () => { toast.success("Teacher assignments saved."); setEditing(null); void qc.invalidateQueries({ queryKey: ["t-list"] }); void qc.invalidateQueries({ queryKey: ["hoi-access"] }); void qc.invalidateQueries({ queryKey: ["signatories"] }); },
    onError: (e: Error) => toast.error(e.message),
  });

  const { data: streams } = useQuery({
    queryKey: ["t-streams", schoolId],
    enabled: !!schoolId,
    queryFn: async () =>
      (await supabase.from("streams").select("id, name, grade_id").eq("school_id", schoolId!).order("name")).data ?? [],
  });
  const { data: subjects } = useQuery({
    queryKey: ["t-subjects", schoolId],
    enabled: !!schoolId,
    queryFn: async () =>
      (await supabase.from("subjects").select("id, name, grade_id").eq("school_id", schoolId!).order("name")).data ?? [],
  });
  const { data: info, error: infoError } = useQuery({
    queryKey: ["t-list", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const [t, ts, acc, ct] = await Promise.all([
        supabase.from("teachers").select("id, user_id, full_name, email, phone, is_active").eq("school_id", schoolId!).order("full_name"),
        supabase.from("teacher_subjects").select("teacher_id, subject_id, grade_id").eq("school_id", schoolId!),
        supabase.from("hoi_access").select("user_id, grade_ids, modules").eq("school_id", schoolId!),
        supabase.from("class_teachers").select("id, grade_id, stream_id, teacher_user_id").eq("school_id", schoolId!),
      ]);
      for (const result of [t, ts, acc, ct]) if (result.error) throw new Error(result.error.message);
      return {
        teachers: (t.data ?? []) as Teacher[],
        links: ts.data ?? [],
        access: acc.data ?? [],
        classTeachers: ct.data ?? [],
      };
    },
  });

  const gName = (id: string) => grades?.find((g) => g.id === id)?.name ?? "";
  const sName = (id: string | null) => (id ? (streams?.find((s) => s.id === id)?.name ?? "") : "");
  const subName = (id: string) => subjects?.find((s) => s.id === id)?.name ?? "";
  const modLabel = (k: string) => TEACHER_MODULES.find((m) => m.key === k)?.label ?? k;

  // --- CREATE: ONLY 3 FIELDS ---
  // No grade / subject / module / email required at creation.
  // Assignments are done later via Edit (pencil) or Class Teachers.
  const create = useMutation({
    mutationFn: async (form: FormData) => {
      if (!schoolId) throw new Error("Choose a school first.");
      const fullName = String(form.get("name") ?? "").trim();
      const username = String(form.get("username") ?? "").trim();
      const password = String(form.get("password") ?? "");
      if (!fullName) throw new Error("Enter the teacher's full name.");
      if (!username) throw new Error("Enter a username.");
      if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) throw new Error("Username must be 3-40 chars: letters, numbers, . _ - only.");
      const pwErr = validatePassword(password);
      if (pwErr) throw new Error(pwErr);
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
    onSuccess: (r) => {
      toast.success(`Teacher created. ${r.username} can sign in now.`);
      formRef.current?.reset();
      void qc.invalidateQueries({ queryKey: ["t-list"] });
      void qc.invalidateQueries({ queryKey: ["signatories"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const setClassTeacher = useMutation({
    mutationFn: async (v: { gradeId: string; streamId: string | null; userId: string | null }) => {
      if (!schoolId) return;
      const existing = (info?.classTeachers ?? []).find(
        (c) => c.grade_id === v.gradeId && (c.stream_id ?? null) === v.streamId,
      );
      if (existing) {
        const { error } = await supabase.from("class_teachers").delete().eq("id", existing.id);
        if (error) throw error;
      }
      if (v.userId) {
        const { error } = await supabase.from("class_teachers").insert({
          school_id: schoolId,
          grade_id: v.gradeId,
          stream_id: v.streamId,
          teacher_user_id: v.userId,
        });
        if (error) throw error;
        const acc = (info?.access ?? []).find((a) => a.user_id === v.userId);
        if (acc && acc.grade_ids.length && !acc.grade_ids.includes(v.gradeId)) {
          await supabase.from("hoi_access").update({ grade_ids: [...acc.grade_ids, v.gradeId] }).eq("user_id", v.userId);
        }
      }
      await logAudit("set_class_teacher", "class_teachers", v.gradeId);
    },
    onSuccess: () => {
      toast.success("Class teacher saved.");
      void qc.invalidateQueries({ queryKey: ["t-list"] });
      void qc.invalidateQueries({ queryKey: ["signatories"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const classes = (grades ?? []).flatMap((g) => {
    const st = (streams ?? []).filter((s) => s.grade_id === g.id);
    return st.length
      ? st.map((s) => ({ gradeId: g.id, streamId: s.id as string | null, label: `${g.name} ${s.name}` }))
      : [{ gradeId: g.id, streamId: null as string | null, label: g.name }];
  });
  const teacherUsers = (info?.teachers ?? []).filter((t) => t.user_id && t.is_active);

  return (
    <AppShell title="Teachers" subtitle="Teacher logins, classes, learning areas, modules and class teachers">
      {!schoolId ? (
        <div className="card-karli p-5 text-sm text-muted-foreground">Choose a school first using the school switcher.</div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          <section className="card-karli p-5">
            <h2 className="flex items-center gap-2 font-display font-semibold">
              <UserPlus className="size-4 text-primary" /> Create a teacher
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Only 3 fields. Teacher signs in with username + password. Assign classes / subjects / modules later with the pencil icon.
            </p>
            <form
              ref={formRef}
              className="mt-3 space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                create.mutate(new FormData(e.currentTarget));
              }}
            >
              <Input name="name" placeholder="Full name *" required />
              <Input name="username" placeholder="Username * — e.g. j.mwangi" pattern="[A-Za-z0-9._\-]{3,40}" required />
              <Input name="password" type="password" minLength={8} placeholder="Password * — 8+ chars, Aa, 1, symbol" required />
              <p className="text-xs text-muted-foreground">Password needs: 8+ characters, uppercase, lowercase, number, and a symbol.</p>
              <Button type="submit" className="w-full" disabled={create.isPending}>
                {create.isPending ? <Loader2 className="size-4 animate-spin" /> : <UserPlus className="size-4" />} Create teacher login
              </Button>
            </form>
          </section>

          <section className="card-karli p-5">
            <h2 className="flex items-center gap-2 font-display font-semibold">
              <Star className="size-4 text-primary" /> Class teachers
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              A class teacher sees every learning area of their class, can enter marks for all of them, and their name prints on that class&apos;s report forms.
            </p>
            <div className="mt-3 max-h-[560px] space-y-2 overflow-y-auto">
              {classes.map((c) => {
                const cur = (info?.classTeachers ?? []).find(
                  (x) => x.grade_id === c.gradeId && (x.stream_id ?? null) === c.streamId,
                );
                return (
                  <div key={`${c.gradeId}-${c.streamId}`} className="flex items-center justify-between gap-3">
                    <span className="text-sm font-medium">{c.label}</span>
                    <Select
                      value={cur?.teacher_user_id ?? NONE}
                      onValueChange={(v) =>
                        setClassTeacher.mutate({ gradeId: c.gradeId, streamId: c.streamId, userId: v === NONE ? null : v })
                      }
                    >
                      <SelectTrigger className="w-[220px]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NONE}>No class teacher</SelectItem>
                        {teacherUsers.map((t) => <SelectItem key={t.id} value={t.user_id ?? NONE}>{t.full_name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                );
              })}
              {classes.length === 0 ? <p className="text-sm text-muted-foreground">No classes yet.</p> : null}
            </div>
          </section>

          <section className="card-karli p-5 lg:col-span-2">
            <h2 className="flex items-center gap-2 font-display font-semibold">
              <ShieldCheck className="size-4 text-primary" /> Teachers in this school
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Use the pencil icon to assign classes, learning areas and modules after creating the account.
            </p>
            {infoError ? (
              <p className="mt-3 rounded-md bg-destructive/10 p-3 text-sm text-destructive">{infoError.message}</p>
            ) : null}
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase text-muted-foreground">
                  <tr><th className="py-2">Name</th><th>Login</th><th>Class teacher of</th><th>Classes</th><th>Learning areas</th><th>Modules</th><th>Actions</th></tr>
                </thead>
                <tbody>
                  {(info?.teachers ?? []).map((t) => {
                    const links = (info?.links ?? []).filter((l) => l.teacher_id === t.id);
                    const acc = (info?.access ?? []).find((a) => a.user_id === t.user_id);
                    const cts = (info?.classTeachers ?? []).filter((c) => c.teacher_user_id === t.user_id);
                    const gIds = Array.from(new Set([...(acc?.grade_ids ?? []), ...links.map((l) => l.grade_id)]));
                    const subIds = Array.from(new Set(links.map((l) => l.subject_id)));
                    return (
                      <tr key={t.id} className="border-t border-border align-top">
                        <td className="py-2 font-medium">{t.full_name}{!t.is_active ? <Badge variant="secondary" className="ml-2">Inactive</Badge> : null}</td>
                        <td className="py-2 text-muted-foreground">{t.email ?? "—"}</td>
                        <td className="py-2">
                          {cts.length ? cts.map((c) => <Badge key={c.id} className="mr-1">{gName(c.grade_id)} {sName(c.stream_id)}</Badge>) : "—"}
                        </td>
                        <td className="py-2">{gIds.map(gName).filter(Boolean).join(", ") || "—"}</td>
                        <td className="py-2">{subIds.map(subName).filter(Boolean).join(", ") || "—"}</td>
                        <td className="py-2">{(acc?.modules ?? []).map(modLabel).join(", ") || "Not assigned"}</td>
                        <td><Button variant="ghost" size="icon" aria-label={`Edit ${t.full_name}`} title="Edit teacher" onClick={() => { setEditing(t); setEditGrades(gIds); setEditSubjects(subIds); setEditModules(acc?.modules ?? []); setEditActive(t.is_active); }}><Pencil className="size-4" /></Button></td>
                      </tr>
                    );
                  })}
                  {(info?.teachers ?? []).length === 0 ? (
                    <tr><td colSpan={7} className="py-4 text-center text-muted-foreground">No teachers yet.</td></tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
      <Dialog open={!!editing} onOpenChange={(open) => { if (!open) setEditing(null); }}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl">
          <DialogHeader><DialogTitle>Edit {editing?.full_name}</DialogTitle></DialogHeader>
          <Picker title="Classes">{(grades ?? []).map((g) => <label key={g.id} className="flex items-center gap-2 text-sm"><Checkbox checked={editGrades.includes(g.id)} onCheckedChange={(on) => { setEditGrades((p) => on ? [...p, g.id] : p.filter((id) => id !== g.id)); if (!on) setEditSubjects((p) => p.filter((id) => subjects?.find((s) => s.id === id)?.grade_id !== g.id)); }} />{g.name}</label>)}</Picker>
          <Picker title="Learning areas">{(subjects ?? []).filter((s) => !s.grade_id || editGrades.includes(s.grade_id)).map((s) => <label key={s.id} className="flex items-center gap-2 text-sm"><Checkbox checked={editSubjects.includes(s.id)} onCheckedChange={(on) => setEditSubjects((p) => on ? [...p, s.id] : p.filter((id) => id !== s.id))} />{s.name} {s.grade_id ? `(${gName(s.grade_id)})` : ""}</label>)}</Picker>
          <Picker title="Modules">{TEACHER_MODULES.map((m) => <label key={m.key} className="flex items-center gap-2 text-sm"><Checkbox checked={editModules.includes(m.key)} onCheckedChange={(on) => setEditModules((p) => on ? [...p, m.key] : p.filter((id) => id !== m.key))} />{m.label}</label>)}</Picker>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={editActive} onCheckedChange={(on) => setEditActive(on === true)} />Account active</label>
          <Button disabled={update.isPending} onClick={() => update.mutate()}>{update.isPending ? <Loader2 className="size-4 animate-spin" /> : null}Save teacher</Button>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

function Picker({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-lg border border-border p-2">
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{title}</p>
      <div className="grid grid-cols-2 gap-1.5">{children}</div>
    </div>
  );
}
