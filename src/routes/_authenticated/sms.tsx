import { useState, useMemo } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { toast } from "sonner";
import {
  MessageSquare,
  Send,
  Wallet,
  FileText,
  Clock,
  AlertCircle,
  CheckCircle,
  Coins,
  RefreshCw,
  Search,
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
  const [activeTab, setActiveTab] = useState("compose");
  const [campaignType, setCampaignType] = useState<"fee_balance" | "exam_marks" | "general">("fee_balance");
  const [selectedGradeId, setSelectedGradeId] = useState<string>("all");
  const [minBalanceFilter, setMinBalanceFilter] = useState<number>(100);
  const [selectedExamId, setSelectedExamId] = useState<string>("");
  const [customNoticeText, setCustomNoticeText] = useState<string>("");
  const [topupAmount, setTopupAmount] = useState<number>(500);
  const [mpesaRef, setMpesaRef] = useState<string>("");
  const [isTopupOpen, setIsTopupOpen] = useState(false);

  // 1. Current User Profile
  const { data: profile } = useQuery({
    queryKey: ["current_profile"],
    queryFn: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return null;
      const { data } = await supabase.from("profiles").select("*").eq("id", user.id).single();
      return data;
    },
  });

  const schoolId = profile?.school_id;
  const isSuperAdmin = profile?.role === "super_admin";

  // 2. School Info
  const { data: school } = useQuery({
    queryKey: ["school_info", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase.from("schools").select("*").eq("id", schoolId!).single();
      return data;
    },
  });

  // 3. SMS Wallet Balance
  const { data: wallet, refetch: refetchWallet } = useQuery({
    queryKey: ["sms_balance", schoolId],
    enabled: !!schoolId,
    queryFn: () => getSmsBalance({ data: { schoolId: schoolId! } }),
  });

  // 4. Grades
  const { data: grades = [] } = useQuery({
    queryKey: ["grades", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase.from("grades").select("*").eq("school_id", schoolId!).order("name");
      return data ?? [];
    },
  });

  // 5. Active Students with Fee Structure & Payments
  const { data: students = [] } = useQuery({
    queryKey: ["students_sms_audience", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("students")
        .select(`
          id, admission_number, first_name, last_name, parent_name, parent_phone, grade_id,
          grades ( name )
        `)
        .eq("school_id", schoolId!)
        .eq("status", "active");
      if (error) throw error;
      return data ?? [];
    },
  });

  // 6. Fee Payments to compute student balances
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

  // 7. Fee Structures for current grades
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

  // 8. Exams List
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

  // 9. Marks for selected Exam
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

  // 10. SMS Logs
  const { data: smsLogs = [], refetch: refetchLogs } = useQuery({
    queryKey: ["sms_logs", schoolId],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("sms_logs")
        .select("*")
        .eq("school_id", schoolId!)
        .order("created_at", { ascending: false })
        .limit(100);
      return data ?? [];
    },
  });

  // 11. Top-up requests (School + Super Admin)
  const { data: topupRequests = [], refetch: refetchTopups } = useQuery({
    queryKey: ["sms_topups", schoolId, isSuperAdmin],
    queryFn: async () => {
      let q = supabase.from("sms_topup_requests").select("*, schools(name)").order("created_at", { ascending: false });
      if (!isSuperAdmin && schoolId) {
        q = q.eq("school_id", schoolId);
      }
      const { data } = await q;
      return data ?? [];
    },
  });

  // Build Map of Student Balances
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
    if (!school) return [];

    let pool = students;
    if (selectedGradeId !== "all") {
      pool = pool.filter((s) => s.grade_id === selectedGradeId);
    }

    if (campaignType === "fee_balance") {
      return pool
        .map((s) => {
          const balance = studentBalanceMap.get(s.id) || 0;
          return {
            studentId: s.id,
            phone: s.parent_phone || "",
            recipientName: s.parent_name || `Parent of ${s.first_name}`,
            balance,
            message: `Dear ${s.parent_name || "Parent"}, this is a reminder from ${school.name} that ${s.first_name} ${s.last_name} (Adm: ${s.admission_number}) has an outstanding fee balance of KES ${balance.toLocaleString()}. Kindly clear promptly. Thank you.`,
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
          return {
            studentId: s.id,
            phone: s.parent_phone || "",
            recipientName: s.parent_name || `Parent of ${s.first_name}`,
            message: `Dear ${s.parent_name || "Parent"}, ${s.first_name} ${s.last_name} (Adm: ${s.admission_number}) attained a mean score of ${mean}% in the ${selectedExamObj?.name || "Term Exam"} at ${school.name}. Full report available at the school.`,
          };
        })
        .filter((r) => !!r.phone);
    }

    // General Reminder
    return pool
      .map((s) => ({
        studentId: s.id,
        phone: s.parent_phone || "",
        recipientName: s.parent_name || `Parent of ${s.first_name}`,
        message: `Dear ${s.parent_name || "Parent"}, from ${school.name}: ${customNoticeText || "Kindly take note of the upcoming school schedule."}`,
      }))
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
      if (!schoolId) throw new Error("No school selected");
      return await sendPersonalizedBulkSms({
        data: {
          schoolId,
          category: campaignType,
          recipients: generatedRecipients.map((r) => ({
            studentId: r.studentId,
            phone: r.phone,
            recipientName: r.recipientName,
            message: r.message,
          })),
        },
      });
    },
    onSuccess: (res) => {
      toast.success(
        `Campaign dispatched! ${res.successCount} sent, ${res.failCount} failed. Deducted ${res.unitsDeducted} units.`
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
      if (!schoolId) throw new Error("No school selected");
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
    onError: (err: any) => toast.error(err.message || "Top-up failed"),
  });

  // Admin Approve Topup
  const approveMutation = useMutation({
    mutationFn: async ({ requestId, status }: { requestId: string; status: "approved" | "rejected" }) => {
      return await approveSmsTopup({ data: { requestId, status } });
    },
    onSuccess: () => {
      toast.success("Request status updated");
      refetchTopups();
      refetchWallet();
    },
  });

  return (
    <AppShell title="Bulk SMS & Notifications">
      <div className="space-y-6 max-w-7xl mx-auto p-4 md:p-6">
        {/* Header & Wallet Banner */}
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 bg-card border rounded-xl p-5 shadow-sm">
          <div>
            <h1 className="text-2xl font-bold flex items-center gap-2">
              <MessageSquare className="w-6 h-6 text-primary" />
              Bulk SMS Module
            </h1>
            <p className="text-sm text-muted-foreground">
              Send personalized fee balances, exam results, and reminders directly to parents.
            </p>
          </div>

          <div className="flex items-center gap-4 bg-muted/60 p-3 rounded-lg border">
            <div className="flex items-center gap-2">
              <Wallet className="w-5 h-5 text-primary" />
              <div>
                <div className="text-xs text-muted-foreground uppercase font-semibold">SMS Balance</div>
                <div className="text-xl font-bold text-foreground">
                  {wallet?.balance?.toLocaleString() ?? 0}{" "}
                  <span className="text-xs font-normal text-muted-foreground">SMS</span>
                </div>
              </div>
            </div>

            <Dialog open={isTopupOpen} onOpenChange={setIsTopupOpen}>
              <DialogTrigger asChild>
                <Button size="sm" variant="default" className="gap-1">
                  <Coins className="w-4 h-4" /> Top Up SMS
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Request SMS Credits</DialogTitle>
                  <DialogDescription>
                    Enter the amount of SMS credits you need and your M-Pesa transaction reference.
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-4 py-3">
                  <div>
                    <label className="text-xs font-medium">Number of SMS Credits</label>
                    <Input
                      type="number"
                      min={50}
                      step={50}
                      value={topupAmount}
                      onChange={(e) => setTopupAmount(Number(e.target.value))}
                    />
                    <p className="text-xs text-muted-foreground mt-1">
                      Estimated Cost: KES {(topupAmount * 1.0).toLocaleString()} (KES 1.00 per SMS)
                    </p>
                  </div>

                  <div>
                    <label className="text-xs font-medium">M-Pesa Transaction Code / Ref</label>
                    <Input
                      placeholder="e.g. QHJ829XKLP"
                      value={mpesaRef}
                      onChange={(e) => setMpesaRef(e.target.value)}
                    />
                  </div>
                </div>

                <DialogFooter>
                  <Button variant="outline" onClick={() => setIsTopupOpen(false)}>
                    Cancel
                  </Button>
                  <Button
                    onClick={() => topupMutation.mutate()}
                    disabled={topupMutation.isPending || !mpesaRef}
                  >
                    {topupMutation.isPending ? "Submitting..." : "Submit Top-Up Request"}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
        </div>

        {/* Module Tabs */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
          <TabsList className="grid grid-cols-3 md:w-[450px]">
            <TabsTrigger value="compose" className="gap-2">
              <Send className="w-4 h-4" /> Compose & Send
            </TabsTrigger>
            <TabsTrigger value="logs" className="gap-2">
              <Clock className="w-4 h-4" /> Delivery Logs
            </TabsTrigger>
            <TabsTrigger value="wallet" className="gap-2">
              <Wallet className="w-4 h-4" /> Top-Ups & Wallet
            </TabsTrigger>
          </TabsList>

          {/* TAB 1: COMPOSE & SEND */}
          <TabsContent value="compose" className="space-y-6">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Left Column: Filter & Setup */}
              <Card className="lg:col-span-1">
                <CardHeader>
                  <CardTitle className="text-base">1. Campaign Type & Audience</CardTitle>
                  <CardDescription>Select the purpose and target group</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div>
                    <label className="text-xs font-semibold">Message Category</label>
                    <select
                      className="w-full mt-1 border rounded-md p-2 text-sm bg-background"
                      value={campaignType}
                      onChange={(e) => setCampaignType(e.target.value as any)}
                    >
                      <option value="fee_balance">💰 Fee Balance Reminders</option>
                      <option value="exam_marks">📝 Exam Marks & Results</option>
                      <option value="general">📢 General Announcement / Notice</option>
                    </select>
                  </div>

                  <div>
                    <label className="text-xs font-semibold">Target Class / Grade</label>
                    <select
                      className="w-full mt-1 border rounded-md p-2 text-sm bg-background"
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
                      <label className="text-xs font-semibold">Minimum Fee Balance (KES)</label>
                      <Input
                        type="number"
                        value={minBalanceFilter}
                        onChange={(e) => setMinBalanceFilter(Number(e.target.value))}
                        className="mt-1"
                      />
                      <p className="text-xs text-muted-foreground mt-1">
                        Only parents of learners owing at least this amount receive an SMS.
                      </p>
                    </div>
                  )}

                  {campaignType === "exam_marks" && (
                    <div>
                      <label className="text-xs font-semibold">Select Exam</label>
                      <select
                        className="w-full mt-1 border rounded-md p-2 text-sm bg-background"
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
                      <label className="text-xs font-semibold">Message Content</label>
                      <Textarea
                        rows={4}
                        placeholder="Type announcement here..."
                        value={customNoticeText}
                        onChange={(e) => setCustomNoticeText(e.target.value)}
                        className="mt-1"
                      />
                    </div>
                  )}

                  <div className="p-3 bg-muted rounded-lg text-xs space-y-1">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Qualifying Parents:</span>
                      <span className="font-semibold">{generatedRecipients.length}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Total SMS Units:</span>
                      <span className="font-semibold text-primary">{totalUnitsNeeded}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Available Credits:</span>
                      <span
                        className={`font-semibold ${
                          (wallet?.balance ?? 0) < totalUnitsNeeded ? "text-destructive" : "text-green-600"
                        }`}
                      >
                        {wallet?.balance ?? 0}
                      </span>
                    </div>
                  </div>

                  <Button
                    className="w-full gap-2"
                    disabled={
                      sendMutation.isPending ||
                      generatedRecipients.length === 0 ||
                      (wallet?.balance ?? 0) < totalUnitsNeeded
                    }
                    onClick={() => sendMutation.mutate()}
                  >
                    <Send className="w-4 h-4" />
                    {sendMutation.isPending
                      ? "Dispatching SMS..."
                      : `Send to ${generatedRecipients.length} Parents`}
                  </Button>

                  {(wallet?.balance ?? 0) < totalUnitsNeeded && (
                    <div className="text-xs text-destructive flex items-center gap-1">
                      <AlertCircle className="w-4 h-4 flex-shrink-0" />
                      Insufficient SMS credits. Please top up your wallet.
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Right Column: Live Sample Previews */}
              <Card className="lg:col-span-2">
                <CardHeader>
                  <CardTitle className="text-base">2. Personalized Messages Preview</CardTitle>
                  <CardDescription>
                    Showing sample messages that will be dispatched to each parent
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {generatedRecipients.length === 0 ? (
                    <div className="text-center py-12 text-muted-foreground text-sm">
                      No matching learners found with phone numbers for this filter.
                    </div>
                  ) : (
                    <div className="space-y-3 max-h-[500px] overflow-y-auto pr-2">
                      {generatedRecipients.slice(0, 15).map((r, i) => (
                        <div key={i} className="border p-3 rounded-lg text-xs space-y-1 bg-card hover:border-primary/50 transition">
                          <div className="flex justify-between font-semibold text-foreground">
                            <span>To: {r.recipientName} ({r.phone})</span>
                            <Badge variant="outline">{calculateSmsUnits(r.message)} SMS unit(s)</Badge>
                          </div>
                          <p className="text-muted-foreground leading-relaxed">{r.message}</p>
                        </div>
                      ))}
                      {generatedRecipients.length > 15 && (
                        <p className="text-center text-xs text-muted-foreground pt-2">
                          + {generatedRecipients.length - 15} more parents will receive personalized messages.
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
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-base">Recent SMS Broadcasts</CardTitle>
                  <CardDescription>Real-time delivery status of all outgoing messages</CardDescription>
                </div>
                <Button size="sm" variant="outline" onClick={() => refetchLogs()} className="gap-1">
                  <RefreshCw className="w-4 h-4" /> Refresh
                </Button>
              </CardHeader>
              <CardContent>
                <div className="border rounded-md overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Recipient</TableHead>
                        <TableHead>Phone</TableHead>
                        <TableHead>Category</TableHead>
                        <TableHead>Message</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Units</TableHead>
                        <TableHead>Sent At</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {smsLogs.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                            No SMS messages sent yet.
                          </TableCell>
                        </TableRow>
                      ) : (
                        smsLogs.map((log) => (
                          <TableRow key={log.id} className="text-xs">
                            <TableCell className="font-medium">{log.recipient_name || "Parent"}</TableCell>
                            <TableCell>{log.recipient_phone}</TableCell>
                            <TableCell>
                              <Badge variant="secondary" className="capitalize text-[10px]">
                                {log.category.replace("_", " ")}
                              </Badge>
                            </TableCell>
                            <TableCell className="max-w-xs truncate" title={log.message}>
                              {log.message}
                            </TableCell>
                            <TableCell>
                              {log.status === "sent" || log.status === "delivered" ? (
                                <Badge className="bg-green-600 text-[10px]">Delivered</Badge>
                              ) : (
                                <Badge variant="destructive" className="text-[10px]">Failed</Badge>
                              )}
                            </TableCell>
                            <TableCell>{log.units}</TableCell>
                            <TableCell className="text-muted-foreground">
                              {new Date(log.created_at).toLocaleString()}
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
              <CardHeader>
                <CardTitle className="text-base">Top-Up Requests & Billing History</CardTitle>
                <CardDescription>
                  {isSuperAdmin
                    ? "Manage and approve SMS credit requests from all schools"
                    : "Track your requested credits and payment verifications"}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <div className="border rounded-md overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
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
                          <TableCell colSpan={7} className="text-center py-8 text-muted-foreground">
                            No top-up requests found.
                          </TableCell>
                        </TableRow>
                      ) : (
                        topupRequests.map((req: any) => (
                          <TableRow key={req.id} className="text-xs">
                            {isSuperAdmin && <TableCell className="font-semibold">{req.schools?.name}</TableCell>}
                            <TableCell className="font-bold">{req.requested_credits.toLocaleString()}</TableCell>
                            <TableCell>KES {Number(req.amount_kes).toLocaleString()}</TableCell>
                            <TableCell className="font-mono">{req.payment_reference}</TableCell>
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
                            <TableCell className="text-muted-foreground">
                              {new Date(req.created_at).toLocaleDateString()}
                            </TableCell>
                            {isSuperAdmin && (
                              <TableCell>
                                {req.status === "pending" && (
                                  <div className="flex gap-2">
                                    <Button
                                      size="sm"
                                      variant="default"
                                      className="h-7 text-xs bg-green-600 hover:bg-green-700"
                                      onClick={() => approveMutation.mutate({ requestId: req.id, status: "approved" })}
                                    >
                                      Approve & Add Credits
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="destructive"
                                      className="h-7 text-xs"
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
