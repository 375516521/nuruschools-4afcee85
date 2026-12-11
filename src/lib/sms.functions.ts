import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Normalize phone to E.164: +254XXXXXXXXX
export function formatKenyanPhone(phone: string): string | null {
  const clean = phone.replace(/\D/g, "");
  if (clean.startsWith("254") && clean.length === 12) {
    return `+${clean}`;
  }
  if (clean.startsWith("0") && clean.length === 10) {
    return `+254${clean.slice(1)}`;
  }
  if (clean.startsWith("7") && clean.length === 9) {
    return `+254${clean}`;
  }
  if (clean.startsWith("1") && clean.length === 9) {
    return `+254${clean}`;
  }
  return null;
}

// Estimate SMS units (160 characters per standard SMS)
export function calculateSmsUnits(message: string): number {
  const len = message.length;
  if (len === 0) return 1;
  return Math.ceil(len / 160);
}

// 1. Fetch SMS Balance
export const getSmsBalance = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(z.object({ schoolId: z.string().uuid() }))
  .handler(async ({ context, input }) => {
    const { supabase } = context;
    const { data, error } = await supabase
      .from("sms_credits")
      .select("balance, total_allocated")
      .eq("school_id", input.schoolId)
      .maybeSingle();

    if (error) throw new Error(error.message);
    return data ?? { balance: 0, total_allocated: 0 };
  });

// 2. Request SMS Top-Up (School)
export const requestSmsTopup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      schoolId: z.string().uuid(),
      requestedCredits: z.number().min(50),
      paymentReference: z.string().min(3),
    })
  )
  .handler(async ({ context, input }) => {
    const { supabase, userId } = context;

    // Get price per SMS from master settings
    const { data: settings } = await supabase
      .from("system_sms_settings")
      .select("cost_per_sms")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const rate = Number(settings?.cost_per_sms ?? 1.0);
    const amountKes = input.requestedCredits * rate;

    const { data, error } = await supabase
      .from("sms_topup_requests")
      .insert({
        school_id: input.schoolId,
        requested_credits: input.requestedCredits,
        amount_kes: amountKes,
        payment_reference: input.paymentReference.trim().toUpperCase(),
        requested_by: userId,
        status: "pending",
      })
      .select()
      .single();

    if (error) throw new Error(error.message);
    return data;
  });

// 3. Approve SMS Top-Up (Super Admin Only)
export const approveSmsTopup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      requestId: z.string().uuid(),
      status: z.enum(["approved", "rejected"]),
    })
  )
  .handler(async ({ context, input }) => {
    const { supabase, userId } = context;

    const { data: req, error: fetchErr } = await supabase
      .from("sms_topup_requests")
      .select("*")
      .eq("id", input.requestId)
      .single();

    if (fetchErr || !req) throw new Error("Top-up request not found.");
    if (req.status !== "pending") throw new Error("Request already processed.");

    if (input.status === "approved") {
      // 1. Update wallet balance
      const { data: existing } = await supabase
        .from("sms_credits")
        .select("balance, total_allocated")
        .eq("school_id", req.school_id)
        .maybeSingle();

      if (existing) {
        await supabase
          .from("sms_credits")
          .update({
            balance: existing.balance + req.requested_credits,
            total_allocated: existing.total_allocated + req.requested_credits,
            updated_at: new Date().toISOString(),
          })
          .eq("school_id", req.school_id);
      } else {
        await supabase.from("sms_credits").insert({
          school_id: req.school_id,
          balance: req.requested_credits,
          total_allocated: req.requested_credits,
        });
      }
    }

    // 2. Mark request
    const { error: updateErr } = await supabase
      .from("sms_topup_requests")
      .update({
        status: input.status,
        approved_by: userId,
        approved_at: new Date().toISOString(),
      })
      .eq("id", input.requestId);

    if (updateErr) throw new Error(updateErr.message);
    return { success: true };
  });

// 4. Send Bulk SMS via Africa's Talking
export interface SmsRecipientPayload {
  studentId?: string;
  phone: string;
  recipientName: string;
  message: string;
}

export const sendPersonalizedBulkSms = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    z.object({
      schoolId: z.string().uuid(),
      category: z.enum(["fee_balance", "exam_marks", "reminder", "general"]),
      recipients: z.array(
        z.object({
          studentId: z.string().uuid().optional(),
          phone: z.string(),
          recipientName: z.string(),
          message: z.string(),
        })
      ).min(1),
    })
  )
  .handler(async ({ context, input }) => {
    const { supabase } = context;

    // 1. Fetch Africa's Talking Master Settings
    const { data: atSettings } = await supabase
      .from("system_sms_settings")
      .select("*")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!atSettings || !atSettings.at_username || !atSettings.at_api_key) {
      throw new Error("Africa's Talking gateway is not configured by Super Admin.");
    }

    // 2. Validate recipients & calculate total units required
    const validRecipients: Array<SmsRecipientPayload & { formattedPhone: string; units: number }> = [];
    let totalUnitsRequired = 0;

    for (const r of input.recipients) {
      const e164 = formatKenyanPhone(r.phone);
      if (e164 && r.message.trim().length > 0) {
        const units = calculateSmsUnits(r.message);
        validRecipients.push({
          ...r,
          formattedPhone: e164,
          units,
        });
        totalUnitsRequired += units;
      }
    }

    if (validRecipients.length === 0) {
      throw new Error("No valid Kenyan phone numbers found in recipient list.");
    }

    // 3. Check and atomically deduct school SMS balance
    const { data: deducted, error: rpcError } = await supabase.rpc(
      "deduct_school_sms_credits",
      {
        _school_id: input.schoolId,
        _units: totalUnitsRequired,
      }
    );

    if (rpcError || !deducted) {
      throw new Error(
        `Insufficient SMS balance. This campaign requires ${totalUnitsRequired} units. Please top up your SMS wallet.`
      );
    }

    // 4. Africa's Talking Endpoint
    const isSandbox = atSettings.is_sandbox || atSettings.at_username === "sandbox";
    const atUrl = isSandbox
      ? "https://api.sandbox.africastalking.com/version1/messaging"
      : "https://api.africastalking.com/version1/messaging";

    let successCount = 0;
    let failCount = 0;

    // Send in batches of 50 to respect AT payloads
    const BATCH_SIZE = 50;
    for (let i = 0; i < validRecipients.length; i += BATCH_SIZE) {
      const batch = validRecipients.slice(i, i + BATCH_SIZE);

      await Promise.all(
        batch.map(async (item) => {
          try {
            const params = new URLSearchParams();
            params.append("username", atSettings.at_username);
            params.append("to", item.formattedPhone);
            params.append("message", item.message);
            if (atSettings.default_sender_id && !isSandbox) {
              params.append("from", atSettings.default_sender_id);
            }

            const response = await fetch(atUrl, {
              method: "POST",
              headers: {
                Accept: "application/json",
                "Content-Type": "application/x-www-form-urlencoded",
                apiKey: atSettings.at_api_key,
              },
              body: params.toString(),
            });

            const result = await response.json();
            const atRecipient = result?.SMSMessageData?.Recipients?.[0];
            const isSuccess = atRecipient?.status === "Success";

            await supabase.from("sms_logs").insert({
              school_id: input.schoolId,
              student_id: item.studentId || null,
              recipient_phone: item.formattedPhone,
              recipient_name: item.recipientName,
              message: item.message,
              category: input.category,
              units: item.units,
              status: isSuccess ? "sent" : "failed",
              at_message_id: atRecipient?.messageId || null,
              error_message: isSuccess ? null : atRecipient?.status || "Dispatch error",
            });

            if (isSuccess) successCount++;
            else failCount++;
          } catch (err: any) {
            failCount++;
            await supabase.from("sms_logs").insert({
              school_id: input.schoolId,
              student_id: item.studentId || null,
              recipient_phone: item.formattedPhone,
              recipient_name: item.recipientName,
              message: item.message,
              category: input.category,
              units: item.units,
              status: "failed",
              error_message: err?.message || "Network dispatch failure",
            });
          }
        })
      );
    }

    return {
      totalRecipients: validRecipients.length,
      unitsDeducted: totalUnitsRequired,
      successCount,
      failCount,
    };
  });
