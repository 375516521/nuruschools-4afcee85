import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";

// ---------- Helpers ----------

function friendlyDbError(message: string, fallback: string): Error {
  const m = (message || "").toLowerCase();
  if (m.includes("duplicate key") || m.includes("unique constraint")) {
    if (m.includes("username")) return new Error("That username is already taken.");
    if (m.includes("email")) return new Error("This email already has an account.");
    return new Error("This record already exists.");
  }
  if (m.includes("foreign key") || m.includes("violates")) {
    return new Error("One of the selected grades / subjects no longer exists. Refresh and try again.");
  }
  if (m.includes("row-level") || m.includes("permission")) {
    return new Error("You don't have permission to do this.");
  }
  return new Error(fallback || message || "Something went wrong. Try again.");
}

async function getMyRoles(supabase: any, userId: string) {
  const [{ data: isSuper }, { data: isHoi }, { data: profile }] = await Promise.all([
    supabase.rpc("has_role", { _user_id: userId, _role: "superadmin" }),
    supabase.rpc("has_role", { _user_id: userId, _role: "hoi" }),
    supabase.from("profiles").select("school_id").eq("id", userId).maybeSingle(),
  ]);
  return { isSuper: !!isSuper, isHoi: !!isHoi, mySchoolId: profile?.school_id as string | undefined };
}

function requireSameSchool(
  isSuper: boolean,
  isHoi: boolean,
  mySchoolId: string | undefined,
  schoolId: string,
  msg = "You can only manage staff in your own school.",
) {
  if (!isSuper && (!isHoi || mySchoolId !== schoolId)) throw new Error(msg);
}

const strongPassword = z
  .string()
  .min(8, "Password must be at least 8 characters.")
  .max(72)
  .regex(/[A-Z]/, "Password must include an uppercase letter.")
  .regex(/[a-z]/, "Password must include a lowercase letter.")
  .regex(/[0-9]/, "Password must include a number.")
  .regex(/[^A-Za-z0-9]/, "Password must include a symbol (e.g. ! @ #).");

// ---------- 1. Update Staff Access ----------

const staffAccessSchema = z.object({
  user_id: z.string().uuid(),
  school_id: z.string().uuid(),
  grade_ids: z.array(z.string().uuid()).max(50).default([]),
  modules: z.array(z.string().max(50)).max(50).default([]),
});

export const updateStaffAccess = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => {
    try {
      return staffAccessSchema.parse(input);
    } catch {
      throw new Error("Invalid access details. Refresh and try again.");
    }
  })
  .handler(async ({ data, context }) => {
    const { isSuper, isHoi, mySchoolId } = await getMyRoles(context.supabase, context.userId);
    requireSameSchool(isSuper, isHoi, mySchoolId, data.school_id);

    const wanted = (isSuper ? ["hoi", "teacher"] : ["teacher"]) as ("hoi" | "teacher")[];
    const { data: targetRoles } = await context.supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", data.user_id)
      .eq("school_id", data.school_id)
      .in("role", wanted);

    if (!targetRoles?.length) throw new Error("That person is not on this school's staff.");
    const isTargetHoi = targetRoles.some((r) => r.role === "hoi");

    // Teachers require at least one grade; HOIs do not require specific classroom grades
    if (!isTargetHoi && data.grade_ids.length === 0) {
      throw new Error("Select at least one grade for this teacher.");
    }
    if (data.modules.length === 0) {
      throw new Error("Select at least one module for this member of staff.");
    }

    if (data.grade_ids.length > 0) {
      const { data: g, error: gErr } = await context.supabase
        .from("grades")
        .select("id")
        .eq("school_id", data.school_id)
        .in("id", data.grade_ids);
      if (gErr) throw friendlyDbError(gErr.message, "Could not check grades.");
      if ((g ?? []).length !== new Set(data.grade_ids).size) {
        throw new Error("All grades must belong to this school.");
      }

      if (!isSuper) {
        const { data: mine } = await context.supabase
          .from("hoi_access")
          .select("grade_ids")
          .eq("user_id", context.userId)
          .eq("school_id", data.school_id)
          .maybeSingle();
        const allowed = mine?.grade_ids ?? [];
        if (allowed.length && data.grade_ids.some((id) => !allowed.includes(id))) {
          throw new Error("You can only assign grades you have access to.");
        }
      }
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("hoi_access").upsert(
      {
        user_id: data.user_id,
        school_id: data.school_id,
        grade_ids: data.grade_ids,
        modules: data.modules,
      },
      { onConflict: "user_id,school_id" },
    );
    if (error) throw friendlyDbError(error.message, "Could not save access rules.");

    if (data.grade_ids.length) {
      const { error: ctErr } = await supabaseAdmin
        .from("class_teachers")
        .delete()
        .eq("teacher_user_id", data.user_id)
        .not("grade_id", "in", `(${data.grade_ids.join(",")})`);
      if (ctErr) throw friendlyDbError(ctErr.message, "Could not clean up class-teacher assignments.");
    }

    await supabaseAdmin.from("audit_logs").insert({
      school_id: data.school_id,
      user_id: context.userId,
      action: "staff_access_updated",
      entity: "hoi_access",
      entity_id: data.user_id,
    });

    return { ok: true as const };
  });

// ---------- 2. Create Teacher (3 Fields: Name, Username, Password) ----------

const teacherSchema = z.object({
  school_id: z.string().uuid(),
  full_name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(120).optional().nullable(),
  username: z
    .string()
    .trim()
    .min(3)
    .max(40)
    .regex(/^[a-z0-9._-]+$/i, "Letters, numbers, dot, dash and underscore only")
    .optional()
    .nullable(),
  password: strongPassword,
  phone: z.string().trim().max(20).optional().nullable(),
  tsc_number: z.string().trim().max(30).optional().nullable(),
  subject_ids: z.array(z.string().uuid()).max(60).default([]),
  grade_ids: z.array(z.string().uuid()).max(20).default([]),
  modules: z.array(z.string().max(30)).max(20).default([]),
  class_teacher_grade_id: z.string().uuid().optional().nullable(),
  class_teacher_stream_id: z.string().uuid().optional().nullable(),
});

export const createTeacherAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => {
    try {
      return teacherSchema.parse(input);
    } catch (e: any) {
      const issue = e?.issues?.[0];
      if (issue?.path?.includes("password")) {
        throw new Error(issue?.message ?? "Password: 8+ chars, uppercase, lowercase, number, and symbol.");
      }
      if (issue?.path?.includes("email")) throw new Error("Enter a valid email address.");
      if (issue?.path?.includes("username")) {
        throw new Error("Username: letters, numbers, dot, dash and underscore only, 3-40 chars.");
      }
      if (issue?.path?.includes("full_name")) throw new Error("Enter the teacher's full name.");
      throw new Error("Check the form and try again.");
    }
  })
  .handler(async ({ data, context }) => {
    if (!data.username?.trim()) throw new Error("Enter a username.");

    const { isSuper, isHoi, mySchoolId } = await getMyRoles(context.supabase, context.userId);
    requireSameSchool(isSuper, isHoi, mySchoolId, data.school_id, "You can only create teachers in your own school.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const username = data.username.trim().toLowerCase();
    const email = data.email?.trim().toLowerCase() || `${username}@school.local`;

    const { data: existingUser } = await supabaseAdmin
      .from("profiles")
      .select("id")
      .eq("username", username)
      .maybeSingle();

    if (existingUser) throw new Error("That username is already taken. Please choose another.");

    const { data: authData, error: authErr } = await supabaseAdmin.auth.admin.createUser({
      email,
      password: data.password,
      email_confirm: true,
      user_metadata: { full_name: data.full_name, username },
    });

    if (authErr) throw friendlyDbError(authErr.message, "Could not create user account.");
    const newUserId = authData.user.id;

    // Profile, Teacher & Role rows (with error checks + rollback)
    const { error: pErr } = await supabaseAdmin.from("profiles").upsert({
      id: newUserId,
      full_name: data.full_name,
      username,
      email,
      phone: data.phone || null,
      school_id: data.school_id,
      title: "Teacher",
    });
    if (pErr) {
      await supabaseAdmin.auth.admin.deleteUser(newUserId).catch(() => {});
      throw friendlyDbError(pErr.message, "Could not save teacher profile.");
    }

    const { error: tErr } = await supabaseAdmin.from("teachers").insert({
      id: newUserId,
      user_id: newUserId,
      school_id: data.school_id,
      full_name: data.full_name,
      email,
      phone: data.phone || null,
      tsc_number: data.tsc_number || null,
      is_active: true,
    });
    if (tErr) {
      await supabaseAdmin.auth.admin.deleteUser(newUserId).catch(() => {});
      throw friendlyDbError(tErr.message, "Could not save teacher record.");
    }

    const { error: rErr } = await supabaseAdmin.from("user_roles").insert({
      user_id: newUserId,
      school_id: data.school_id,
      role: "teacher",
    });
    if (rErr) {
      await supabaseAdmin.auth.admin.deleteUser(newUserId).catch(() => {});
      throw friendlyDbError(rErr.message, "Could not assign teacher role.");
    }

    await supabaseAdmin.from("audit_logs").insert({
      school_id: data.school_id,
      user_id: context.userId,
      action: "teacher_created",
      entity: "teachers",
      entity_id: newUserId,
    });

    return { ok: true as const, userId: newUserId };
  });

// ---------- 3. Update Teacher Access ----------

export const updateTeacherAccess = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        teacher_id: z.string().uuid(),
        school_id: z.string().uuid(),
        grade_ids: z.array(z.string().uuid()),
        modules: z.array(z.string()),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { isSuper, isHoi, mySchoolId } = await getMyRoles(context.supabase, context.userId);
    requireSameSchool(isSuper, isHoi, mySchoolId, data.school_id);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("hoi_access").upsert(
      {
        user_id: data.teacher_id,
        school_id: data.school_id,
        grade_ids: data.grade_ids,
        modules: data.modules,
      },
      { onConflict: "user_id,school_id" },
    );

    if (error) throw friendlyDbError(error.message, "Could not update teacher access.");
    return { ok: true as const };
  });

// ---------- 4. Update Teacher Details ----------

export const updateTeacherDetails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        teacher_id: z.string().uuid(),
        school_id: z.string().uuid(),
        full_name: z.string().trim().min(2).max(80),
        phone: z.string().trim().max(20).optional().nullable(),
        tsc_number: z.string().trim().max(30).optional().nullable(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { isSuper, isHoi, mySchoolId } = await getMyRoles(context.supabase, context.userId);
    requireSameSchool(isSuper, isHoi, mySchoolId, data.school_id);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const profileUpdates: Database["public"]["Tables"]["profiles"]["Update"] = {
      full_name: data.full_name,
      phone: data.phone || null,
    };
    const { error: pErr } = await supabaseAdmin
      .from("profiles")
      .update(profileUpdates)
      .eq("id", data.teacher_id);
    if (pErr) throw friendlyDbError(pErr.message, "Could not update teacher profile.");

    const teacherUpdates: Database["public"]["Tables"]["teachers"]["Update"] = {
      full_name: data.full_name,
      phone: data.phone || null,
      tsc_number: data.tsc_number || null,
    };
    const { error: tErr } = await supabaseAdmin
      .from("teachers")
      .update(teacherUpdates)
      .eq("user_id", data.teacher_id);
    if (tErr) throw friendlyDbError(tErr.message, "Could not update teacher details.");

    return { ok: true as const };
  });

// ---------- 5. Reset Teacher / HOI Passwords ----------

export const resetTeacherPassword = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        teacher_id: z.string().uuid(),
        school_id: z.string().uuid(),
        new_password: strongPassword,
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { isSuper, isHoi, mySchoolId } = await getMyRoles(context.supabase, context.userId);
    requireSameSchool(isSuper, isHoi, mySchoolId, data.school_id);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.auth.admin.updateUserById(data.teacher_id, {
      password: data.new_password,
    });
    if (error) throw new Error("Could not reset password: " + error.message);

    await supabaseAdmin.from("profiles").update({ must_change_password: true }).eq("id", data.teacher_id);
    return { ok: true as const, message: "Teacher password reset successfully." };
  });

export const resetHoiPassword = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        school_id: z.string().uuid(),
        user_id: z.string().uuid(),
        new_password: strongPassword,
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { isSuper } = await getMyRoles(context.supabase, context.userId);
    if (!isSuper) throw new Error("Only Super Admin can reset an HOI password.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.auth.admin.updateUserById(data.user_id, {
      password: data.new_password,
    });
    if (error) throw new Error("Could not reset password: " + error.message);

    await supabaseAdmin.from("profiles").update({ must_change_password: true }).eq("id", data.user_id);
    return { ok: true as const, message: "HOI password reset successfully." };
  });

export const updateHoiDetails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z
      .object({
        school_id: z.string().uuid(),
        user_id: z.string().uuid(),
        full_name: z.string().trim().min(2).max(80),
        phone: z.string().trim().max(20).optional().nullable(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const { isSuper } = await getMyRoles(context.supabase, context.userId);
    if (!isSuper) throw new Error("Only Super Admin can edit HOI details.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const updates: Database["public"]["Tables"]["profiles"]["Update"] = {
      full_name: data.full_name,
      phone: data.phone || null,
    };
    const { error } = await supabaseAdmin.from("profiles").update(updates).eq("id", data.user_id);
    if (error) throw friendlyDbError(error.message, "Could not update HOI details.");
    return { ok: true as const };
  });

export const deleteTeacher = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ teacher_id: z.string().uuid(), school_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { isSuper, isHoi, mySchoolId } = await getMyRoles(context.supabase, context.userId);
    requireSameSchool(isSuper, isHoi, mySchoolId, data.school_id);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error: tErr } = await supabaseAdmin.from("teachers").delete().eq("user_id", data.teacher_id);
    if (tErr) throw friendlyDbError(tErr.message, "Could not delete teacher record.");
    await supabaseAdmin.from("user_roles").delete().eq("user_id", data.teacher_id);
    await supabaseAdmin.auth.admin.deleteUser(data.teacher_id);
    return { ok: true as const };
  });

export const deleteHoi = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({ school_id: z.string().uuid(), user_id: z.string().uuid() }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { isSuper } = await getMyRoles(context.supabase, context.userId);
    if (!isSuper) throw new Error("Only Super Admin can remove an HOI.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("user_roles").delete().eq("user_id", data.user_id).eq("role", "hoi");
    await supabaseAdmin.auth.admin.deleteUser(data.user_id);
    return { ok: true as const };
  });
