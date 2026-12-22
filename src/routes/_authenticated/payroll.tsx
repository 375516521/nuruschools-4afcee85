import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState, useMemo } from "react";
import {
  DollarSign, CheckCircle2, XCircle, Printer, Download,
  Plus, Calendar, Shield, CreditCard, Loader2
} from "lucide-react";
import { toast } from "sonner";

import { AppShell, useSession } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { SchoolLetterhead, type SchoolInfo } from "@/components/SchoolLetterhead";
import { ksh } from "@/lib/karli";
import {
  getMonthlyPayroll,
  saveStaffSalary,
  togglePayrollPaid,
  getSchoolExpensesList,
  addGeneralExpense,
  getMyPayslip,
} from "@/lib/payroll.functions";

export const Route = createFileRoute("/_authenticated/payroll")({
  component: PayrollPage,
});

function PayrollPage() {
  const { data: session } = useSession();
  const schoolId = (session?.profile as { school_id?: string } | null)?.school_id ?? null;
  const roles = session?.roles ?? [];
  const isAdmin = roles.includes("superadmin") || roles.includes("hoi") || roles.includes("admin");

  const currentMonthStr = new Date().toISOString().slice(0, 7);
  const [selectedMonth, setSelectedMonth] = useState(currentMonthStr);
  const [salaryDialogOpen, setSalaryDialogOpen] = useState(false);
  const [expenseDialogOpen, setExpenseDialogOpen] = useState(false);
  const [selectedStaff, setSelectedStaff] = useState<any>(null);

  const qc = useQueryClient();
  const callGetPayroll = useServerFn(getMonthlyPayroll);
  const callSaveSalary = useServerFn(saveStaffSalary);
  const callTogglePaid = useServerFn(togglePayrollPaid);
  const callGetExpenses = useServerFn(getSchoolExpensesList);
  const callAddExpense = useServerFn(addGeneralExpense);
  const callGetMyPayslip = useServerFn(getMyPayslip);

  const { data: payroll = [], isLoading: loadingPayroll } = useQuery({
    queryKey: ["monthly-payroll", schoolId, selectedMonth],
    enabled: !!schoolId && isAdmin,
    queryFn: async () => callGetPayroll({ data: { school_id: schoolId!, month: selectedMonth } }),
  });

  const { data: expenses = [], isLoading: loadingExpenses } = useQuery({
    queryKey: ["school-expenses", schoolId, selectedMonth],
    enabled: !!schoolId && isAdmin,
    queryFn: async () => callGetExpenses({ data: { school_id: schoolId! } }),
  });

  const { data: myPayslip, isLoading: loadingMyPayslip } = useQuery({
    queryKey: ["my-payslip", selectedMonth],
    enabled: !isAdmin,
    queryFn: async () => callGetMyPayslip({ data: { month: selectedMonth } }),
  });

  const saveSalaryMutation = useMutation({
    mutationFn: async (data: any) =>
      callSaveSalary({
        data: {
          school_id: schoolId!,
          staff_id: data.staff_id,
          month: selectedMonth,
          basic_salary: data.basic_salary,
          allowances: data.allowances,
          deduction_nssf: data.deduction_nssf,
          deduction_sha: data.deduction_sha,
          deduction_paye: data.deduction_paye,
          other_deductions: data.other_deductions,
          payment_method: data.payment_method || "bank",
        },
      }),
    onSuccess: () => {
      toast.success("Salary details saved.");
      setSalaryDialogOpen(false);
      void qc.invalidateQueries({ queryKey: ["monthly-payroll"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const togglePaidMutation = useMutation({
    mutationFn: async (p: any) =>
      callTogglePaid({
        data: {
          school_id: schoolId!,
          staff_id: p.staff_id,
          staff_name: p.staff_name,
          month: selectedMonth,
          target_status: p.status === "paid" ? "unpaid" : "paid",
          net_pay: p.net_pay,
          payment_method: p.payment_method || "bank",
        },
      }),
    onSuccess: () => {
      toast.success("Payment status updated.");
      void qc.invalidateQueries({ queryKey: ["monthly-payroll"] });
      void qc.invalidateQueries({ queryKey: ["school-expenses"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const addExpenseMutation = useMutation({
    mutationFn: async (data: any) =>
      callAddExpense({
        data: {
          school_id: schoolId!,
          category: data.category,
          amount: data.amount,
          spent_on: data.spent_on,
          payment_method: data.payment_method,
          description: data.description,
        },
      }),
    onSuccess: () => {
      toast.success("Expense recorded.");
      setExpenseDialogOpen(false);
      void qc.invalidateQueries({ queryKey: ["school-expenses"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const totalPayrollGross = useMemo(() => payroll.reduce((acc: number, p: any) => acc + (p.basic_salary + p.allowances), 0), [payroll]);
  const totalPayrollNet = useMemo(() => payroll.reduce((acc: number, p: any) => acc + p.net_pay, 0), [payroll]);
  const totalOtherExpenses = useMemo(() => expenses.reduce((acc: number, e: any) => acc + Number(e.amount || 0), 0), [expenses]);

  const school = (session?.school as SchoolInfo) ?? { name: "Karlisoft School" };

  return (
    <AppShell title={isAdmin ? "Payroll & Operational Expenses" : "My Staff Payslip"}>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <p className="text-sm text-muted-foreground">Month: {selectedMonth}</p>
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <Input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="w-full sm:w-44"
            />
          </div>
        </div>

        {isAdmin ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Card>
                <CardHeader className="pb-2"><p className="text-xs font-semibold text-muted-foreground uppercase">Gross Payroll</p></CardHeader>
                <CardContent><p className="text-2xl font-bold">{ksh(totalPayrollGross)}</p></CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2"><p className="text-xs font-semibold text-muted-foreground uppercase">Net Payable</p></CardHeader>
                <CardContent><p className="text-2xl font-bold text-emerald-600">{ksh(totalPayrollNet)}</p></CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2"><p className="text-xs font-semibold text-muted-foreground uppercase">General Expenses</p></CardHeader>
                <CardContent><p className="text-2xl font-bold">{ksh(totalOtherExpenses)}</p></CardContent>
              </Card>
            </div>

            <Tabs defaultValue="payroll">
              <TabsList className="grid grid-cols-2 w-full sm:w-auto">
                <TabsTrigger value="payroll">Staff Salaries ({payroll.length})</TabsTrigger>
                <TabsTrigger value="expenses">Expenses ({expenses.length})</TabsTrigger>
              </TabsList>

              <TabsContent value="payroll" className="mt-4">
                <Card>
                  <CardContent className="p-0">
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm min-w-[700px]">
                        <thead>
                          <tr className="border-b bg-muted/40 text-left text-xs font-semibold text-muted-foreground uppercase">
                            <th className="p-3">Staff Name</th>
                            <th className="p-3">Basic (KES)</th>
                            <th className="p-3">Allowances</th>
                            <th className="p-3">SHA</th>
                            <th className="p-3">Net Pay</th>
                            <th className="p-3">Status</th>
                            <th className="p-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {loadingPayroll ? (
                            <tr><td colSpan={7} className="p-8 text-center text-muted-foreground">Loading payroll...</td></tr>
                          ) : payroll.length === 0 ? (
                            <tr><td colSpan={7} className="p-8 text-center text-muted-foreground">No staff members found.</td></tr>
                          ) : (
                            payroll.map((p: any) => (
                              <tr key={p.staff_id} className="hover:bg-muted/20">
                                <td className="p-3 font-medium">{p.staff_name}</td>
                                <td className="p-3">{ksh(p.basic_salary)}</td>
                                <td className="p-3 text-emerald-600">+{ksh(p.allowances)}</td>
                                <td className="p-3 text-muted-foreground">{ksh(p.deduction_sha)}</td>
                                <td className="p-3 font-bold text-foreground">{ksh(p.net_pay)}</td>
                                <td className="p-3">
                                  <Badge variant={p.status === "paid" ? "default" : "secondary"}>
                                    {p.status}
                                  </Badge>
                                </td>
                                <td className="p-3 text-right space-x-1 whitespace-nowrap">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => { setSelectedStaff(p); setSalaryDialogOpen(true); }}
                                  >
                                    Configure
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant={p.status === "paid" ? "secondary" : "default"}
                                    onClick={() => togglePaidMutation.mutate(p)}
                                    disabled={togglePaidMutation.isPending}
                                  >
                                    {p.status === "paid" ? "Mark Unpaid" : "Mark Paid"}
                                  </Button>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="expenses" className="mt-4">
                <div className="flex justify-between items-center mb-3">
                  <h3 className="font-semibold text-sm">General Operational Expenses</h3>
                  <Button size="sm" onClick={() => setExpenseDialogOpen(true)} className="gap-1.5">
                    <Plus className="size-4" /> Record Expense
                  </Button>
                </div>
                <Card>
                  <CardContent className="p-0">
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm min-w-[600px]">
                        <thead>
                          <tr className="border-b bg-muted/40 text-left text-xs font-semibold text-muted-foreground uppercase">
                            <th className="p-3">Date</th>
                            <th className="p-3">Category</th>
                            <th className="p-3">Description</th>
                            <th className="p-3">Amount</th>
                            <th className="p-3">Method</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {loadingExpenses ? (
                            <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">Loading expenses...</td></tr>
                          ) : expenses.length === 0 ? (
                            <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">No expenses recorded.</td></tr>
                          ) : (
                            expenses.map((e: any) => (
                              <tr key={e.id}>
                                <td className="p-3 font-mono text-xs">{e.spent_on}</td>
                                <td className="p-3 font-medium">{e.category}</td>
                                <td className="p-3 text-muted-foreground">{e.description || "—"}</td>
                                <td className="p-3 font-bold">{ksh(e.amount)}</td>
                                <td className="p-3 uppercase text-xs">{e.method}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>
            </Tabs>
          </>
        ) : (
          <Card>
            <CardHeader><CardTitle>My Payslip — {selectedMonth}</CardTitle></CardHeader>
            <CardContent>
              {loadingMyPayslip ? (
                <p className="text-center py-8 text-muted-foreground">Loading your payslip...</p>
              ) : myPayslip ? (
                <div className="space-y-4">
                  <p className="text-lg font-bold">Net Salary: {ksh(myPayslip.net_pay)}</p>
                  <Badge variant={myPayslip.status === "paid" ? "default" : "secondary"}>
                    {myPayslip.status.toUpperCase()}
                  </Badge>
                </div>
              ) : (
                <p className="text-center py-8 text-muted-foreground">No payslip generated for this month yet.</p>
              )}
            </CardContent>
          </Card>
        )}

        {/* Salary Configuration Dialog */}
        <Dialog open={salaryDialogOpen} onOpenChange={setSalaryDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Configure Salary — {selectedStaff?.staff_name}</DialogTitle>
            </DialogHeader>
            {selectedStaff && (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  saveSalaryMutation.mutate({
                    staff_id: selectedStaff.staff_id,
                    basic_salary: Number(fd.get("basic")),
                    allowances: Number(fd.get("allowances") || 0),
                    deduction_nssf: Number(fd.get("nssf") || 0),
                    deduction_sha: Number(fd.get("sha") || 0),
                    deduction_paye: Number(fd.get("paye") || 0),
                    other_deductions: Number(fd.get("other") || 0),
                  });
                }}
              >
                <div>
                  <Label htmlFor="basic">Basic Monthly Salary (KES)</Label>
                  <Input id="basic" name="basic" type="number" required defaultValue={selectedStaff.basic_salary} />
                </div>
                <div>
                  <Label htmlFor="allowances">Allowances (KES)</Label>
                  <Input id="allowances" name="allowances" type="number" defaultValue={selectedStaff.allowances} />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label htmlFor="nssf">NSSF</Label>
                    <Input id="nssf" name="nssf" type="number" defaultValue={selectedStaff.deduction_nssf} />
                  </div>
                  <div>
                    <Label htmlFor="sha">SHA (Social Health)</Label>
                    <Input id="sha" name="sha" type="number" defaultValue={selectedStaff.deduction_sha} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label htmlFor="paye">PAYE Tax</Label>
                    <Input id="paye" name="paye" type="number" defaultValue={selectedStaff.deduction_paye} />
                  </div>
                  <div>
                    <Label htmlFor="other">Other Deductions</Label>
                    <Input id="other" name="other" type="number" defaultValue={selectedStaff.other_deductions} />
                  </div>
                </div>
                <Button type="submit" className="w-full" disabled={saveSalaryMutation.isPending}>
                  {saveSalaryMutation.isPending ? <Loader2 className="size-4 animate-spin mr-2" /> : null}
                  Save Salary
                </Button>
              </form>
            )}
          </DialogContent>
        </Dialog>

        {/* Add Expense Dialog */}
        <Dialog open={expenseDialogOpen} onOpenChange={setExpenseDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Record Operational Expense</DialogTitle>
            </DialogHeader>
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                addExpenseMutation.mutate({
                  category: String(fd.get("category")),
                  amount: Number(fd.get("amount")),
                  description: String(fd.get("description")),
                  spent_on: String(fd.get("date")),
                  payment_method: String(fd.get("method")),
                });
              }}
            >
              <div>
                <Label htmlFor="exp-cat">Category</Label>
                <Input id="exp-cat" name="category" required defaultValue="Operations & Maintenance" />
              </div>
              <div>
                <Label htmlFor="exp-amt">Amount (KES)</Label>
                <Input id="exp-amt" name="amount" type="number" required />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="exp-date">Date</Label>
                  <Input id="exp-date" name="date" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} />
                </div>
                <div>
                  <Label htmlFor="exp-method">Method</Label>
                  <Select name="method" defaultValue="bank">
                    <SelectTrigger id="exp-method"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="bank">Bank Transfer</SelectItem>
                      <SelectItem value="mpesa">M-Pesa</SelectItem>
                      <SelectItem value="cash">Cash</SelectItem>
                      <SelectItem value="cheque">Cheque</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div>
                <Label htmlFor="exp-desc">Description</Label>
                <Input id="exp-desc" name="description" placeholder="e.g. Science lab chemicals" />
              </div>
              <Button type="submit" className="w-full" disabled={addExpenseMutation.isPending}>
                Save Expense
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
