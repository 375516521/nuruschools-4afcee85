import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function assertSchoolAdmin(
  supabase: any,
  userId: string,
  schoolId: string,
) {
  const { data: roles } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  const list = (roles ?? []).map((r: { role: string }) => r.role);
  if (list.includes("superadmin")) return true;

  const { data: isAdmin } = await supabase.rpc("is_school_admin", {
    _school: schoolId,
  });
  if (!isAdmin) {
    throw new Error("Only the Head of Institution or Super Admin can perform this action.");
  }
  return true;
}

export const decideAutopilotAction = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      actionId: z.string().uuid(),
      schoolId: z.string().uuid(),
      decision: z.enum(["approve", "reject", "edit"]),
      recommendation: z.string().min(3).max(500).optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    await assertSchoolAdmin(context.supabase, context.userId, data.schoolId);

    const { data: existing, error: fetchErr } = await context.supabase
      .from("autopilot_actions")
      .select("id, title, problem, recommendation, status")
      .eq("id", data.actionId)
      .eq("school_id", data.schoolId)
      .single();

    if (fetchErr || !existing) {
      throw new Error("Action card not found.");
    }

    const now = new Date().toISOString();
    const nextStatus =
      data.decision === "approve"
        ? "executed"
        : data.decision === "reject"
          ? "rejected"
          : "pending";

    const updatePayload: Record<string, unknown> = {
      status: nextStatus,
      updated_at: now,
    };
    if (data.recommendation) {
      updatePayload.recommendation = data.recommendation;
    }
    if (data.decision === "approve") {
      updatePayload.approved_by = context.userId;
      updatePayload.executed_at = now;
    }

    const { error: updErr } = await context.supabase
      .from("autopilot_actions")
      .update(updatePayload)
      .eq("id", data.actionId)
      .eq("school_id", data.schoolId);

    if (updErr) throw new Error(updErr.message);

    await context.supabase.from("autopilot_audit_log").insert({
      school_id: data.schoolId,
      action_id: data.actionId,
      event:
        data.decision === "approve"
          ? "action_executed"
          : data.decision === "reject"
            ? "action_rejected"
            : "action_edited",
      problem_detected: existing.problem,
      action_taken: data.recommendation ?? existing.recommendation,
      details: `${existing.title} — ${data.decision.toUpperCase()} by user.`,
      result:
        data.decision === "approve"
          ? "Approved and executed"
          : data.decision === "reject"
            ? "Rejected by HOI"
            : "Updated and returned to queue",
      user_id: context.userId,
    });

    return { ok: true, status: nextStatus };
  });

export const approveAllAutopilotActions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ schoolId: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    await assertSchoolAdmin(context.supabase, context.userId, data.schoolId);

    const { data: pending, error } = await context.supabase
      .from("autopilot_actions")
      .select("id, title, problem, recommendation")
      .eq("school_id", data.schoolId)
      .eq("status", "pending");

    if (error) throw new Error(error.message);
    if (!pending || pending.length === 0) return { ok: true, count: 0 };

    const now = new Date().toISOString();
    const ids = pending.map((p: { id: string }) => p.id);

    const { error: updErr } = await context.supabase
      .from("autopilot_actions")
      .update({
        status: "executed",
        approved_by: context.userId,
        executed_at: now,
      })
      .in("id", ids)
      .eq("school_id", data.schoolId);

    if (updErr) throw new Error(updErr.message);

    await context.supabase.from("autopilot_audit_log").insert(
      pending.map((p: { id: string; title: string; problem: string; recommendation: string }) => ({
        school_id: data.schoolId,
        action_id: p.id,
        event: "bulk_approve_executed",
        problem_detected: p.problem,
        action_taken: p.recommendation,
        details: `Approved via Morning Brief: ${p.title}`,
        result: "Executed",
        user_id: context.userId,
      })),
    );

    return { ok: true, count: pending.length };
  });

export const saveAutopilotSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      school_id: z.string().uuid(),
      morning_brief_enabled: z.boolean(),
      morning_brief_time: z.string().min(4).max(8),
      morning_brief_channel: z.enum(["whatsapp", "sms", "both"]),
      brief_recipients: z.array(z.string()).default(["hoi", "deputy", "bursar"]),
      auto_fee_reminders: z.boolean(),
      auto_cover_proposals: z.boolean(),
      auto_flag_learners: z.boolean(),
      auto_execute_low_risk: z.boolean(),
    }),
  )
  .handler(async ({ data, context }) => {
    await assertSchoolAdmin(context.supabase, context.userId, data.school_id);

    const { error } = await context.supabase
      .from("autopilot_settings")
      .upsert(data, { onConflict: "school_id" });

    if (error) throw new Error(error.message);

    await context.supabase.from("autopilot_audit_log").insert({
      school_id: data.school_id,
      event: "settings_updated",
      action_taken: "Updated Autopilot automation and Morning Brief preferences",
      result: "Saved",
      user_id: context.userId,
    });

    return { ok: true };
  });
