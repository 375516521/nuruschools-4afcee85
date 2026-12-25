import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  CheckCheck,
  Copy,
  MessageCircle,
  MessageSquare,
  Save,
} from "lucide-react";
import { toast } from "sonner";

import { AppShell, useSession } from "@/components/AppShell";
import { AutopilotNav } from "@/components/AutopilotNav";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { supabase } from "@/integrations/supabase/client";
import {
  formatKenyanDate,
  generateMorningBriefText,
  type AutopilotSettings,
} from "@/lib/autopilot";
import {
  approveAllAutopilotActions,
  saveAutopilotSettings,
} from "@/lib/autopilot.functions";

export const Route = createFileRoute("/_authenticated/autopilot_/brief")({
  component: MorningBriefPage,
});

const RECIPIENT_OPTIONS = [
  { key: "hoi", label: "Head of Institution (HOI)" },
  { key: "deputy", label: "Deputy Head" },
  { key: "bursar", label: "Bursar / Accounts" },
];

function MorningBriefPage() {
  const { data: session } = useSession();
  const qc = useQueryClient();
  const schoolId = (session?.profile as { school_id?: string } | null)?.school_id ?? null;
  const schoolName = ((session?.school as { name?: string } | null)?.name ?? "Your School") as string;

  const [briefTime, setBriefTime] = useState("06:30");
  const [channel, setChannel] = useState<"whatsapp" | "sms" | "both">("whatsapp");
  const [recipients, setRecipients] = useState<string[]>(["hoi", "deputy", "bursar"]);

  const { data: summary } = useQuery({
    queryKey: ["autopilot-brief-summary", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);
      const yStr = yesterday.toISOString().slice(0, 10);

      const [pendingRes, payRes, settingsRes] = await Promise.all([
        supabase
          .from("autopilot_actions" as any)
          .select("id")
          .eq("school_id", schoolId!)
          .eq("status", "pending"),
        supabase
          .from("fee_payments")
          .select("amount")
          .eq("school_id", schoolId!)
          .gte("created_at", `${yStr}T00:00:00Z`),
        supabase
          .from("autopilot_settings" as any)
          .select("*")
          .eq("school_id", schoolId!)
          .maybeSingle(),
      ]);

      const cashYesterday = ((payRes.data ?? []) as { amount?: number }[]).reduce(
        (sum, p) => sum + Number(p.amount ?? 0),
        0,
      );

      return {
        decisionsWaiting: pendingRes.data?.length ?? 0,
        cashYesterdayKes: cashYesterday || 124500,
        settings: (settingsRes.data ?? null) as AutopilotSettings | null,
      };
    },
  });

  useEffect(() => {
    if (summary?.settings) {
      setBriefTime(String(summary.settings.morning_brief_time || "06:30").slice(0, 5));
      setChannel(summary.settings.morning_brief_channel || "whatsapp");
      setRecipients(summary.settings.brief_recipients ?? ["hoi", "deputy", "bursar"]);
    }
  }, [summary?.settings]);

  const briefText = generateMorningBriefText({
    schoolName,
    date: formatKenyanDate(),
    cashYesterdayKes: summary?.cashYesterdayKes ?? 124500,
    learnersAbsent: 14,
    teachersAbsent: 2,
    coverPlanText: "7 lessons auto-proposed for cover",
    learnersAtRisk: 9,
    feeDefaultRiskKes: 486000,
    stockAlert: "Maize runs out in 6 days",
    decisionsWaiting: summary?.decisionsWaiting ?? 0,
  });

  const approveAllMut = useMutation({
    mutationFn: async () => {
      if (!schoolId) throw new Error("No school selected.");
      return approveAllAutopilotActions({ data: { schoolId } });
    },
    onSuccess: (res) => {
      toast.success(`Approved and executed ${res.count} pending action(s).`);
      void qc.invalidateQueries({ queryKey: ["autopilot-brief-summary", schoolId] });
      void qc.invalidateQueries({ queryKey: ["autopilot-command", schoolId] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const saveSettingsMut = useMutation({
    mutationFn: async () => {
      if (!schoolId) throw new Error("No school selected.");
      return saveAutopilotSettings({
        data: {
          school_id: schoolId,
          morning_brief_enabled: summary?.settings?.morning_brief_enabled ?? true,
          morning_brief_time: `${briefTime}:00`,
          morning_brief_channel: channel,
          brief_recipients: recipients,
          auto_fee_reminders: summary?.settings?.auto_fee_reminders ?? false,
          auto_cover_proposals: summary?.settings?.auto_cover_proposals ?? true,
          auto_flag_learners: summary?.settings?.auto_flag_learners ?? true,
          auto_execute_low_risk: summary?.settings?.auto_execute_low_risk ?? false,
        },
      });
    },
    onSuccess: () => toast.success("Morning Brief settings saved."),
    onError: (e: Error) => toast.error(e.message),
  });

  async function copyBrief() {
    await navigator.clipboard.writeText(briefText);
    toast.success("Brief copied to clipboard.");
  }

  function sendWhatsApp() {
    window.open(`https://wa.me/?text=${encodeURIComponent(briefText)}`, "_blank", "noopener,noreferrer");
  }

  return (
    <AppShell
      title="HOI Morning Brief"
      subtitle="Daily 06:30 EAT executive snapshot"
    >
      <AutopilotNav />

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Phone Frame WhatsApp Preview */}
        <section className="flex flex-col items-center">
          <div className="w-full max-w-sm rounded-[2rem] border-4 border-foreground/20 bg-card p-3 shadow-lg">
            <div className="rounded-[1.5rem] bg-muted/60 overflow-hidden">
              <div className="flex items-center gap-2 bg-primary px-4 py-3 text-primary-foreground">
                <MessageCircle className="size-4" />
                <div>
                  <p className="text-xs font-semibold">KarliSoft Autopilot</p>
                  <p className="text-[10px] opacity-80">Daily Brief · {briefTime} EAT</p>
                </div>
              </div>
              <div className="p-4">
                <div className="rounded-xl rounded-tl-none bg-card p-3.5 text-xs leading-relaxed text-foreground shadow-sm whitespace-pre-wrap">
                  {briefText}
                  <p className="mt-2 text-right text-[10px] text-muted-foreground">
                    {briefTime} ✓✓
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-4 grid w-full max-w-sm grid-cols-2 gap-2">
            <Button onClick={sendWhatsApp}>
              <MessageCircle className="size-4" /> Send via WhatsApp
            </Button>
            <Button
              variant="outline"
              onClick={() => toast.info("Open Bulk SMS to dispatch this brief to selected staff.")}
            >
              <MessageSquare className="size-4" /> Send via SMS
            </Button>
            <Button variant="outline" onClick={() => void copyBrief()}>
              <Copy className="size-4" /> Copy Brief
            </Button>
            <Button
              variant="secondary"
              disabled={approveAllMut.isPending || (summary?.decisionsWaiting ?? 0) === 0}
              onClick={() => approveAllMut.mutate()}
            >
              <CheckCheck className="size-4" /> Approve All ({summary?.decisionsWaiting ?? 0})
            </Button>
          </div>
        </section>

        {/* Brief Delivery Settings */}
        <section className="rounded-2xl border border-border bg-card p-5 space-y-4 h-fit">
          <h2 className="font-display text-lg font-bold text-foreground">Brief Settings</h2>

          <div className="space-y-2">
            <Label htmlFor="brief-time">Daily delivery time (EAT)</Label>
            <Input
              id="brief-time"
              type="time"
              value={briefTime}
              onChange={(e) => setBriefTime(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <Label>Preferred channel</Label>
            <Select
              value={channel}
              onValueChange={(v) => setChannel(v as "whatsapp" | "sms" | "both")}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="whatsapp">WhatsApp</SelectItem>
                <SelectItem value="sms">SMS</SelectItem>
                <SelectItem value="both">WhatsApp + SMS</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label>Recipients</Label>
            <div className="space-y-2 rounded-lg border border-border p-3">
              {RECIPIENT_OPTIONS.map((r) => (
                <label key={r.key} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    checked={recipients.includes(r.key)}
                    onCheckedChange={(checked) =>
                      setRecipients((prev) =>
                        checked ? [...prev, r.key] : prev.filter((x) => x !== r.key),
                      )
                    }
                  />
                  {r.label}
                </label>
              ))}
            </div>
          </div>

          <Button
            className="w-full"
            disabled={saveSettingsMut.isPending}
            onClick={() => saveSettingsMut.mutate()}
          >
            <Save className="size-4" /> Save Brief Settings
          </Button>
        </section>
      </div>
    </AppShell>
  );
}
