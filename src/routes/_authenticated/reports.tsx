import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Printer, FileText, Trophy, Download } from "lucide-react";

import { supabase } from "@/integrations/supabase/client";
import { onlyEnabledGrades } from "@/lib/access";
import { AppShell, useSession } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { scoreToLevel } from "@/lib/karli";
import { bandFor, parseScale } from "@/lib/grading";
import { classTeacherComment, headTeacherComment } from "@/lib/report-comments";
import { SchoolLetterhead, DocFooter, type SchoolInfo } from "@/components/SchoolLetterhead";

export const Route = createFileRoute("/_authenticated/reports")({
  component: ReportsPage,
});

function SignatureBlock({
  label,
  name,
  url,
}: {
  label: string;
  name?: string | null | undefined;
  url?: string | null | undefined;
}) {
  return (
    <div className="min-w-40 text-[11px]">
      {url ? (
        <img src={url} alt={`${label} signature`} className="mb-1 h-10 object-contain" />
      ) : (
        <div className="mb-1 h-10" />
      )}
      <p className="border-t border-border pt-1 font-semibold">{label}</p>
      {name ? <p className="text-muted-foreground">{name}</p> : null}
    </div>
  );
}

type MarkRow = {
  student_id: string;
  score: number | null;
  comment: string | null;
  subject_id: string;
  exam_id: string;
  subjects: { name: string } | null;
  exams: { name: string; max_score: number } | null;
};

function ReportsPage() {
  const { data: session } = useSession();
  const schoolId = (session?.profile as { school_id?: string } | null)?.school_id ?? null;
  const school = session?.school as SchoolInfo;

  const [yearId, setYearId] = useState("");
  const [termId, setTermId] = useState("");
  const [gradeId, setGradeId] = useState("");
  const [studentId, setStudentId] = useState("all");
  const [view, setView] = useState<"cards" | "merit">("cards");

  const { data: years } = useQuery({
    queryKey: ["ry-years", schoolId],
    enabled: !!schoolId,
    queryFn: async () =>
      (
        await supabase
          .from("academic_years")
          .select("id, year, is_active")
          .eq("school_id", schoolId!)
          .order("year", { ascending: false })
      ).data ?? [],
  });

  const { data: terms } = useQuery({
    queryKey: ["ry-terms", yearId],
    enabled: !!yearId,
    queryFn: async () =>
      (
        await supabase
          .from("terms")
          .select("id, term_number")
          .eq("academic_year_id", yearId)
          .order("term_number")
      ).data ?? [],
  });

  const { data: grades } = useQuery({
    queryKey: ["grades", schoolId],
    enabled: !!schoolId,
    queryFn: async () =>
      onlyEnabledGrades(
        schoolId!,
        (
          await supabase
            .from("grades")
            .select("id, name")
            .eq("school_id", schoolId!)
            .order("level_order")
        ).data ?? [],
      ),
  });

  const { data: students } = useQuery({
    queryKey: ["ry-students", gradeId],
    enabled: !!gradeId,
    queryFn: async () =>
      (
        await supabase
          .from("students")
          .select("id, adm_no, student_id, first_name, last_name, gender, photo_url, stream_id, streams(name)")
          .eq("grade_id", gradeId)
          .eq("status", "active")
          .order("adm_no")
      ).data ?? [],
  });

  const { data: exams } = useQuery({
    queryKey: ["ry-exams", termId, gradeId],
    enabled: !!termId && !!gradeId,
    queryFn: async () =>
      (
        await supabase
          .from("exams")
          .select("id, name, max_score")
          .eq("term_id", termId)
          .eq("grade_id", gradeId)
          .order("created_at")
      ).data ?? [],
  });

  const { data: signatories } = useQuery({
    queryKey: ["signatories", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const [profileRes, rolesRes, ctRes] = await Promise.all([
        supabase.from("profiles").select("id, full_name, signature_url").eq("school_id", schoolId!),
        supabase.from("user_roles").select("user_id, role").eq("school_id", schoolId!),
        supabase.from("class_teachers").select("grade_id, stream_id, teacher_user_id").eq("school_id", schoolId!),
      ]);
      const hoiIds = new Set(
        (rolesRes.data ?? []).filter((r) => r.role === "hoi").map((r) => r.user_id),
      );
      const profiles = profileRes.data ?? [];
      const profilesById = new Map(profiles.map((profile) => [profile.id, profile]));
      const classTeachersByGrade = new Map<
        string,
        { firstUserId: string | null; defaultUserId: string | null; byStream: Map<string, string> }
      >();
      for (const assignment of ctRes.data ?? []) {
        const group = classTeachersByGrade.get(assignment.grade_id) ?? {
          firstUserId: null,
          defaultUserId: null,
          byStream: new Map<string, string>(),
        };
        group.firstUserId ??= assignment.teacher_user_id;
        if (assignment.stream_id) {
          if (!group.byStream.has(assignment.stream_id)) {
            group.byStream.set(assignment.stream_id, assignment.teacher_user_id);
          }
        } else {
          group.defaultUserId ??= assignment.teacher_user_id;
        }
        classTeachersByGrade.set(assignment.grade_id, group);
      }
      return {
        hoi: profiles.find((p) => hoiIds.has(p.id) && p.signature_url) ?? null,
        me: profilesById.get(session?.user?.id ?? "") ?? null,
        classTeacher: (gid?: string | null, sid?: string | null) => {
          const group = gid ? classTeachersByGrade.get(gid) : undefined;
          const teacherId =
            (sid ? group?.byStream.get(sid) : undefined) ??
            group?.defaultUserId ??
            group?.firstUserId;
          return teacherId ? (profilesById.get(teacherId) ?? null) : null;
        },
      };
    },
  });

  const examIds = (exams ?? []).map((e) => e.id);

  const { data: scale } = useQuery({
    queryKey: ["ry-scale", schoolId],
    enabled: !!schoolId,
    queryFn: async () =>
      parseScale(
        (await supabase.from("schools").select("grading_scale").eq("id", schoolId!).maybeSingle()).data
          ?.grading_scale,
      ),
  });

  // Term trend: mean score per term (T1-T3) for the selected year and grade.
  const { data: trend } = useQuery({
    queryKey: ["ry-trend", yearId, gradeId],
    enabled: !!yearId && !!gradeId,
    queryFn: async () => {
      const { data: ex } = await supabase
        .from("exams")
        .select("id, max_score, terms(term_number)")
        .eq("academic_year_id", yearId)
        .eq("grade_id", gradeId);
      const ids = (ex ?? []).map((e) => e.id);
      if (!ids.length) return new Map<string, number[]>();
      const { data: mk } = await supabase.from("marks").select("student_id, exam_id, score").in("exam_id", ids);
      const termOf = new Map((ex ?? []).map((e) => [e.id, { t: (e as { terms?: { term_number?: number } }).terms?.term_number ?? 0, max: e.max_score || 100 }]));
      const acc = new Map<string, { sum: number[]; n: number[] }>();
      for (const m of mk ?? []) {
        if (m.score === null) continue;
        const info = termOf.get(m.exam_id);
        if (!info || info.t < 1 || info.t > 3) continue;
        const a = acc.get(m.student_id) ?? { sum: [0, 0, 0], n: [0, 0, 0] };
        a.sum[info.t - 1]! += (Number(m.score) / info.max) * 100;
        a.n[info.t - 1]! += 1;
        acc.set(m.student_id, a);
      }
      const out = new Map<string, number[]>();
      acc.forEach((a, k) => out.set(k, a.sum.map((v, i) => (a.n[i] ? v / a.n[i]! : NaN))));
      return out;
    },
  });
  const remarkFor = (v: number | null) => (v === null ? "" : (bandFor(v, 100, scale)?.remark ?? ""));

  const { data: marks } = useQuery({
    queryKey: ["ry-marks", examIds.join(",")],
    enabled: examIds.length > 0,
    queryFn: async () =>
      ((
        await supabase
          .from("marks")
          .select(
            "student_id, score, comment, subject_id, exam_id, subjects(name), exams(name, max_score)",
          )
          .in("exam_id", examIds)
      ).data ?? []) as unknown as MarkRow[],
  });

  const ready = !!yearId && !!termId && !!gradeId && (exams ?? []).length > 0;
  const yearLabel = (years ?? []).find((y) => y.id === yearId)?.year;
  const termLabel = (terms ?? []).find((t) => t.id === termId)?.term_number;
  const gradeLabel = (grades ?? []).find((g) => g.id === gradeId)?.name;

  const shown = (students ?? []).filter((s) => studentId === "all" || s.id === studentId);

  const marksByStudent = useMemo(() => {
    const index = new Map<string, MarkRow[]>();
    for (const mark of marks ?? []) {
      const studentMarks = index.get(mark.student_id) ?? [];
      studentMarks.push(mark);
      index.set(mark.student_id, studentMarks);
    }
    return index;
  }, [marks]);

  const merit = useMemo(
    () =>
      (students ?? [])
        .flatMap((s) => {
          let total = 0;
          let count = 0;
          for (const row of marksByStudent.get(s.id) ?? []) {
            const score = Number(row.score ?? 0);
            if (Number.isNaN(score)) continue;
            total += score;
            count += 1;
          }
          return count > 0 ? [{ s, mean: total / count, total, count }] : [];
        })
        .sort((a, b) => (b.mean ?? 0) - (a.mean ?? 0)),
    [students, marksByStudent],
  );

  function exportMerit() {
    const header = ["Position", "Admission", "Student ID", "Learner", "Stream", "Total", "Mean", "Level"];
    const lines = merit.map((r, i) =>
      [
        i + 1,
        r.s.adm_no,
        r.s.student_id ?? "",
        `${r.s.first_name} ${r.s.last_name}`,
        (r.s as { streams?: { name?: string } }).streams?.name ?? "",
        r.total.toFixed(0),
        r.mean === null ? "" : r.mean.toFixed(1),
        scoreToLevel(r.mean),
      ]
        .map((c) => `"${String(c).replace(/"/g, '""')}"`)
        .join(","),
    );
    const blob = new Blob([[header.join(","), ...lines].join("\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `merit-list-${gradeLabel ?? "grade"}-${yearLabel ?? ""}-term-${termLabel ?? ""}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function cardFor(sid: string) {
    const rows = marksByStudent.get(sid) ?? [];
    const bySubject = new Map<
      string,
      { name: string; scores: { exam: string; score: number | null }[] }
    >();
    for (const m of rows) {
      const key = m.subject_id;
      if (!bySubject.has(key))
        bySubject.set(key, { name: m.subjects?.name ?? "Subject", scores: [] });
      bySubject.get(key)!.scores.push({ exam: m.exams?.name ?? "Exam", score: m.score });
    }
    const subjects = [...bySubject.values()].sort((a, b) => a.name.localeCompare(b.name));
    const all = rows.map((r) => Number(r.score ?? 0)).filter((n) => !Number.isNaN(n));
    const mean = all.length ? all.reduce((a, b) => a + b, 0) / all.length : null;
    return { subjects, mean };
  }

  return (
    <AppShell
      title="Report Cards"
      subtitle="One-click CBE report cards from recorded marks"
      actions={
        <>
          <Button
            size="sm"
            variant={view === "cards" ? "default" : "outline"}
            onClick={() => setView("cards")}
            className="no-print"
          >
            <FileText className="size-4" /> Report cards
          </Button>
          <Button
            size="sm"
            variant={view === "merit" ? "default" : "outline"}
            onClick={() => setView("merit")}
            className="no-print"
          >
            <Trophy className="size-4" /> Merit list
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={exportMerit}
            disabled={view !== "merit" || merit.length === 0}
            className="no-print"
          >
            <Download className="size-4" /> Export merit list
          </Button>
          <Button size="sm" onClick={() => window.print()} disabled={!ready || shown.length === 0}>
            <Printer className="size-4" /> Print / Save as PDF
          </Button>
        </>
      }
    >
      <div className="card-karli mb-5 grid gap-4 p-4 no-print sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1.5">
          <Label>Academic year</Label>
          <Select
            value={yearId}
            onValueChange={(v) => {
              setYearId(v);
              setTermId("");
            }}
          >
            <SelectTrigger>
              <SelectValue placeholder="Select year" />
            </SelectTrigger>
            <SelectContent>
              {(years ?? []).map((y) => (
                <SelectItem key={y.id} value={y.id}>
                  {y.year}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Term</Label>
          <Select value={termId} onValueChange={setTermId} disabled={!yearId}>
            <SelectTrigger>
              <SelectValue placeholder="Select term" />
            </SelectTrigger>
            <SelectContent>
              {(terms ?? []).map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  Term {t.term_number}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Grade</Label>
          <Select
            value={gradeId}
            onValueChange={(v) => {
              setGradeId(v);
              setStudentId("all");
            }}
          >
            <SelectTrigger>
              <SelectValue placeholder="Select grade" />
            </SelectTrigger>
            <SelectContent>
              {(grades ?? []).map((g) => (
                <SelectItem key={g.id} value={g.id}>
                  {g.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Learner</Label>
          <Select value={studentId} onValueChange={setStudentId} disabled={!gradeId}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Whole class</SelectItem>
              {(students ?? []).map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.adm_no} — {s.first_name} {s.last_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {!ready ? (
        <div className="card-karli grid place-items-center gap-2 p-10 text-center text-sm text-muted-foreground no-print">
          <FileText className="size-6" />
          {gradeId && termId
            ? "No exams recorded for this grade and term yet."
            : "Choose a year, term and grade to build report cards."}
        </div>
      ) : view === "merit" ? (
        <div className="card-karli print-sheet p-6">
          <SchoolLetterhead
            school={school}
            documentTitle="Class merit list"
            meta={`${yearLabel} Term ${termLabel} · ${gradeLabel} · ${merit.length} learners ranked`}
          />
          <table className="mt-4 w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="py-2">Pos</th>
                <th className="py-2">Admission</th>
                <th className="py-2">Learner</th>
                <th className="py-2">Stream</th>
                <th className="py-2 text-right">Total</th>
                <th className="py-2 text-right">Mean</th>
                <th className="py-2 text-right">Level</th>
              </tr>
            </thead>
            <tbody>
              {merit.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-muted-foreground">
                    No marks recorded for this grade and term.
                  </td>
                </tr>
              ) : (
                merit.map((r, i) => (
                  <tr key={r.s.id} className="border-t border-border">
                    <td className="py-2 font-semibold">{i + 1}</td>
                    <td className="py-2 font-mono text-xs">{r.s.adm_no}</td>
                    <td className="py-2 font-medium">
                      {r.s.first_name} {r.s.last_name}
                    </td>
                    <td className="py-2 text-muted-foreground">
                      {(r.s as { streams?: { name?: string } }).streams?.name ?? "—"}
                    </td>
                    <td className="py-2 text-right">{r.total.toFixed(0)}</td>
                    <td className="py-2 text-right font-semibold">
                      {r.mean === null ? "-" : r.mean.toFixed(1)}
                    </td>
                    <td className="py-2 text-right">{scoreToLevel(r.mean)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          <div className="mt-8 flex items-end justify-between gap-6">
            <SignatureBlock
              label="Class teacher"
              name={(signatories?.classTeacher(gradeId) ?? signatories?.me)?.full_name}
              url={(signatories?.classTeacher(gradeId) ?? signatories?.me)?.signature_url}
            />
            <SignatureBlock
              label="Head of Institution"
              name={signatories?.hoi?.full_name}
              url={signatories?.hoi?.signature_url}
            />
          </div>
          <DocFooter note="Merit list" />
        </div>
      ) : (
        <div className="space-y-6">
          {shown.map((s) => {
            const { subjects, mean } = cardFor(s.id);
            return (
              <div key={s.id} className="card-karli print-sheet break-after-page border-4 border-double border-foreground p-6">
                <SchoolLetterhead
                  school={school}
                  documentTitle="CBE Learner Report Card"
                  meta={`${yearLabel} Term ${termLabel} · ${gradeLabel}${(s as { streams?: { name?: string } }).streams?.name ? ` ${(s as { streams?: { name?: string } }).streams?.name}` : ""}`}
                />
                <div className="mt-3 flex items-center gap-3 rounded-lg bg-secondary/60 p-3 text-xs">
                  {(s as { photo_url?: string | null }).photo_url ? (
                    <img
                      src={(s as { photo_url?: string | null }).photo_url!}
                      alt={`${s.first_name} ${s.last_name}`}
                      className="size-20 shrink-0 rounded-md border border-border object-cover"
                    />
                  ) : (
                    <div className="grid size-20 shrink-0 place-items-center rounded-md border border-border bg-card font-display text-lg font-bold text-primary">
                      {s.first_name[0]}
                      {s.last_name[0]}
                    </div>
                  )}
                  <div className="grid flex-1 gap-1 sm:grid-cols-2">
                    <p>
                      <span className="text-muted-foreground">Learner:</span>{" "}
                      <span className="font-semibold">
                        {s.first_name} {s.last_name}
                      </span>
                    </p>
                    <p>
                      <span className="text-muted-foreground">Admission:</span>{" "}
                      <span className="font-mono font-medium">{s.adm_no}</span>
                    </p>
                    <p>
                      <span className="text-muted-foreground">Student ID:</span>{" "}
                      <span className="font-mono font-medium">{s.student_id ?? "—"}</span>
                    </p>
                    <p>
                      <span className="text-muted-foreground">Gender:</span>{" "}
                      <span className="font-medium">
                        {(s as { gender?: string | null }).gender === "M"
                          ? "Male"
                          : (s as { gender?: string | null }).gender === "F"
                            ? "Female"
                            : "—"}
                      </span>
                    </p>
                  </div>
                </div>

                <table className="report-table mt-4 w-full border-collapse border border-foreground text-sm [&_td]:border [&_td]:border-foreground [&_td]:px-2 [&_th]:border [&_th]:border-foreground [&_th]:px-2">
                  <thead>
                    <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <th className="py-2">Learning area</th>
                      {(exams ?? []).map((e) => (
                        <th key={e.id} className="py-2 text-right">
                          {e.name}
                          <span className="block text-[10px] font-normal normal-case">
                            out of {e.max_score}
                          </span>
                        </th>
                      ))}
                      <th className="py-2 text-right">Level</th>
                      <th className="py-2">Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {subjects.length === 0 ? (
                      <tr>
                        <td
                          colSpan={(exams?.length ?? 0) + 3}
                          className="py-4 text-muted-foreground"
                        >
                          No marks recorded.
                        </td>
                      </tr>
                    ) : (
                      subjects.map((sub) => {
                        const avg = sub.scores.length
                          ? sub.scores.reduce((a, b) => a + Number(b.score ?? 0), 0) /
                            sub.scores.length
                          : null;
                        return (
                          <tr key={sub.name} className="border-t border-border">
                            <td className="py-2 font-medium">{sub.name}</td>
                            {(exams ?? []).map((e) => {
                              const hit = sub.scores.find((x) => x.exam === e.name);
                              return (
                                <td key={e.id} className="py-2 text-right">
                                  {hit?.score ?? "-"}
                                </td>
                              );
                            })}
                            <td className="py-2 text-right font-semibold">{scoreToLevel(avg)}</td>
                            <td className="py-2 text-xs">{remarkFor(avg)}</td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>

                <div className="mt-4 border-t border-border pt-3 text-xs">
                  <p>
                    Mean score:{" "}
                    <span className="font-semibold">{mean === null ? "-" : mean.toFixed(1)}</span> ·
                    Overall level: <span className="font-semibold">{scoreToLevel(mean)}</span>
                  </p>
                  <TrendChart values={trend?.get(s.id) ?? [NaN, NaN, NaN]} />
                  <div className="mt-3 space-y-2">
                    <p>
                      <span className="font-semibold">Class teacher&apos;s remark:</span>{" "}
                      {classTeacherComment(mean)}
                    </p>
                    <p>
                      <span className="font-semibold">Head of Institution&apos;s remark:</span>{" "}
                      {headTeacherComment(mean)}
                    </p>
                  </div>
                  <div className="mt-5 flex items-end justify-between gap-6">
                    <SignatureBlock
                      label="Class teacher"
                      name={(signatories?.classTeacher(gradeId, (s as { stream_id?: string | null }).stream_id) ?? signatories?.me)?.full_name}
                      url={(signatories?.classTeacher(gradeId, (s as { stream_id?: string | null }).stream_id) ?? signatories?.me)?.signature_url}
                    />
                    <SignatureBlock
                      label="Head of Institution"
                      name={signatories?.hoi?.full_name}
                      url={signatories?.hoi?.signature_url}
                    />
                  </div>
                </div>
                <DocFooter note="Official school report card" />
              </div>
            );
          })}
        </div>
      )}
    </AppShell>
  );
}

/** Small line graph of the learner's mean percentage across Term 1, 2 and 3. */
function TrendChart({ values }: { values: number[] }) {
  const W = 300, H = 90, pad = 20;
  const pts = values.map((v, i) => ({ x: pad + (i * (W - 2 * pad)) / 2, y: Number.isNaN(v) ? null : H - pad - (v / 100) * (H - 2 * pad), v }));
  const valid = pts.filter((p) => p.y !== null) as { x: number; y: number; v: number }[];
  return (
    <div className="mt-3">
      <p className="mb-1 font-semibold">Term performance trend</p>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-24 w-full max-w-sm border border-border">
        <line x1={pad} y1={H - pad} x2={W - pad} y2={H - pad} className="stroke-muted-foreground" strokeWidth={0.5} />
        {valid.length > 1 ? (
          <polyline points={valid.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" className="stroke-primary" strokeWidth={2} />
        ) : null}
        {pts.map((p, i) => (
          <g key={i}>
            {p.y !== null ? <circle cx={p.x} cy={p.y} r={3} className="fill-primary" /> : null}
            {p.y !== null ? <text x={p.x} y={p.y - 6} textAnchor="middle" fontSize={9} className="fill-foreground">{p.v.toFixed(0)}%</text> : null}
            <text x={p.x} y={H - 6} textAnchor="middle" fontSize={9} className="fill-muted-foreground">T{i + 1}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}
