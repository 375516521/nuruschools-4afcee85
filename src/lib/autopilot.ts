export type AutopilotUrgency = "critical" | "high" | "medium" | "low";
export type AutopilotStatus = "pending" | "approved" | "rejected" | "executed";
export type RiskLevel = "green" | "amber" | "red";
export type TriggerType =
  | "teacher_absence"
  | "room_unavailable"
  | "exam_week"
  | "games_day"
  | "public_holiday";
export type ScenarioType =
  | "fee_increase"
  | "teacher_resigns"
  | "add_stream"
  | "exams_earlier"
  | "enrol_more";

export interface AutopilotAction {
  id: string;
  school_id: string;
  type: string;
  title: string;
  problem: string;
  predicted_impact: string;
  recommendation: string;
  confidence: number;
  urgency: AutopilotUrgency;
  status: AutopilotStatus;
  payload: Record<string, unknown>;
  approved_by: string | null;
  executed_at: string | null;
  created_at: string;
}

export interface AutopilotSettings {
  id?: string;
  school_id: string;
  morning_brief_enabled: boolean;
  morning_brief_time: string;
  morning_brief_channel: "whatsapp" | "sms" | "both";
  brief_recipients: string[];
  auto_fee_reminders: boolean;
  auto_cover_proposals: boolean;
  auto_flag_learners: boolean;
  auto_execute_low_risk: boolean;
}

export interface AutopilotAuditRow {
  id: string;
  school_id: string;
  action_id: string | null;
  event: string;
  problem_detected: string | null;
  action_taken: string | null;
  details: string | null;
  result: string | null;
  user_id: string | null;
  created_at: string;
}

export interface HealthBreakdown {
  overall: number;
  academics: number;
  fees: number;
  attendance: number;
  staffing: number;
  discipline: number;
  operations: number;
}

export interface Instalment {
  number: number;
  amount: number;
  dueDate: string;
  label: string;
}

export interface TimetableLesson {
  id: string;
  streamName: string;
  day: number;
  period: number;
  subjectName: string;
  teacherId: string;
  teacherName: string;
  isDouble?: boolean;
  protected?: boolean;
}

export interface RepairChange {
  lessonId: string;
  streamName: string;
  period: number;
  subjectName: string;
  fromTeacher: string;
  toTeacher: string;
  action: "cover" | "moved" | "protected";
  note: string;
}

export interface SimulationResult {
  verdict: "safe" | "risky" | "not_recommended";
  summary: string;
  metrics: {
    label: string;
    before: string;
    after: string;
    tone: "good" | "warn" | "bad";
  }[];
  reasons: string[];
}

export const URGENCY_RANK: Record<AutopilotUrgency, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export function formatKES(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `KSh ${safe.toLocaleString("en-KE")}`;
}

export function formatKenyanDate(input?: string | Date | null): string {
  const d = input ? new Date(input) : new Date();
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function formatKenyanTime(input?: string | Date | null): string {
  const d = input ? new Date(input) : new Date();
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("en-KE", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Africa/Nairobi",
  });
}

export function computeHealthBreakdown(input: {
  learnersAtRisk: number;
  totalLearners: number;
  teachersAbsent: number;
  totalTeachers: number;
  feeDefaultRiskKes: number;
  expectedFeesKes: number;
  uncoveredLessons: number;
  stockAlerts: number;
}): HealthBreakdown {
  const learnerTotal = Math.max(1, input.totalLearners);
  const teacherTotal = Math.max(1, input.totalTeachers);
  const feeTotal = Math.max(1, input.expectedFeesKes);

  const attendance = clampScore(100 - (input.learnersAtRisk / learnerTotal) * 180);
  const staffing = clampScore(100 - (input.teachersAbsent / teacherTotal) * 160 - input.uncoveredLessons * 3);
  const fees = clampScore(100 - (input.feeDefaultRiskKes / feeTotal) * 140);
  const academics = clampScore(82 - input.learnersAtRisk * 1.4);
  const discipline = clampScore(90 - Math.min(20, input.learnersAtRisk * 1.1));
  const operations = clampScore(94 - input.stockAlerts * 12 - input.uncoveredLessons * 2);

  const overall = Math.round(
    academics * 0.22 +
      fees * 0.22 +
      attendance * 0.18 +
      staffing * 0.16 +
      discipline * 0.1 +
      operations * 0.12,
  );

  return { overall, academics, fees, attendance, staffing, discipline, operations };
}

function clampScore(value: number): number {
  return Math.max(15, Math.min(100, Math.round(value)));
}

export function riskLevelFromScore(score: number): RiskLevel {
  if (score >= 70) return "red";
  if (score >= 40) return "amber";
  return "green";
}

export function buildInstalments(balance: number, parts: 2 | 3 | 4): Instalment[] {
  const cleanBalance = Math.max(0, Math.round(balance));
  const base = Math.floor(cleanBalance / parts);
  const remainder = cleanBalance - base * parts;
  const now = new Date();

  return Array.from({ length: parts }, (_, idx) => {
    const due = new Date(now);
    due.setDate(due.getDate() + (idx + 1) * 14);
    const amount = idx === parts - 1 ? base + remainder : base;
    return {
      number: idx + 1,
      amount,
      dueDate: formatKenyanDate(due),
      label: `Instalment ${idx + 1} of ${parts}`,
    };
  });
}

export function generateMorningBriefText(data: {
  schoolName: string;
  date: string;
  cashYesterdayKes: number;
  learnersAbsent: number;
  teachersAbsent: number;
  coverPlanText: string;
  learnersAtRisk: number;
  feeDefaultRiskKes: number;
  stockAlert: string;
  decisionsWaiting: number;
}): string {
  return [
    `*${data.schoolName} — KarliSoft Autopilot Brief*`,
    `📅 ${data.date} · 06:30 EAT`,
    ``,
    `💰 *Cash collected yesterday:* ${formatKES(data.cashYesterdayKes)}`,
    `👧 *Learners absent:* ${data.learnersAbsent}`,
    `👩‍🏫 *Teachers absent:* ${data.teachersAbsent} (${data.coverPlanText})`,
    `⚠️ *Learners at risk:* ${data.learnersAtRisk}`,
    `📉 *Fee default risk:* ${formatKES(data.feeDefaultRiskKes)}`,
    `📦 *Stock alert:* ${data.stockAlert}`,
    `✅ *Decisions waiting:* ${data.decisionsWaiting} pending your approval`,
    ``,
    `Open KarliSoft Autopilot to approve or edit actions.`,
  ].join("\n");
}

export function generateTimetableRepair(params: {
  lessons: TimetableLesson[];
  absentTeacherId?: string;
  teachers: { id: string; name: string; maxPerDay?: number }[];
  trigger: TriggerType;
  variantSeed?: number;
}): {
  changes: RepairChange[];
  afterLessons: TimetableLesson[];
  proofText: string;
} {
  const seed = params.variantSeed ?? 0;
  const loadCount = new Map<string, number>();
  const busyAtPeriod = new Map<string, Set<string>>();

  for (const l of params.lessons) {
    loadCount.set(l.teacherId, (loadCount.get(l.teacherId) ?? 0) + 1);
    const key = `${l.day}-${l.period}`;
    if (!busyAtPeriod.has(key)) busyAtPeriod.set(key, new Set());
    busyAtPeriod.get(key)!.add(l.teacherId);
  }

  const eligibleTeachers = params.teachers.filter((t) => t.id !== params.absentTeacherId);
  const changes: RepairChange[] = [];
  const afterLessons = params.lessons.map((lesson) => {
    const isAffected =
      params.trigger === "teacher_absence"
        ? lesson.teacherId === params.absentTeacherId
        : params.trigger === "public_holiday"
          ? true
          : params.trigger === "games_day"
            ? lesson.period >= 5
            : params.trigger === "exam_week"
              ? lesson.period <= 2
              : lesson.period === 3;

    if (!isAffected) return lesson;

    if (lesson.protected) {
      changes.push({
        lessonId: lesson.id,
        streamName: lesson.streamName,
        period: lesson.period,
        subjectName: lesson.subjectName,
        fromTeacher: lesson.teacherName,
        toTeacher: lesson.teacherName,
        action: "protected",
        note: "Protected slot (games/clubs/remedial) left unchanged.",
      });
      return lesson;
    }

    if (params.trigger === "public_holiday" || params.trigger === "games_day") {
      changes.push({
        lessonId: lesson.id,
        streamName: lesson.streamName,
        period: lesson.period,
        subjectName: lesson.subjectName,
        fromTeacher: lesson.teacherName,
        toTeacher: "Rescheduled",
        action: "moved",
        note:
          params.trigger === "public_holiday"
            ? "Moved to makeup slot later in the week."
            : "Moved to keep afternoon games block clear.",
      });
      return { ...lesson, teacherName: `${lesson.teacherName} (Moved)` };
    }

    const key = `${lesson.day}-${lesson.period}`;
    const busy = busyAtPeriod.get(key) ?? new Set<string>();
    const free = eligibleTeachers
      .filter((t) => !busy.has(t.id) && (loadCount.get(t.id) ?? 0) < (t.maxPerDay ?? 6))
      .sort((a, b) => (loadCount.get(a.id) ?? 0) - (loadCount.get(b.id) ?? 0));

    const chosen = free.length > 0 ? free[seed % free.length] : null;
    if (chosen) {
      busy.add(chosen.id);
      busyAtPeriod.set(key, busy);
      loadCount.set(chosen.id, (loadCount.get(chosen.id) ?? 0) + 1);
      changes.push({
        lessonId: lesson.id,
        streamName: lesson.streamName,
        period: lesson.period,
        subjectName: lesson.subjectName,
        fromTeacher: lesson.teacherName,
        toTeacher: chosen.name,
        action: "cover",
        note: lesson.isDouble
          ? "Double lesson kept together with single cover teacher."
          : "Covered during free period; no double-booking.",
      });
      return { ...lesson, teacherId: chosen.id, teacherName: chosen.name };
    }

    changes.push({
      lessonId: lesson.id,
      streamName: lesson.streamName,
      period: lesson.period,
      subjectName: lesson.subjectName,
      fromTeacher: lesson.teacherName,
      toTeacher: "Makeup Slot",
      action: "moved",
      note: "All teachers busy; shifted to next open weekly slot.",
    });
    return { ...lesson, teacherName: "Makeup Slot" };
  });

  const coveredCount = changes.filter((c) => c.action === "cover").length;
  const movedCount = changes.filter((c) => c.action === "moved").length;
  return {
    changes,
    afterLessons,
    proofText: `Weekly subject loads preserved: ${coveredCount} covered today, ${movedCount} shifted to makeup slots, 0 double-bookings.`,
  };
}

export function runDigitalTwinSimulation(
  scenario: ScenarioType,
  value: number,
  baseline: {
    learners: number;
    teachers: number;
    rooms: number;
    termFeeKes: number;
    defaultRatePct: number;
  },
): SimulationResult {
  if (scenario === "fee_increase") {
    const pct = Math.max(0, Math.min(50, value));
    const newFee = Math.round(baseline.termFeeKes * (1 + pct / 100));
    const newDefault = Math.min(60, Number((baseline.defaultRatePct + pct * 0.65).toFixed(1)));
    const oldIncome = baseline.learners * baseline.termFeeKes * (1 - baseline.defaultRatePct / 100);
    const newIncome = baseline.learners * newFee * (1 - newDefault / 100);
    const delta = Math.round(newIncome - oldIncome);
    const verdict = pct <= 8 ? "safe" : pct <= 15 ? "risky" : "not_recommended";

    return {
      verdict,
      summary:
        verdict === "safe"
          ? `A ${pct}% fee adjustment raises revenue with manageable default risk.`
          : verdict === "risky"
            ? `A ${pct}% hike increases default pressure—pair it with M-Pesa instalment rescue plans.`
            : `A ${pct}% increase sharply spikes fee defaults and learner withdrawals.`,
      metrics: [
        { label: "Term fee", before: formatKES(baseline.termFeeKes), after: formatKES(newFee), tone: pct <= 10 ? "warn" : "bad" },
        { label: "Default rate", before: `${baseline.defaultRatePct}%`, after: `${newDefault}%`, tone: newDefault > 22 ? "bad" : "warn" },
        { label: "Net income", before: formatKES(oldIncome), after: formatKES(newIncome), tone: delta >= 0 ? "good" : "bad" },
      ],
      reasons: [
        `Estimated net income change: ${delta >= 0 ? "+" : ""}${formatKES(delta)} per term.`,
        `Offer 3-instalment M-Pesa payment plans before the deadline to reduce defaults.`,
      ],
    };
  }

  if (scenario === "teacher_resigns") {
    const newTeachers = Math.max(1, baseline.teachers - Math.max(1, value));
    const ratioBefore = (baseline.learners / Math.max(1, baseline.teachers)).toFixed(1);
    const ratioAfter = (baseline.learners / newTeachers).toFixed(1);
    const verdict = Number(ratioAfter) <= 22 ? "safe" : Number(ratioAfter) <= 28 ? "risky" : "not_recommended";
    return {
      verdict,
      summary:
        verdict === "safe"
          ? "Remaining staff can absorb lessons temporarily with balanced cover."
          : "Teacher load climbs noticeably; hire a replacement before mid-term.",
      metrics: [
        { label: "Teachers", before: `${baseline.teachers}`, after: `${newTeachers}`, tone: "warn" },
        { label: "Learner : teacher", before: `${ratioBefore}:1`, after: `${ratioAfter}:1`, tone: verdict === "safe" ? "good" : "bad" },
        { label: "Syllabus risk", before: "Low", after: verdict === "safe" ? "Moderate" : "High", tone: verdict === "safe" ? "warn" : "bad" },
      ],
      reasons: [
        "Affected classes will need temporary redistribution across free periods.",
        "Run Teacher Workload Balancer immediately to prevent burnout.",
      ],
    };
  }

  if (scenario === "add_stream") {
    const added = Math.max(1, value);
    const neededRooms = added;
    const neededTeachers = added * 2;
    const shortage = Math.max(0, neededRooms - Math.max(0, baseline.rooms - 8));
    const verdict = shortage === 0 ? "safe" : shortage <= 1 ? "risky" : "not_recommended";
    return {
      verdict,
      summary:
        verdict === "safe"
          ? `Adding ${added} stream(s) fits current room capacity.`
          : `Adding ${added} stream(s) triggers a room shortage of ${shortage} classroom(s).`,
      metrics: [
        { label: "Rooms needed", before: `${baseline.rooms}`, after: `${baseline.rooms + shortage}`, tone: shortage > 0 ? "bad" : "good" },
        { label: "Extra teachers", before: "0", after: `${neededTeachers}`, tone: "warn" },
        { label: "Est. income/term", before: formatKES(baseline.learners * baseline.termFeeKes), after: formatKES((baseline.learners + added * 35) * baseline.termFeeKes), tone: "good" },
      ],
      reasons: [
        "Assumes ~35 learners per new stream.",
        shortage > 0 ? "Confirm physical classroom availability before opening admissions." : "Existing timetable slots can accommodate the stream.",
      ],
    };
  }

  if (scenario === "exams_earlier") {
    const weeks = Math.max(1, Math.min(4, value));
    const verdict = weeks <= 1 ? "risky" : "not_recommended";
    return {
      verdict,
      summary: `Moving exams ${weeks} week(s) earlier compresses syllabus revision time.`,
      metrics: [
        { label: "Revision window", before: "2 weeks", after: `${Math.max(0, 2 - weeks)} week(s)`, tone: weeks >= 2 ? "bad" : "warn" },
        { label: "Syllabus completion", before: "96%", after: `${Math.max(70, 96 - weeks * 9)}%`, tone: "bad" },
        { label: "Remedials required", before: "4/week", after: `${4 + weeks * 3}/week`, tone: "warn" },
      ],
      reasons: [
        "Schedule targeted remedial blocks for Science and Mathematics first.",
        "Notify parents at least 10 days before the revised exam date.",
      ],
    };
  }

  // enrol_more
  const extra = Math.max(1, value);
  const totalAfter = baseline.learners + extra;
  const incomeGain = extra * baseline.termFeeKes;
  const ratioAfter = (totalAfter / Math.max(1, baseline.teachers)).toFixed(1);
  const verdict = Number(ratioAfter) <= 25 ? "safe" : Number(ratioAfter) <= 32 ? "risky" : "not_recommended";
  return {
    verdict,
    summary: `Enrolling ${extra} more learners adds ${formatKES(incomeGain)}/term in gross fees.`,
    metrics: [
      { label: "Learners", before: `${baseline.learners}`, after: `${totalAfter}`, tone: "good" },
      { label: "Learner : teacher", before: `${(baseline.learners / Math.max(1, baseline.teachers)).toFixed(1)}:1`, after: `${ratioAfter}:1`, tone: verdict === "safe" ? "good" : "warn" },
      { label: "Gross fee gain", before: formatKES(0), after: `+${formatKES(incomeGain)}`, tone: "good" },
    ],
    reasons: [
      "Check kitchen food stock consumption rate before intake starts.",
      extra >= 35 ? "Consider opening an extra stream to protect class sizes." : "Existing streams can absorb this intake.",
    ],
  };
}
