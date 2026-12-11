import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { 
  DollarSign, 
  Plus, 
  Receipt, 
  CheckCircle, 
  Clock, 
  Printer, 
  FileSpreadsheet, 
  Loader2 
} from "lucide-react";

import { AppShell, useSession } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  getMonthlyPayroll,
  saveStaffSalary,
  togglePayrollPaid,
  getSchoolExpensesList,
  addGeneralExpense,
} from "@/lib/payroll.functions";
import { ksh } from "@/lib/karli";

export const Route = createFileRoute("/_authenticated/payroll")({
  component: PayrollPage,
});

export function PayrollPage() {
  const { data: session } = useSession();
  const schoolId = (session?.profile as { school_id?: string } | null)?.school_id ?? null;
  const school = session?.school as { name?: string } | null;
  const roles = session?.roles ?? [];
  const isAdmin = roles.includes("superadmin") || roles.includes("hoi") || roles.includes("admin");

  const [selectedMonth, setSelectedMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [expenseDialogOpen, setExpenseDialogOpen] = useState(false);
  const [salaryDialogOpen, setSalaryDialogOpen] = useState(false);
  const [selectedStaff, setSelectedStaff] = useState<any>(null);

  const qc = useQueryClient();
  const callGetPayroll = useServerFn(getMonthlyPayroll);
  const callSaveSalary = useServerFn(saveStaffSalary);
  const callTogglePaid = useServerFn(togglePayrollPaid);
  const callGetExpenses = useServerFn(getSchoolExpensesList);
  const callAddExpense = useServerFn(addGeneralExpense);

  const { data: payroll = [], isLoading: loadingPayroll } = useQuery({
    queryKey: ["monthly-payroll", schoolId, selectedMonth],
    enabled: !!schoolId && isAdmin,
    queryFn: async () => callGetPayroll({ data: { schoolId: schoolId!, month: selectedMonth } }),
  });

  const { data: expenses = [], isLoading: loadingExpenses } = useQuery({
    queryKey: ["school-expenses", schoolId, selectedMonth],
    enabled: !!schoolId && isAdmin,
    queryFn: async () => callGetExpenses({ data: { schoolId: schoolId!, month: selectedMonth } }),
  });

  const saveSalaryMutation = useMutation({
    mutationFn: async (data: any) => callSaveSalary({ data: { ...data, schoolId: schoolId!, month: selectedMonth } }),
    onSuccess: () => {
      toast.success("Salary details saved.");
      setSalaryDialogOpen(false);
      void qc.invalidateQueries({ queryKey: ["monthly-payroll"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const togglePaidMutation = useMutation({
    mutationFn: async ({ recordId, isPaid }: { recordId?: string; isPaid: boolean }) =>
      callTogglePaid({ data: { recordId, isPaid } }),
    onSuccess: () => {
      toast.success("Payment status updated.");
      void qc.invalidateQueries({ queryKey: ["monthly-payroll"] });
      void qc.invalidateQueries({ queryKey: ["school-expenses"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const addExpenseMutation = useMutation({
    mutationFn: async (data: any) => callAddExpense({ data: { ...data, schoolId: schoolId! } }),
    onSuccess: () => {
      toast.success("Expense recorded.");
      setExpenseDialogOpen(false);
      void qc.invalidateQueries({ queryKey: ["school-expenses"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const totalPayroll = payroll.reduce((acc, curr) => acc + curr.net_pay, 0);
  const totalPaid = payroll.filter((p) => p.status === "paid").reduce((acc, curr) => acc + curr.net_pay, 0);
  const totalOtherExpenses = expenses.reduce((acc: number, curr: any) => acc + Number(curr.amount || 0), 0);

  function printPayrollRegister() {
    const w = window.open("", "_blank");
    if (!w) return;
    const rows = payroll
      .map(
        (p) =>
          `<tr><td>${p.staff_name}</td><td>${p.staff_title || "Teacher"}</td><td style="text-align:right">${p.basic_salary.toLocaleString()}</td><td style="text-align:right">${p.allowances.toLocaleString()}</td><td style="text-align:right">${(p.deduction_nssf + p.deduction_sha + p.deduction_paye + p.other_deductions).toLocaleString()}</td><td style="text-align:right"><b>${p.net_pay.toLocaleString()}</b></td><td>${p.status}</td></tr>`
      )
      .join("");
    w.document.write(`
      <html>
        <head>
          <title>Payroll Register ${selectedMonth}</title>
          <style>body{font-family:sans-serif;padding:24px} table{width:100%;border-collapse:collapse;margin-top:16px} th,td{border:1px solid #ddd;padding:8px;font-size:12px} th{background:#f4f4f4} h2{text-align:center;margin:0}</style>
        </head>
        <body>
          <h2>${school?.name || "School"}</h2>
          <p style="text-align:center;color:#666">Monthly Staff Payroll Register — ${selectedMonth}</p>
          <table>
            <thead><tr><th>Staff Name</th><th>Role</th><th>Basic (KES)</th><th>Allowances</th><th>Total Deductions (SHA/NSSF/PAYE)</th><th>Net Pay (KES)</th><th>Status</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </body>
      </html>
    `);
    w.document.close();
    w.print();
  }

  function printSinglePayslip(p: any) {
    const w = window.open("", "_blank");
    if (!w) return;
    const totalDeductions = p.deduction_nssf + p.deduction_sha + p.deduction_paye + p.other_deductions;
    w.document.write(`
      <html>
        <head>
          <title>Payslip - ${p.staff_name} - ${selectedMonth}</title>
          <style>
            body { font-family: sans-serif; padding: 32px; max-width: 650px; margin: auto; }
            .border { border: 2px solid #000; padding: 24px; border-radius: 4px; }
            table { width: 100%; border-collapse: collapse; margin-top: 12px; }
            td { padding: 6px; font-size: 13px; }
            .header { text-align: center; border-bottom: 2px solid #000; padding-bottom: 12px; }
            .total { font-size: 16px; font-weight: bold; border-top: 2px solid #000; border-bottom: 2px solid #000; padding: 8px 0; }
          </style>
        </head>
        <body>
          <div class="border">
            <div class="header">
              <h2>${school?.name || "School"}</h2>
              <h3>STAFF SALARY PAYSLIP</h3>
              <p>Period: ${selectedMonth}</p>
            </div>
            <table>
              <tr><td><b>Employee:</b> ${p.staff_name}</td><td><b>TSC/ID:</b> ${p.tsc_number || "—"}</td></tr>
              <tr><td><b>Designation:</b> ${p.staff_title || "Teacher"}</td><td><b>Status:</b> ${p.status.toUpperCase()}</td></tr>
            </table>
            <h4 style="margin-top:16px;margin-bottom:4px">Earnings</h4>
            <table>
              <tr><td>Basic Salary</td><td style="text-align:right">KES ${p.basic_salary.toLocaleString()}</td></tr>
              <tr><td>Allowances</td><td style="text-align:right">KES ${p.allowances.toLocaleString()}</td></tr>
              <tr style="border-top:1px solid #ddd"><td><b>Gross Pay</b></td><td style="text-align:right"><b>KES ${(p.basic_salary + p.allowances).toLocaleString()}</b></td></tr>
            </table>
            <h4 style="margin-top:16px;margin-bottom:4px">Statutory &amp; Other Deductions</h4>
            <table>
              <tr><td>NSSF</td><td style="text-align:right">KES ${p.deduction_nssf.toLocaleString()}</td></tr>
              <tr><td>Social Health Authority (SHA)</td><td style="text-align:right">KES ${p.deduction_sha.toLocaleString()}</td></tr>
              <tr><td>PAYE Tax</td><td style="text-align:right">KES ${p.deduction_paye.toLocaleString()}</td></tr>
              <tr><td>Other Deductions</td><td style="text-align:right">KES ${p.other_deductions.toLocaleString()}</td></tr>
              <tr style="border-top:1px solid #ddd"><td><b>Total Deductions</b></td><td style="text-align:right"><b>KES ${totalDeductions.toLocaleString()}</b></td></tr>
            </table>
            <div class="total" style="display:flex;justify-content:between;margin-top:20px">
              <span>NET PAYABLE</span>
              <span>KES ${p.net_pay.toLocaleString()}</span>
            </div>
          </div>
        </body>
      </html>
    `);
    w.document.close();
    w.print();
  }

  return (
    <AppShell title="Staff Payroll & Expenses">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-sm text-muted-foreground">
              Teacher salaries, SHA / NSSF / PAYE deductions, and operational expenses.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="month" className="text-xs font-semibold">Month:</Label>
            <Input
              id="month"
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="w-40"
            />
            <Button variant="outline" size="sm" onClick={printPayrollRegister} className="gap-1.5">
              <FileSpreadsheet className="size-4" /> Export Register
            </Button>
          </div>
        </div>

        {/* Metric Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Card>
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-semibold">Total Monthly Payroll</CardDescription>
              <CardTitle className="text-2xl font-bold">{ksh(totalPayroll)}</CardTitle>
            </CardHeader>
          </Card>
          <Card className="border-emerald-500/20 bg-emerald-500/5">
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-semibold text-emerald-700">Total Disbursed</CardDescription>
              <CardTitle className="text-2xl font-bold text-emerald-600">{ksh(totalPaid)}</CardTitle>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader className="pb-2">
              <CardDescription className="text-xs font-semibold">General Operational Expenses</CardDescription>
              <CardTitle className="text-2xl font-bold">{ksh(totalOtherExpenses)}</CardTitle>
            </CardHeader>
          </Card>
        </div>

        <Tabs defaultValue="payroll">
          <TabsList>
            <TabsTrigger value="payroll">Staff Salaries ({payroll.length})</TabsTrigger>
            <TabsTrigger value="expenses">Other Operational Expenses ({expenses.length})</TabsTrigger>
          </TabsList>

          <TabsContent value="payroll" className="mt-4">
            <Card>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b bg-muted/40 text-left text-xs font-semibold text-muted-foreground uppercase">
                        <th className="p-3">Staff Name</th>
                        <th className="p-3">Basic (KES)</th>
                        <th className="p-3">Allowances</th>
                        <th className="p-3">SHA</th>
                        <th className="p-3">NSSF</th>
                        <th className="p-3">PAYE</th>
                        <th className="p-3">Net Pay</th>
                        <th className="p-3">Status</th>
                        <th className="p-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {loadingPayroll ? (
                        <tr><td colSpan={9} className="p-8 text-center text-muted-foreground">Loading payroll...</td></tr>
                      ) : payroll.length === 0 ? (
                        <tr><td colSpan={9} className="p-8 text-center text-muted-foreground">No staff members configured.</td></tr>
                      ) : (
                        payroll.map((p) => (
                          <tr key={p.staff_id} className="hover:bg-muted/20">
                            <td className="p-3">
                              <p className="font-medium">{p.staff_name}</p>
                              <p className="text-xs text-muted-foreground">{p.staff_title || "Teacher"}</p>
                            </td>
                            <td className="p-3">{ksh(p.basic_salary)}</td>
                            <td className="p-3">{ksh(p.allowances)}</td>
                            <td className="p-3 text-muted-foreground">{ksh(p.deduction_sha)}</td>
                            <td className="p-3 text-muted-foreground">{ksh(p.deduction_nssf)}</td>
                            <td className="p-3 text-muted-foreground">{ksh(p.deduction_paye)}</td>
                            <td className="p-3 font-semibold text-foreground">{ksh(p.net_pay)}</td>
                            <td className="p-3">
                              <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
                                p.status === "paid" ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"
                              }`}>
                                {p.status === "paid" ? <CheckCircle className="size-3" /> : <Clock className="size-3" />}
                                {p.status.toUpperCase()}
                              </span>
                            </td>
                            <td className="p-3 text-right space-x-1">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setSelectedStaff(p);
                                  setSalaryDialogOpen(true);
                                }}
                              >
                                Edit Salary
                              </Button>
                              <Button
                                size="sm"
                                variant={p.status === "paid" ? "secondary" : "default"}
                                onClick={() =>
                                  togglePaidMutation.mutate({
                                    recordId: p.id,
                                    isPaid: p.status !== "paid",
                                  })
                                }
                              >
                                {p.status === "paid" ? "Mark Unpaid" : "Mark Paid"}
                              </Button>
                              <Button size="icon" variant="ghost" onClick={() => printSinglePayslip(p)}>
                                <Printer className="size-4" />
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
              <h3 className="font-semibold text-sm">General School Expenses</h3>
              <Button size="sm" onClick={() => setExpenseDialogOpen(true)} className="gap-1.5">
                <Plus className="size-4" /> Record Expense
              </Button>
            </div>
            <Card>
              <CardContent className="p-0">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b bg-muted/40 text-left text-xs font-semibold text-muted-foreground uppercase">
                        <th className="p-3">Date</th>
                        <th className="p-3">Category</th>
                        <th className="p-3">Description</th>
                        <th className="p-3">Amount (KES)</th>
                        <th className="p-3">Payment Method</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {loadingExpenses ? (
                        <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">Loading expenses...</td></tr>
                      ) : expenses.length === 0 ? (
                        <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">No expenses recorded for this month.</td></tr>
                      ) : (
                        expenses.map((e: any) => (
                          <tr key={e.id}>
                            <td className="p-3">{e.spent_on || e.created_at?.slice(0, 10)}</td>
                            <td className="p-3 capitalize">{e.category || "General"}</td>
                            <td className="p-3">{e.description}</td>
                            <td className="p-3 font-semibold">{ksh(Number(e.amount))}</td>
                            <td className="p-3 capitalize">{e.method || "Cash"}</td>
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

        {/* Edit Staff Salary Dialog */}
        <Dialog open={salaryDialogOpen} onOpenChange={setSalaryDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Configure Salary — {selectedStaff?.staff_name}</DialogTitle>
            </DialogHeader>
            {selectedStaff ? (
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  saveSalaryMutation.mutate({
                    staffId: selectedStaff.staff_id,
                    basicSalary: Number(fd.get("basic")),
                    allowances: Number(fd.get("allowances") || 0),
                    deductionNssf: Number(fd.get("nssf") || 0),
                    deductionSha: Number(fd.get("sha") || 0),
                    deductionPaye: Number(fd.get("paye") || 0),
                    otherDeductions: Number(fd.get("other") || 0),
                  });
                }}
              >
                <div>
                  <Label htmlFor="basic">Basic Monthly Salary (KES)</Label>
                  <Input id="basic" name="basic" type="number" defaultValue={selectedStaff.basic_salary} required />
                </div>
                <div>
                  <Label htmlFor="allowances">Allowances (House, Commuter, etc.)</Label>
                  <Input id="allowances" name="allowances" type="number" defaultValue={selectedStaff.allowances} />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label htmlFor="sha">SHA (Healthcare)</Label>
                    <Input id="sha" name="sha" type="number" defaultValue={selectedStaff.deduction_sha} />
                  </div>
                  <div>
                    <Label htmlFor="nssf">NSSF (Pension)</Label>
                    <Input id="nssf" name="nssf" type="number" defaultValue={selectedStaff.deduction_nssf} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label htmlFor="paye">PAYE (Income Tax)</Label>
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
            ) : null}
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
                  spentOn: String(fd.get("date")),
                  method: String(fd.get("method")),
                });
              }}
            >
              <div>
                <Label htmlFor="exp-cat">Expense Category</Label>
                <Select name="category" defaultValue="operations">
                  <SelectTrigger id="exp-cat"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="operations">Operations &amp; Maintenance</SelectItem>
                    <SelectItem value="supplies">Classroom Supplies &amp; Books</SelectItem>
                    <SelectItem value="food">Food &amp; Boarding</SelectItem>
                    <SelectItem value="utilities">Electricity &amp; Water</SelectItem>
                    <SelectItem value="other">Other Expenses</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="exp-amt">Amount (KES)</Label>
                <Input id="exp-amt" name="amount" type="number" required />
              </div>
              <div>
                <Label htmlFor="exp-desc">Description</Label>
                <Input id="exp-desc" name="description" placeholder="e.g. Science lab equipment" required />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="exp-date">Date</Label>
                  <Input id="exp-date" name="date" type="date" defaultValue={new Date().toISOString().slice(0, 10)} required />
                </div>
                <div>
                  <Label htmlFor="exp-method">Payment Method</Label>
                  <Select name="method" defaultValue="bank">
                    <SelectTrigger id="exp-method"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="bank">Bank Transfer</SelectItem>
                      <SelectItem value="mpesa">M-Pesa</SelectItem>
                      <SelectItem value="cash">Cash / Petty Cash</SelectItem>
                      <SelectItem value="cheque">Cheque</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <Button type="submit" className="w-full" disabled={addExpenseMutation.isPending}>
                {addExpenseMutation.isPending ? <Loader2 className="size-4 animate-spin mr-2" /> : null}
                Save Expense
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </AppShell>
  );
}
