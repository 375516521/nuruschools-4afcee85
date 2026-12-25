/** Browser-safe canonical module catalogue shared across client and server. */
export const SCHOOL_MODULES: { key: string; route: string; label: string }[] = [
  { key: "dashboard", route: "/dashboard", label: "Dashboard" },
  { key: "autopilot", route: "/autopilot", label: "KarliSoft Autopilot" },
  { key: "learners", route: "/students", label: "Learners" },
  { key: "attendance", route: "/attendance", label: "Attendance" },
  { key: "id_cards", route: "/id-cards", label: "ID Card Centre" },
  { key: "exams_marks", route: "/marks", label: "Exams & Marks" },
  { key: "exam_analytics", route: "/exams", label: "Exam Analytics" },
  { key: "report_cards", route: "/reports", label: "Report Cards" },
  { key: "timetable", route: "/timetable", label: "Class Timetable" },
  { key: "timetable_settings", route: "/timetable-settings", label: "Timetable Settings" },
  { key: "homework", route: "/homework", label: "Homework" },
  { key: "fees_finance", route: "/fees", label: "Fees & Finance" },
  { key: "library", route: "/library", label: "Library" },
  { key: "assets", route: "/assets", label: "Assets" },
  { key: "gate_mode", route: "/gate-mode", label: "Gate Mode" },
  { key: "bus_mode", route: "/bus-mode", label: "Bus Mode" },
  { key: "promotions", route: "/promotions", label: "Promotions" },
  { key: "teachers", route: "/teachers", label: "Teachers" },
  { key: "payroll", route: "/payroll", label: "Payroll & Expenses" },
  { key: "settings", route: "/settings", label: "Settings" },
  { key: "users_schools", route: "/users", label: "Users & Accounts" },
];

/** Modules available for assignment to teachers (excludes high-level admin settings). */
export const TEACHER_MODULES = SCHOOL_MODULES.filter(
  (m) =>
    ![
      "dashboard",
      "autopilot",
      "settings",
      "users_schools",
      "promotions",
      "teachers",
      "payroll",
      "timetable_settings",
    ].includes(m.key),
);
