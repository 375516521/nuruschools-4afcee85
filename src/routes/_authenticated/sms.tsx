import { useState, useMemo } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { AppShell, useSession } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import {
  MessageSquare,
  Send,
  Wallet,
  Clock,
  AlertCircle,
  Coins,
  RefreshCw,
  Users,
} from "lucide-react";
import {
  getSmsBalance,
  requestSmsTopup,
  approveSmsTopup,
  sendPersonalizedBulkSms,
  calculateSmsUnits,
} from "@/lib/sms.functions";

export const Route = createFileRoute("/_authenticated/sms")({
  component: BulkSmsPage,
});

function BulkSmsPage() {
  const queryClient = useQueryClient();
  const { data: session } = useSession();

  const schoolId = session?.profile?.school_id;
  const school = session?.school as { name?: string; code?: string } | null;
  const isSuperAdmin = session?.roles?.includes("super_admin") ?? false;

  const [activeTab, setActiveTab] = useState<string>("compose");
  const [campaignType, setCampaignType] = useState<"fee_balance" | "exam_marks" | "general">("fee_balance");
  const [selectedGradeId, setSelectedGradeId] = useState<string>("all");
  const [minBalanceFilter, setMinBalanceFilter] = useState<number>(100);
  const [selectedExamId, setSelectedExamId] = useState<string>("");
  const [customNoticeText, setCustomNoticeText] = useState<string>("");
  const [topupAmount, setTopupAmount] = useState<number>(500);
  const [mpesaRef, setMpesaRef] = useState<string>("");
  const [isTopupOpen, setIsTopupOpen] = useState(false);

  // 1. SMS Wallet Balance
  const { data: wallet, refetch: refetchWallet } = useQuery({
    queryKey: ["sms_balance", schoolId],
    enabled: !!schoolId,
    queryFn: () => getSmsBalance({ data: { schoolId: schoolId! } }),
  });

  // 2. Grades
  const { data: grades = [] } = useQuery({
    queryKey: ["grades", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("grades")
        .select("id, name")
        .eq("school_id", schoolId!)
        .order("level_order");
      return data ?? [];
    },
  });

  // 3. Active Students with Guardian Info
  const { data: students = [] } = useQuery({
    queryKey: ["students_sms_audience", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("students")
        .select("id, adm_no, first_name, last_name, guardian_name, guardian_phone, grade_id, grades(name)")
        .eq("school_id", schoolId!)
        .eq("status", "active");
      if (error) throw error;
      return data ?? [];
    },
  });

  // 4. Fee Payments to compute student balances
  const { data: feePayments = [] } = useQuery({
    queryKey: ["fee_payments_sms", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("fee_payments")
        .select("student_id, amount")
        .eq("school_id", schoolId!);
      return data ?? [];
    },
  });

  // 5. Fee Structures for current grades
  const { data: feeStructures = [] } = useQuery({
    queryKey: ["fee_structures_sms", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("fee_structures")
        .select("grade_id, amount")
        .eq("school_id", schoolId!);
      return data ?? [];
    },
  });

  // 6. Exams List
  const { data: exams = [] } = useQuery({
    queryKey: ["exams_list_sms", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("exams")
        .select("id, name")
        .eq("school_id", schoolId!)
        .order("created_at", { ascending: false });
      return data ?? [];
    },
  });

  // 7. Marks for selected Exam
  const { data: examMarks = [] } = useQuery({
    queryKey: ["exam_marks_sms", schoolId, selectedExamId],
    enabled: !!schoolId && !!selectedExamId,
    queryFn: async () => {
      const { data } = await supabase
        .from("marks")
        .select("student_id, score")
        .eq("school_id", schoolId!)
        .eq("exam_id", selectedExamId);
      return data ?? [];
    },
  });

  // 8. SMS Logs
  const { data: smsLogs = [], refetch: refetchLogs } = useQuery({
    queryKey: ["sms_logs", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await (supabase.from("sms_logs" as any) as any)
        .select("*")
        .eq("school_id", schoolId!)
        .order("sent_at", { ascending: false })
        .limit(100);
      return (data as any[]) ?? [];
    },
  });

  // 9. Top-up requests (School + Super Admin)
  const { data: topupRequests = [], refetch: refetchTopups } = useQuery({
    queryKey: ["sms_topups", schoolId, isSuperAdmin],
    queryFn: async () => {
      let q = (supabase.from("sms_topup_requests" as any) as any)
        .select("*, schools(name)")
        .order("created_at", { ascending: false });

      if (!isSuperAdmin && schoolId) {
        q = q.eq("school_id", schoolId);
      }
      const { data } = await q;
      return (data as any[]) ?? [];
    },
  });

  // Build Map of Student Balances O(n)
  const studentBalanceMap = useMemo(() => {
    const paidByStudent = new Map<string, number>();
    feePayments.forEach((p) => {
      paidByStudent.set(p.student_id, (paidByStudent.get(p.student_id) || 0) + Number(p.amount));
    });

    const feeByGrade = new Map<string, number>();
    feeStructures.forEach((f) => {
      feeByGrade.set(f.grade_id, (feeByGrade.get(f.grade_id) || 0) + Number(f.amount));
    });

    const balanceMap = new Map<string, number>();
    students.forEach((s) => {
      const totalFee = feeByGrade.get(s.grade_id || "") || 0;
      const totalPaid = paidByStudent.get(s.id) || 0;
      const balance = Math.max(0, totalFee - totalPaid);
      balanceMap.set(s.id, balance);
    });

    return balanceMap;
  }, [students, feePayments, feeStructures]);

  // Compute Personalized Audience
  const generatedRecipients = useMemo(() => {
    const schoolName = school?.name || "School Office";

    let pool = students;
    if (selectedGradeId !== "all") {
      pool = pool.filter((s) => s.grade_id === selectedGradeId);
    }

    if (campaignType === "fee_balance") {
      return pool
        .map((s) => {
          const balance = studentBalanceMap.get(s.id) || 0;
          const recipientName = s.guardian_name || `Parent of ${s.first_name}`;
          const phone = s.guardian_phone || "";
          return {
            studentId: s.id,
            phone,
            recipientName,
            balance,
            category: "fee_balance" as const,
            message: `Dear ${recipientName}, this is a reminder from ${schoolName} that ${s.first_name} ${s.last_name} (Adm: ${s.adm_no}) has an outstanding fee balance of KES ${balance.toLocaleString()}. Kindly clear promptly. Thank you.`,
          };
        })
        .filter((r) => r.balance >= minBalanceFilter && !!r.phone);
    }

    if (campaignType === "exam_marks") {
      const marksByStudent = new Map<string, { total: number; count: number }>();
      examMarks.forEach((m) => {
        const cur = marksByStudent.get(m.student_id) || { total: 0, count: 0 };
        marksByStudent.set(m.student_id, { total: cur.total + Number(m.score), count: cur.count + 1 });
      });

      const selectedExamObj = exams.find((e) => e.id === selectedExamId);

      return pool
        .map((s) => {
          const st = marksByStudent.get(s.id);
          const mean = st && st.count > 0 ? (st.total / st.count).toFixed(1) : "N/A";
          const recipientName = s.guardian_name || `Parent of ${s.first_name}`;
          const phone = s.guardian_phone || "";
          return {
            studentId: s.id,
            phone,
            recipientName,
            category: "exam_marks" as const,
            message: `Dear ${recipientName}, ${s.first_name} ${s.last_name} (Adm: ${s.adm_no}) attained a mean score of ${mean}% in the ${selectedExamObj?.name || "Term Exam"} at ${schoolName}. Full report available at school.`,
          };
        })
        .filter((r) => !!r.phone);
    }

    // General Announcement
    return pool
      .map((s) => {
        const recipientName = s.guardian_name || `Parent of ${s.first_name}`;
        const phone = s.guardian_phone || "";
        return {
          studentId: s.id,
          phone,
          recipientName,
          category: "general" as const,
          message: `Dear ${recipientName}, from ${schoolName}: ${customNoticeText || "Kindly take note of the upcoming school schedule."}`,
        };
      })
      .filter((r) => !!r.phone);
  }, [
    students,
    selectedGradeId,
    campaignType,
    studentBalanceMap,
    minBalanceFilter,
    examMarks,
    exams,
    selectedExamId,
    school,
    customNoticeText,
  ]);

  // Compute Units Needed
  const totalUnitsNeeded = useMemo(() => {
    return generatedRecipients.reduce((acc, r) => acc + calculateSmsUnits(r.message), 0);
  }, [generatedRecipients]);

  // Send Mutation
  const sendMutation = useMutation({
    mutationFn: async () => {
      if (!schoolId) throw new Error("No active school selected");
      return await sendPersonalizedBulkSms({
        data: {
          schoolId,
          recipients: generatedRecipients.map((r) => ({
            studentId: r.studentId,
            phone: r.phone,
            recipientName: r.recipientName,
            message: r.message,
            category: r.category,
          })),
        },
      });
    },
    onSuccess: (res) => {
      toast.success(
        `Campaign dispatched! ${res.successful} sent, ${res.failed} failed. Deducted ${res.unitsDeducted} units.`
      );
      refetchWallet();
      refetchLogs();
    },
    onError: (err: any) => {
      toast.error(err.message || "Failed to send SMS campaign");
    },
  });

  // Topup Mutation
  const topupMutation = useMutation({
    mutationFn: async () => {
      if (!schoolId) throw new Error("No active school selected");
      return await requestSmsTopup({
        data: {
          schoolId,
          requestedCredits: topupAmount,
          paymentReference: mpesaRef,
        },
      });
    },
    onSuccess: () => {
      toast.success("Top-up request submitted. Super Admin will verify and activate your credits.");
      setIsTopupOpen(false);
      setMpesaRef("");
      refetchTopups();
    },
    onError: (err: any) => toast.error(err.message || "Top-up request failed"),
  });

  // Admin Approve Topup
  const approveMutation = useMutation({
    mutationFn: async ({ requestId, status }: { requestId: string; status: "approved" | "rejected" }) => {
      return await approveSmsTopup({ data: { requestId, status } });
    },
    onSuccess: () => {
      toast.success("Top-up status updated successfully");
      refetchTopups();
      refetchWallet();
    },
    onError: (err: any) => toast.error(err.message || "Failed to update top-up status"),
  });

  return (
    <AppShell title="Bulk SMS & Notifications">
      <div className="space-y-6 max-w-7xl mx-auto p-4 md:p-6">
        {/* Header & Wallet Balance */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-card border rounded-xl p-4 md:p-5 shadow-sm">
          <div>
            <h1 className="text-xl md:text-2xl font-bold flex items-center gap-2">
              <MessageSquare className="w-5 h-5 md:w-6 md:h-6 text-primary" />
              Bulk SMS Gateway
            </h1>
            <p className="text-xs md:text-sm text-muted-foreground mt-0.5">
              Automated fee balance alerts, exam results, and school-wide SMS notifications.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 bg-muted/60 p-2.5 md:p-3 rounded-lg border w-full sm:w-auto justify-between sm:justify-end">
            <div className="flex items-center gap-2">
              <Wallet className="w-5 h-5 text-primary" />
              <div>
                <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider">Balance</div>
                <div className="text-lg md:text-xl font-bold text-foreground leading-none">
                  {wallet?.balance?.toLocaleString() ?? 0}{" "}
                  <span className="text-xs font-normal text-muted-foreground">SMS</span>
                </div>
              </div>
            </div>

            <Dialog open={isTopupOpen} onOpenChange={setIsTopupOpen}>
              <DialogTrigger asChild>
                <Button size="sm" variant="default" className="gap-1 h-8 text-xs">
                  <Coins className="w-3.5 h-3.5" /> Buy Credits
                </Button>
              </DialogTrigger>
              <DialogContent className="sm:max-w-[425px]">
                <DialogHeader>
                  <DialogTitle>Request SMS Credits</DialogTitle>
                  <DialogDescription>
                    Enter the number of credits needed and your M-Pesa transaction code.
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-4 py-2">
                  <div>
                    <label className="text-xs font-medium">Number of SMS Credits</label>
                    <Input
                      type="number"
                      min={50}
                      step={50}
                      value={topupAmount}
                      onChange={(e) => setTopupAmount(Number(e.target.value))}
                      className="mt-1"
                    />
                    <p className="text-xs text-muted-foreground mt-1">
                      Cost: KES {(topupAmount * 1.0).toLocaleString()} (Standard KES 1.00 / SMS)
                    </p>
                  </div>

                  <div>
                    <label className="text-xs font-medium">M-Pesa Transaction Ref</label>
                    <Input
                      placeholder="e.g. QHJ829XKLP"
                      value={mpesaRef}
                      onChange={(e) => setMpesaRef(e.target.value.toUpperCase())}
                      className="mt-1 font-mono uppercase"
                    />
                  </div>
                </div>

                <DialogFooter className="gap-2 sm:gap-0">
                  <Button variant="outline" onClick={() => setIsTopupOpen(false)}>
                    Cancel
                  </Button>
                  <Button
                    onClick={() => topupMutation.mutate()}
                    disabled={topupMutation.isPending || !mpesaRef.trim()}
                  >
                    {topupMutation.isPending ? "Submitting..." : "Submit Request"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
        </div>

        {/* Tabs */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
          <TabsList className="grid grid-cols-3 w-full sm:w-[420px]">
            <TabsTrigger value="compose" className="text-xs md:text-sm gap-1.5">
              <Send className="w-3.5 h-3.5" /> Send
            </TabsTrigger>
            <TabsTrigger value="logs" className="text-xs md:text-sm gap-1.5">
              <Clock className="w-3.5 h-3.5" /> Logs
            </TabsTrigger>
            <TabsTrigger value="wallet" className="text-xs md:text-sm gap-1.5">
              <Wallet className="w-3.5 h-3.5" /> Wallet
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: COMPOSE & SEND */}
          <TabsContent value="compose" className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Filter Card */}
              <Card className="lg:col-span-1">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">Campaign Setup</CardTitle>
                  <CardDescription className="text-xs">Choose campaign type and target learners</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4 text-xs">
                  <div>
                    <label className="font-semibold block mb-1">Campaign Type</label>
                    <select
                      className="w-full border rounded-md p-2 text-xs bg-background"
                      value={campaignType}
                      onChange={(e) => setCampaignType(e.target.value as any)}
                    >
                      <option value="fee_balance">💰 Fee Balance Reminders</option>
                      <option value="exam_marks">📝 Exam Marks Broadcast</option>
                      <option value="general">📢 General Notice / Circular</option>
                    </select>
                  </div>

                  <div>
                    <label className="font-semibold block mb-1">Target Class</label>
                    <select
                      className="w-full border rounded-md p-2 text-xs bg-background"
                      value={selectedGradeId}
                      onChange={(e) => setSelectedGradeId(e.target.value)}
                    >
                      <option value="all">All Classes (Whole School)</option>
                      {grades.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {campaignType === "fee_balance" && (
                    <div>
                      <label className="font-semibold block mb-1">Minimum Fee Balance (KES)</label>
                      <Input
                        type="number"
                        value={minBalanceFilter}
                        onChange={(e) => setMinBalanceFilter(Number(e.target.value))}
                        className="h-8 text-xs"
                      />
                      <p className="text-[11px] text-muted-foreground mt-1">
                        Only sends to parents owing KES {minBalanceFilter.toLocaleString()} and above.
                      </p>
                    </div>
                  )}

                  {campaignType === "exam_marks" && (
                    <div>
                      <label className="font-semibold block mb-1">Select Exam</label>
                      <select
                        className="w-full border rounded-md p-2 text-xs bg-background"
                        value={selectedExamId}
                        onChange={(e) => setSelectedExamId(e.target.value)}
                      >
                        <option value="">-- Choose Exam --</option>
                        {exams.map((ex) => (
                          <option key={ex.id} value={ex.id}>
                            {ex.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {campaignType === "general" && (
                    <div>
                      <label className="font-semibold block mb-1">Message Text</label>
                      <Textarea
                        rows={4}
                        placeholder="Type announcement here..."
                        value={customNoticeText}
                        onChange={(e) => setCustomNoticeText(e.target.value)}
                        className="text-xs"
                      />
                    </div>
                  )}

                  <div className="p-3 bg-muted rounded-lg space-y-1.5 border">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Recipients:</span>
                      <span className="font-semibold">{generatedRecipients.length} parents</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Required Units:</span>
                      <span className="font-semibold text-primary">{totalUnitsNeeded} units</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Wallet Balance:</span>
                      <span
                        className={`font-semibold ${
                          (wallet?.balance ?? 0) < totalUnitsNeeded ? "text-destructive" : "text-green-600"
                        }`}
                      >
                        {wallet?.balance ?? 0} units
                      </span>
                    </div>
                  </div>

                  <Button
                    className="w-full gap-2 text-xs"
                    disabled={
                      sendMutation.isPending ||
                      generatedRecipients.length === 0 ||
                      (wallet?.balance ?? 0) < totalUnitsNeeded
                    }
                    onClick={() => sendMutation.mutate()}
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sendMutation.isPending
                      ? "Sending Campaign..."
                      : `Dispatch to ${generatedRecipients.length} Parents`}
                  </Button>

                  {(wallet?.balance ?? 0) < totalUnitsNeeded && (
                    <div className="text-[11px] text-destructive flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                      Insufficient SMS units. Top up your wallet to proceed.
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Preview Card */}
              <Card className="lg:col-span-2">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base flex items-center justify-between">
                    <span>Message Preview</span>
                    <Badge variant="secondary" className="font-normal text-xs">
                      {generatedRecipients.length} Matched
                    </Badge>
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Live personalized messages formatted for each parent
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {generatedRecipients.length === 0 ? (
                    <div className="text-center py-12 text-muted-foreground text-xs">
                      <Users className="w-8 h-8 mx-auto mb-2 opacity-30" />
                      No learners match this criteria with a valid parent phone number.
                    </div>
                  ) : (
                    <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
                      {generatedRecipients.slice(0, 20).map((r, i) => (
                        <div key={i} className="border p-3 rounded-lg text-xs space-y-1 bg-card hover:border-primary/40 transition">
                          <div className="flex flex-wrap items-center justify-between gap-1 font-semibold text-foreground">
                            <span>To: {r.recipientName} ({r.phone})</span>
                            <Badge variant="outline" className="text-[10px]">
                              {calculateSmsUnits(r.message)} Unit(s)
                            </Badge>
                          </div>
                          <p className="text-muted-foreground leading-relaxed">{r.message}</p>
                        </div>
                      ))}
                      {generatedRecipients.length > 20 && (
                        <p className="text-center text-[11px] text-muted-foreground pt-2">
                          + {generatedRecipients.length - 20} more parents will receive their personalized message.
                        </p>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          {/* TAB 2: DELIVERY LOGS */}
          <TabsContent value="logs">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-3">
                <div>
                  <CardTitle className="text-base">Recent Broadcast Logs</CardTitle>
                  <CardDescription className="text-xs">Delivery status from Africa's Talking gateway</CardDescription>
                </div>
                <Button size="sm" variant="outline" onClick={() => refetchLogs()} className="gap-1.5 h-8 text-xs">
                  <RefreshCw className="w-3.5 h-3.5" /> Refresh
                </Button>
              </CardHeader>
              <CardContent>
                <div className="border rounded-md overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="text-xs">
                        <TableHead>Recipient</TableHead>
                        <TableHead>Phone</TableHead>
                        <TableHead>Category</TableHead>
                        <TableHead>Message</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Units</TableHead>
                        <TableHead>Timestamp</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {smsLogs.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={7} className="text-center py-8 text-xs text-muted-foreground">
                            No SMS messages logged yet.
                          </TableCell>
                        </TableRow>
                      ) : (
                        smsLogs.map((log: any) => (
                          <TableRow key={log.id} className="text-xs">
                            <TableCell className="font-medium">{log.recipient_name || "Parent"}</TableCell>
                            <TableCell className="font-mono text-[11px]">{log.recipient_phone || log.parent_phone}</TableCell>
                            <TableCell>
                              <Badge variant="secondary" className="capitalize text-[10px]">
                                {(log.category || "general").replace("_", " ")}
                              </Badge>
                            </TableCell>
                            <TableCell className="max-w-[200px] sm:max-w-xs truncate" title={log.message}>
                              {log.message}
                            </TableCell>
                            <TableCell>
                              {log.status === "delivered" || log.status === "sent" ? (
                                <Badge className="bg-green-600 hover:bg-green-700 text-[10px]">Delivered</Badge>
                              ) : (
                                <Badge variant="destructive" className="text-[10px]">Failed</Badge>
                              )}
                            </TableCell>
                            <TableCell>{log.units ?? 1}</TableCell>
                            <TableCell className="text-muted-foreground text-[11px]">
                              {new Date(log.sent_at || log.created_at).toLocaleString()}
                            </TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* TAB 3: WALLET & TOP-UP REQUESTS */}
          <TabsContent value="wallet" className="space-y-6">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Top-Up Requests & Billing History</CardTitle>
                <CardDescription className="text-xs">
                  {isSuperAdmin
                    ? "Manage and approve SMS credit requests from all schools"
                    : "Track your requested credits and payment verifications"}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="border rounded-md overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="text-xs">
                        {isSuperAdmin && <TableHead>School</TableHead>}
                        <TableHead>Credits</TableHead>
                        <TableHead>Amount (KES)</TableHead>
                        <TableHead>Payment Ref</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Date</TableHead>
                        {isSuperAdmin && <TableHead>Actions</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {topupRequests.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={isSuperAdmin ? 7 : 6} className="text-center py-8 text-xs text-muted-foreground">
                            No top-up requests found.
                          </TableCell>
                        </TableRow>
                      ) : (
                        topupRequests.map((req: any) => (
                          <TableRow key={req.id} className="text-xs">
                            {isSuperAdmin && <TableCell className="font-semibold">{req.schools?.name}</TableCell>}
                            <TableCell className="font-bold">{req.requested_credits.toLocaleString()}</TableCell>
                            <TableCell>KES {Number(req.amount_kes).toLocaleString()}</TableCell>
                            <TableCell className="font-mono text-[11px]">{req.payment_reference}</TableCell>
                            <TableCell>
                              <Badge
                                variant={
                                  req.status === "approved"
                                    ? "default"
                                    : req.status === "rejected"
                                    ? "destructive"
                                    : "secondary"
                                }
                                className="text-[10px] capitalize"
                              >
                                {req.status}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-muted-foreground text-[11px]">
                              {new Date(req.created_at).toLocaleDateString()}
                            </TableCell>
                            {isSuperAdmin && (
                              <TableCell>
                                {req.status === "pending" && (
                                  <div className="flex gap-1.5">
                                    <Button
                                      size="sm"
                                      variant="default"
                                      className="h-6 text-[10px] bg-green-600 hover:bg-green-700"
                                      onClick={() => approveMutation.mutate({ requestId: req.id, status: "approved" })}
                                    >
                                      Approve
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="destructive"
                                      className="h-6 text-[10px]"
                                      onClick={() => approveMutation.mutate({ requestId: req.id, status: "rejected" })}
                                    >
                                      Reject
                                    </Button>
                                  </div>
                                )}
                              </TableCell>
                            )}
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </AppShell>
  );
}
