import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { SCHOOL_MODULES, TEACHER_MODULES } from "./staff-modules";

export { SCHOOL_MODULES, TEACHER_MODULES };

export type HoiAccess = { grade_ids: string[] | null; modules: string[] | null } | null;

/** Canonical mapping from route paths to school module keys */
export const ROUTE_MODULE: Record<string, string> = {
  "/autopilot": "autopilot",
  "/autopilot/brief": "autopilot",
  "/autopilot/timetable-healer": "autopilot",
  "/autopilot/fee-rescue": "autopilot",
  "/autopilot/early-warning": "autopilot",
  "/autopilot/workload": "autopilot",
  "/autopilot/simulator": "autopilot",
  "/autopilot/settings": "autopilot",
  "/students": "learners",
  "/attendance": "attendance",
  "/id-cards": "id_cards",
  "/marks": "exams_marks",
  "/exams": "exam_analytics",
  "/reports": "report_cards",
  "/fees": "fees_finance",
  "/library": "library",
  "/assets": "assets",
  "/gate-mode": "gate_mode",
  "/bus-mode": "bus_mode",
  "/timetable": "timetable",
  "/timetable-settings": "timetable_settings",
  "/homework": "homework",
  "/promotions": "promotions",
  "/teachers": "teachers",
  "/payroll": "payroll",
  "/settings": "settings",
  "/users": "users_schools",
};

/** Disabled module keys + disabled grade ids for a school. */
export type SchoolAccess = { disabledModules: string[]; disabledGrades: string[] };

export async function fetchSchoolAccess(schoolId: string): Promise<SchoolAccess> {
  const [m, g] = await Promise.all([
    supabase.from("school_module_access").select("module_key, is_enabled").eq("school_id", schoolId),
    supabase.from("school_grade_access").select("grade_id, is_enabled").eq("school_id", schoolId),
  ]);
  return {
    disabledModules: (m.data ?? []).filter((r) => !r.is_enabled).map((r) => r.module_key),
    disabledGrades: (g.data ?? []).filter((r) => !r.is_enabled).map((r) => r.grade_id),
  };
}

export function useSchoolAccess(schoolId?: string | null) {
  return useQuery({
    queryKey: ["school-access", schoolId],
    enabled: !!schoolId,
    queryFn: () => fetchSchoolAccess(schoolId!),
  });
}

/**
 * Filters out grades disabled for this school. For HOIs/teachers,
 * narrows to assigned grades. Super Admin bypasses all restrictions.
 */
export async function onlyEnabledGrades<T extends { id: string }>(
  schoolId: string,
  rows: T[],
): Promise<T[]> {
  const { data: isSuper } = await supabase.rpc("is_superadmin");
  if (isSuper) return rows;

  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return [];

  const [{ disabledGrades }, mine] = await Promise.all([
    fetchSchoolAccess(schoolId),
    supabase.from("hoi_access").select("grade_ids").eq("user_id", u.user.id).eq("school_id", schoolId).maybeSingle(),
  ]);

  const granted = ((mine.data as { grade_ids?: string[] } | null)?.grade_ids ?? []) as string[];
  return rows.filter(
    (r) => !disabledGrades.includes(r.id) && (granted.length === 0 || granted.includes(r.id)),
  );
}

/** Access rules saved for this Head of Institution / teacher */
export function useHoiAccess(userId?: string | null) {
  return useQuery({
    queryKey: ["hoi-access", userId],
    enabled: !!userId,
    queryFn: async () =>
      ((
        await supabase
          .from("hoi_access")
          .select("grade_ids, modules")
          .eq("user_id", userId!)
          .maybeSingle()
      ).data ?? null) as HoiAccess,
  });
}

/** Routes reserved for school administrators (Super Admin or HOI) */
export const ADMIN_ROUTES = [
  "/autopilot/brief",
  "/autopilot/timetable-healer",
  "/autopilot/workload",
  "/autopilot/simulator",
  "/autopilot/settings",
  "/promotions",
  "/settings",
  "/teachers",
  "/timetable-settings",
  "/payroll",
];

export function canUseRoute(
  route: string,
  isSuper: boolean,
  access: HoiAccess,
  roles: string[] = [],
  school: SchoolAccess | null = null,
): boolean {
  // Super Admin has unrestricted access everywhere
  if (isSuper) return true;

  // Global user management is restricted to Super Admin
  if (route === "/users") return false;

  // Administrative routes require HOI or Super Admin role
  if (ADMIN_ROUTES.includes(route) && !roles.includes("hoi") && !roles.includes("superadmin")) {
    return false;
  }

  // Check if school disabled this module globally (including Autopilot sub-routes)
  const mod = ROUTE_MODULE[route];
  const schoolKey = SCHOOL_MODULES.find((m) => m.route === route)?.key ?? mod;
  if (schoolKey && school?.disabledModules.includes(schoolKey)) {
    return false;
  }

  // Dashboard is accessible to all verified school staff
  if (route === "/dashboard") return true;

  // Class teachers can always open Early Warning for their own learners
  if (route === "/autopilot/early-warning" && roles.includes("teacher")) {
    return true;
  }

  if (!mod && !schoolKey) return true;

  const mods = access?.modules ?? null;
  // If no granular module access is configured, allow HOIs by default, restrict teachers
  if (!mods || mods.length === 0) {
    return roles.includes("hoi") || !roles.includes("teacher");
  }

  return (!!mod && mods.includes(mod)) || (!!schoolKey && mods.includes(schoolKey));
}

export function useAllowedGrades(
  schoolId?: string | null,
  isSuper = false,
  access: HoiAccess = null,
) {
  const allowed = access?.grade_ids ?? null;
  return useQuery({
    queryKey: ["grades", schoolId, isSuper ? "all" : (allowed ?? []).join(",")],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("grades")
        .select("id, name, band, level_order")
        .eq("school_id", schoolId!)
        .order("level_order");
      const rows = data ?? [];
      if (isSuper) return rows;
      const enabled = await onlyEnabledGrades(schoolId!, rows);
      if (!allowed || allowed.length === 0) return enabled;
      return enabled.filter((g) => allowed.includes(g.id));
    },
  });
}

export async function onlyMySubjects<T extends { id: string }>(gradeId: string, rows: T[]): Promise<T[]> {
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return [];

  const [{ data: roles }, { data: isClassTeacher }] = await Promise.all([
    supabase.from("user_roles").select("role").eq("user_id", u.user.id),
    supabase.rpc("is_class_teacher", { _grade_id: gradeId }),
  ]);

  const r = (roles ?? []).map((x) => x.role as string);
  if (r.includes("superadmin") || r.includes("hoi") || isClassTeacher) return rows;

  const { data: t } = await supabase.from("teachers").select("id").eq("user_id", u.user.id).maybeSingle();
  if (!t) return [];

  const { data: ts } = await supabase
    .from("teacher_subjects")
    .select("subject_id")
    .eq("teacher_id", t.id)
    .eq("grade_id", gradeId);

  const ids = new Set((ts ?? []).map((x) => x.subject_id));
  if (ids.size === 0) return [];
  return rows.filter((s) => ids.has(s.id));
}
