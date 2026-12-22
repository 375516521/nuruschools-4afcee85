import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Normalize phone to Kenyan E.164 (+254XXXXXXXXX)
export function formatKenyanPhone(phone: string): string | null {
  const clean = phone.replace(/\D/g, "");
  if (clean.startsWith("254") && clean.length === 12) return `+${clean}`;
  if (clean.startsWith("0") && clean.length === 10) return `+254${clean.slice(1)}`;
  if ((clean.startsWith("7") || clean.startsWith("1")) && clean.length === 9) return `+254${clean}`;
  return null;
}

export function calculateSmsUnits(message: string): number {
  const len = message.length;
  if (len === 0) return 1;
  return Math.ceil(len / 160);
}

// 1. Fetch SMS Balance
export const getSmsBalance = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { schoolId: string }) => z.object({ schoolId: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const { supabase } = context;
    const { data: res, error } = await supabase
      .from("sms_credits" as any)
      .select("balance, total_allocated")
      .eq("school_id", data.schoolId)
      .maybeSingle();

    if (error) return { balance: 0, total_allocated: 0 };
    return res ?? { balance: 0, total_allocated: 0 };
  });

// 2. Request SMS Top-Up (School HOI / Admin)
export const requestSmsTopup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { schoolId: string; requestedCredits: number; paymentReference: string }) =>
    z.object({
      schoolId: z.string().uuid(),
      requestedCredits: z.number().min(50),
      paymentReference: z.string().min(3),
    }).parse(d)
  )
  .handler(async ({ context, data }) => {
    const { supabase, userId } = context;

    const { data: settings } = await supabase
      .from("system_sms_settings" as any)
      .select("cost_per_sms")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const rate = Number((settings as any)?.cost_per_sms ?? 1.0);
    const amountKes = data.requestedCredits * rate;

    const { data: req, error } = await supabase
      .from("sms_topup_requests" as any)
      .insert({
        school_id: data.schoolId,
        requested_credits: data.requestedCredits,
        amount_kes: amountKes,
        payment_reference: data.paymentReference.trim().toUpperCase(),
        requested_by: userId,
        status: "pending",
      })
      .select()
      .single();

    if (error) throw new Error(error.message);
    return req;
  });

// 3. Approve SMS Top-Up (Super Admin)
export const approveSmsTopup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: { requestId: string; status: "approved" | "rejected" }) =>
    z.object({
      requestId: z.string().uuid(),
      status: z.enum(["approved", "rejected"]),
    }).parse(d)
  )
  .handler(async ({ context, data }) => {
    const { supabase } = context;

    const { data: req, error: fetchErr } = await supabase
      .from("sms_topup_requests" as any)
      .select("*")
      .eq("id", data.requestId)
      .single();

    if (fetchErr || !req) throw new Error("Top-up request not found.");
    if ((req as any).status !== "pending") throw new Error("Request already processed.");

    if (data.status === "approved") {
      const { data: existing } = await supabase
        .from("sms_credits" as any)
        .select("balance, total_allocated")
        .eq("school_id", (req as any).school_id)
        .maybeSingle();

      if (existing) {
        await supabase
          .from("sms_credits" as any)
          .update({
            balance: Number((existing as any).balance || 0) + Number((req as any).requested_credits),
            total_allocated: Number((existing as any).total_allocated || 0) + Number((req as any).requested_credits),
            updated_at: new Date().toISOString(),
          })
          .eq("school_id", (req as any).school_id);
      } else {
        await supabase.from("sms_credits" as any).insert({
          school_id: (req as any).school_id,
          balance: Number((req as any).requested_credits),
          total_allocated: Number((req as any).requested_credits),
        });
      }
    }

    const { error: updateErr } = await supabase
      .from("sms_topup_requests" as any)
      .update({
        status: data.status,
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.requestId);

    if (updateErr) throw new Error(updateErr.message);
    return { ok: true };
  });

// 4. Send Bulk SMS via Africa's Talking
export const sendPersonalizedBulkSms = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((d: {
    schoolId: string;
    recipients: Array<{
      studentId?: string;
      phone: string;
      recipientName: string;
      message: string;
      category: "fee_balance" | "exam_marks" | "reminder" | "general";
    }>;
  }) =>
    z.object({
      schoolId: z.string().uuid(),
      recipients: z.array(
        z.object({
          studentId: z.string().uuid().optional(),
          phone: z.string(),
          recipientName: z.string(),
          message: z.string(),
          category: z.enum(["fee_balance", "exam_marks", "reminder", "general"]),
        })
      ),
    }).parse(d)
  )
  .handler(async ({ context, data }) => {
    const { supabase, userId } = context;

    if (data.recipients.length === 0) throw new Error("No recipients provided.");

    const { data: canAccessSchool, error: accessError } = await supabase.rpc("in_my_school", {
      _school: data.schoolId,
    });
    if (accessError || canAccessSchool !== true) {
      throw new Error("You do not have permission to send SMS for this school.");
    }

    const studentIds = [...new Set(data.recipients.flatMap((recipient) => recipient.studentId ? [recipient.studentId] : []))];
    const studentsById = new Map<string, { guardian_phone: string | null }>();
    for (let start = 0; start < studentIds.length; start += 500) {
      const batch = studentIds.slice(start, start + 500);
      const { data: students, error: studentsError } = await supabase
        .from("students")
        .select("id, guardian_phone")
        .eq("school_id", data.schoolId)
        .in("id", batch);
      if (studentsError) throw new Error("Could not verify the SMS recipients for this school.");
      for (const student of students ?? []) studentsById.set(student.id, student);
    }

    for (const recipient of data.recipients) {
      if (!recipient.studentId) continue;
      const student = studentsById.get(recipient.studentId);
      const expectedPhone = student?.guardian_phone ? formatKenyanPhone(student.guardian_phone) : null;
      const recipientPhone = formatKenyanPhone(recipient.phone);
      if (!student || !expectedPhone || recipientPhone !== expectedPhone) {
        throw new Error("A selected parent phone could not be verified against its learner record.");
      }
    }

    const { data: settings } = await supabase
      .from("system_sms_settings" as any)
      .select("*")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!settings || !(settings as any).at_username || !(settings as any).at_api_key) {
      throw new Error("SMS Gateway is not configured. Super Admin must enter Africa's Talking credentials in Settings.");
    }

    const totalUnitsNeeded = data.recipients.reduce(
      (acc, r) => acc + calculateSmsUnits(r.message),
      0
    );

    const { data: deducted, error: rpcErr } = await supabase.rpc(
      "deduct_school_sms_credits" as any,
      { _school_id: data.schoolId, _units: totalUnitsNeeded }
    );

    if (rpcErr || !deducted) {
      throw new Error(`Insufficient SMS credits. Required: ${totalUnitsNeeded} units. Please top up your wallet.`);
    }

    const isSandbox = !!(settings as any).is_sandbox;
    const atUrl = isSandbox
      ? "https://api.sandbox.africastalking.com/version1/messaging"
      : "https://api.africastalking.com/version1/messaging";

    const atUsername = (settings as any).at_username;
    const atApiKey = (settings as any).at_api_key;
    const senderId = (settings as any).default_sender_id;

    let successful = 0;
    let failed = 0;

    for (const r of data.recipients) {
      const e164 = formatKenyanPhone(r.phone);
      const units = calculateSmsUnits(r.message);

      if (!e164) {
        failed++;
        await supabase.from("sms_logs" as any).insert({
          school_id: data.schoolId,
          student_id: r.studentId || null,
          recipient_phone: r.phone,
          recipient_name: r.recipientName,
          message: r.message,
          category: r.category,
          units,
          status: "failed",
          error_message: "Invalid Kenyan phone number format",
          sent_by: userId,
        });
        continue;
      }

      try {
        const params = new URLSearchParams();
        params.append("username", atUsername);
        params.append("to", e164);
        params.append("message", r.message);
        if (senderId && senderId.trim().length > 0 && !isSandbox) {
          params.append("from", senderId.trim());
        }

        const res = await fetch(atUrl, {
          method: "POST",
          headers: {
            apiKey: atApiKey,
            Accept: "application/json",
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: params.toString(),
        });

        const json = await res.json();
        const atRecipient = json?.SMSMessageData?.Recipients?.[0];
        const isSuccess = atRecipient?.status === "Success" || atRecipient?.statusCode === 101;

        if (isSuccess) successful++;
        else failed++;

        await supabase.from("sms_logs" as any).insert({
          school_id: data.schoolId,
          student_id: r.studentId || null,
          recipient_phone: e164,
          recipient_name: r.recipientName,
          message: r.message,
          category: r.category,
          units,
          status: isSuccess ? "delivered" : "failed",
          at_message_id: atRecipient?.messageId || null,
          error_message: isSuccess ? null : (atRecipient?.status || "Dispatch error"),
          sent_by: userId,
        });
      } catch (err: any) {
        failed++;
        await supabase.from("sms_logs" as any).insert({
          school_id: data.schoolId,
          student_id: r.studentId || null,
          recipient_phone: e164,
          recipient_name: r.recipientName,
          message: r.message,
          category: r.category,
          units,
          status: "failed",
          error_message: err.message,
          sent_by: userId,
        });
      }
    }

    return { total: data.recipients.length, successful, failed, unitsDeducted: totalUnitsNeeded };
  });
