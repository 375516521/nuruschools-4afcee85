import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  KeyRound,
  Loader2,
  LogOut,
  UserX,
  WifiOff,
} from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { AppShell, useSession } from "@/components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  admissionNumberFromQr,
  getNairobiDateTime,
  startQrCamera,
} from "@/lib/attendance-utils";

export const Route = createFileRoute("/_authenticated/gate-mode")({
  component: GateModePage,
});

const OFFLINE_QUEUE_KEY = "karli_offline_gate_scans";

interface ScannedStudent {
  id: string;
  adm_no: string;
  first_name: string;
  last_name: string;
  guardian_name?: string | null;
  guardian_phone?: string | null;
  photo_url?: string | null;
  grades?: { name: string } | null;
}

interface OfflineGateScan {
  school_id: string;
  student_id: string;
  date: string;
  type: "gate_in" | "gate_out";
  time: string;
  method: "qr" | "pin";
  location: string;
  device_name: string;
}

function readOfflineQueue(): OfflineGateScan[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    return raw ? (JSON.parse(raw) as OfflineGateScan[]) : [];
  } catch {
    return [];
  }
}

function GateModePage() {
  const { data: session } = useSession();
  const navigate = useNavigate();
  const schoolId = session?.profile?.school_id ?? null;
  const userId = session?.user?.id ?? null;
  const qc = useQueryClient();

  const [activeTab, setActiveTab] = useState<"camera" | "pin">("camera");
  const [manualAdm, setManualAdm] = useState("");
  const [manualPin, setManualPin] = useState("");
  const [currentStudent, setCurrentStudent] = useState<ScannedStudent | null>(null);
  const [lastScanStatus, setLastScanStatus] = useState<"success" | "duplicate" | "error" | null>(null);
  const [lastScanMessage, setLastScanMessage] = useState("");
  const [scanType, setScanType] = useState<"gate_in" | "gate_out">("gate_in");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastScannedRef = useRef<{ adm: string; at: number }>({ adm: "", at: 0 });
  const todayStr = getNairobiDateTime().date;

  useEffect(() => {
    setPendingOfflineCount(readOfflineQueue().length);
  }, []);

  const { data: dayStatus } = useQuery({
    queryKey: ["attendance-day", schoolId, todayStr],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("attendance_days")
        .select("*")
        .eq("school_id", schoolId!)
        .eq("date", todayStr)
        .maybeSingle();
      return data;
    },
  });

  const isDayClosed = dayStatus?.status === "closed";

  const { data: todayLogs = [] } = useQuery({
    queryKey: ["gate-logs", schoolId, todayStr],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("attendance_logs")
        .select("id, student_id, type, time, method, students(first_name, last_name, adm_no)")
        .eq("school_id", schoolId!)
        .eq("date", todayStr)
        .in("type", ["gate_in", "gate_out"])
        .order("time", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data ?? [];
    },
  });

  const arrivedCount = todayLogs.filter((l) => l.type === "gate_in").length;
  const exitedCount = todayLogs.filter((l) => l.type === "gate_out").length;

  async function checkTodayScan(studentId: string, type: "gate_in" | "gate_out") {
    if (!schoolId) return null;
    const { data } = await supabase
      .from("attendance_logs")
      .select("id, time")
      .eq("school_id", schoolId)
      .eq("student_id", studentId)
      .eq("date", todayStr)
      .eq("type", type)
      .maybeSingle();
    return data;
  }

  const recordAttendance = useMutation({
    mutationFn: async ({
      student,
      method,
    }: {
      student: ScannedStudent;
      method: "qr" | "pin";
    }) => {
      if (!schoolId) throw new Error("No school selected for this account.");
      if (isDayClosed) throw new Error("Attendance for today is officially closed.");

      const { date, time } = getNairobiDateTime();

      if (!navigator.onLine) {
        const item: OfflineGateScan = {
          school_id: schoolId,
          student_id: student.id,
          date,
          type: scanType,
          time,
          method,
          location: "Main Gate",
          device_name: navigator.userAgent.slice(0, 40),
        };
        const queue = readOfflineQueue();
        const alreadyQueued = queue.some(
          (q) => q.student_id === student.id && q.date === date && q.type === scanType,
        );
        if (alreadyQueued) {
          setLastScanStatus("duplicate");
          setLastScanMessage("Already queued offline for today.");
          return { duplicate: true };
        }
        queue.push(item);
        localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
        setPendingOfflineCount(queue.length);
        setLastScanStatus("success");
        setLastScanMessage(`${student.first_name} saved offline — will sync when online.`);
        toast.info("Saved offline. Will sync automatically when connected.");
        return { offline: true };
      }

      const existing = await checkTodayScan(student.id, scanType);
      if (existing) {
        setLastScanStatus("duplicate");
        setLastScanMessage(
          `Already ${scanType === "gate_in" ? "arrived" : "exited"} at ${existing.time.slice(0, 5)} today.`,
        );
        return { duplicate: true };
      }

      const { error } = await supabase.from("attendance_logs").insert({
        school_id: schoolId,
        student_id: student.id,
        date,
        type: scanType,
        time,
        method,
        location: "Main Gate",
        recorded_by: userId,
        device_name: "Web Terminal",
      });
      if (error) throw error;

      if (student.guardian_phone) {
        const timeShort = time.slice(0, 5);
        const text =
          scanType === "gate_in"
            ? `Hello, ${student.first_name} ${student.last_name} (ADM ${student.adm_no}) arrived at school at ${timeShort} today.`
            : `Hello, ${student.first_name} ${student.last_name} (ADM ${student.adm_no}) left school at ${timeShort} today.`;

        await supabase.from("sms_logs").insert({
          school_id: schoolId,
          student_id: student.id,
          recipient_phone: student.guardian_phone,
          parent_phone: student.guardian_phone,
          recipient_name: student.guardian_name ?? null,
          message: text,
          category: "reminder",
          units: 1,
          status: "sent",
          sent_by: userId,
        });
      }

      setLastScanStatus("success");
      setLastScanMessage(
        `${student.first_name} ${scanType === "gate_in" ? "arrived" : "exited"} at ${time.slice(0, 5)}.`,
      );
      return { success: true };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["attendance-day", schoolId, todayStr] });
      qc.invalidateQueries({ queryKey: ["gate-logs", schoolId, todayStr] });
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : "Failed to record scan.";
      setLastScanStatus("error");
      setLastScanMessage(msg);
      toast.error(msg);
    },
  });

  async function handleVerifyAdm(rawAdm: string, pinCheck?: string) {
    if (!schoolId) return;
    const cleanAdm = admissionNumberFromQr(rawAdm);
    if (!cleanAdm) return;

    const { data: student, error } = await supabase
      .from("students")
      .select("id, adm_no, first_name, last_name, guardian_name, guardian_phone, photo_url, grades(name)")
      .eq("school_id", schoolId)
      .ilike("adm_no", cleanAdm)
      .maybeSingle();

    if (error || !student) {
      setCurrentStudent(null);
      setLastScanStatus("error");
      setLastScanMessage(`No student found with ADM No: ${cleanAdm}`);
      return;
    }

    if (pinCheck !== undefined) {
      const phoneDigits = (student.guardian_phone ?? "").replace(/\D/g, "");
      const expectedPin = phoneDigits.slice(-4);
      if (!expectedPin || pinCheck !== expectedPin) {
        setLastScanStatus("error");
        setLastScanMessage("Incorrect PIN. Use the last 4 digits of the guardian phone.");
        return;
      }
    }

    setCurrentStudent(student as ScannedStudent);
    recordAttendance.mutate({
      student: student as ScannedStudent,
      method: pinCheck !== undefined ? "pin" : "qr",
    });
    if (pinCheck !== undefined) {
      setManualAdm("");
      setManualPin("");
    }
  }

  useEffect(() => {
    if (activeTab !== "camera" || isDayClosed || !videoRef.current) return;
    let stop: (() => void) | null = null;
    let active = true;
    setCameraError(null);

    startQrCamera(videoRef.current, (rawValue) => {
      const adm = admissionNumberFromQr(rawValue);
      const now = Date.now();
      if (!adm) return;
      if (lastScannedRef.current.adm === adm && now - lastScannedRef.current.at < 4000) {
        return;
      }
      lastScannedRef.current = { adm, at: now };
      void handleVerifyAdm(adm);
    })
      .then((cleanup) => {
        if (!active) cleanup();
        else stop = cleanup;
      })
      .catch((err: unknown) => {
        if (active) {
          setCameraError(
            err instanceof Error
              ? err.message
              : "Could not start the camera. Use ADM + PIN instead.",
          );
        }
      });

    return () => {
      active = false;
      if (stop) stop();
    };
  }, [activeTab, isDayClosed, schoolId, scanType]);

  useEffect(() => {
    async function syncOffline() {
      if (!navigator.onLine || !schoolId) return;
      const queue = readOfflineQueue();
      if (queue.length === 0) return;

      const { error } = await supabase.from("attendance_logs").insert(queue);
      if (!error) {
        localStorage.removeItem(OFFLINE_QUEUE_KEY);
        setPendingOfflineCount(0);
        toast.success(`Synced ${queue.length} offline gate scan(s).`);
        qc.invalidateQueries({ queryKey: ["gate-logs", schoolId, todayStr] });
      }
    }

    window.addEventListener("online", syncOffline);
    void syncOffline();
    return () => window.removeEventListener("online", syncOffline);
  }, [schoolId, qc, todayStr]);

  async function handleLockAndSignOut() {
    await supabase.auth.signOut();
    navigate({ to: "/auth", replace: true });
  }

  return (
    <AppShell title="Gate Mode Terminal">
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
          <Link to="/attendance">
            <Button variant="ghost" size="sm">
              <ArrowLeft className="mr-1 size-4" /> Exit Gate Mode
            </Button>
          </Link>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={scanType === "gate_in" ? "default" : "outline"}
              onClick={() => setScanType("gate_in")}
            >
              Gate In
            </Button>
            <Button
              size="sm"
              variant={scanType === "gate_out" ? "default" : "outline"}
              onClick={() => setScanType("gate_out")}
            >
              Gate Out
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleLockAndSignOut}
              title="Sign out to lock this terminal"
            >
              <LogOut className="mr-1 size-4" /> Lock / Sign Out
            </Button>
          </div>
        </div>

        {pendingOfflineCount > 0 ? (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-muted p-3 text-xs">
            <WifiOff className="size-4 text-muted-foreground" />
            <span>{pendingOfflineCount} offline scan(s) waiting to sync.</span>
          </div>
        ) : null}

        {isDayClosed ? (
          <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-center text-destructive">
            <p className="font-semibold">Today&apos;s Attendance is Officially Closed</p>
            <p className="text-xs">Reopen the day from Attendance to record late arrivals.</p>
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-3">
          <Card className="p-3 text-center">
            <p className="text-xs font-medium uppercase text-muted-foreground">Gate In Today</p>
            <p className="mt-1 text-2xl font-bold">{arrivedCount}</p>
          </Card>
          <Card className="p-3 text-center">
            <p className="text-xs font-medium uppercase text-muted-foreground">Gate Out Today</p>
            <p className="mt-1 text-2xl font-bold">{exitedCount}</p>
          </Card>
        </div>

        {lastScanStatus ? (
          <Card
            className={`border-2 p-4 text-center ${
              lastScanStatus === "success"
                ? "border-primary bg-primary/5"
                : lastScanStatus === "duplicate"
                  ? "border-secondary bg-secondary/20"
                  : "border-destructive bg-destructive/10"
            }`}
          >
            <CardContent className="space-y-2 pt-2">
              <div className="flex items-center justify-center gap-2">
                {lastScanStatus === "success" ? (
                  <CheckCircle2 className="size-7 text-primary" />
                ) : lastScanStatus === "duplicate" ? (
                  <AlertTriangle className="size-7 text-foreground" />
                ) : (
                  <UserX className="size-7 text-destructive" />
                )}
                <span className="font-display text-lg font-bold">
                  {lastScanStatus === "success"
                    ? "CONFIRMED"
                    : lastScanStatus === "duplicate"
                      ? "DUPLICATE SCAN"
                      : "ERROR"}
                </span>
              </div>

              {currentStudent ? (
                <div className="flex flex-col items-center">
                  {currentStudent.photo_url ? (
                    <img
                      src={currentStudent.photo_url}
                      alt={`${currentStudent.first_name} ${currentStudent.last_name}`}
                      className="size-20 rounded-full border object-cover"
                    />
                  ) : (
                    <div className="flex size-20 items-center justify-center rounded-full bg-secondary text-2xl font-bold">
                      {currentStudent.first_name[0]}
                    </div>
                  )}
                  <h3 className="mt-2 text-lg font-bold">
                    {currentStudent.first_name} {currentStudent.last_name}
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    ADM: {currentStudent.adm_no} &bull; {currentStudent.grades?.name ?? "General"}
                  </p>
                </div>
              ) : null}

              <Badge variant={lastScanStatus === "error" ? "destructive" : "secondary"}>
                {lastScanMessage}
              </Badge>
            </CardContent>
          </Card>
        ) : null}

        <div className="grid grid-cols-2 gap-2">
          <Button
            variant={activeTab === "camera" ? "default" : "outline"}
            onClick={() => setActiveTab("camera")}
            className="w-full"
          >
            <Camera className="mr-2 size-4" /> Scan QR
          </Button>
          <Button
            variant={activeTab === "pin" ? "default" : "outline"}
            onClick={() => setActiveTab("pin")}
            className="w-full"
          >
            <KeyRound className="mr-2 size-4" /> ADM + PIN
          </Button>
        </div>

        {activeTab === "camera" ? (
          <div className="space-y-2">
            <div className="relative flex aspect-[4/3] items-center justify-center overflow-hidden rounded-xl border bg-muted text-center">
              <video ref={videoRef} className="h-full w-full object-cover" muted playsInline />
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="size-44 rounded-2xl border-4 border-dashed border-primary/80" />
              </div>
              <div className="absolute bottom-3 left-0 right-0 bg-background/80 py-1 text-xs font-medium text-foreground">
                Point camera at student ID card QR code
              </div>
            </div>
            {cameraError ? (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
                {cameraError}
              </div>
            ) : null}
          </div>
        ) : (
          <Card className="p-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleVerifyAdm(manualAdm, manualPin);
              }}
              className="space-y-3"
            >
              <div>
                <label className="text-xs font-semibold">Student Admission Number</label>
                <Input
                  placeholder="e.g. ADM-042"
                  value={manualAdm}
                  onChange={(e) => setManualAdm(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="text-xs font-semibold">Guardian Phone Last 4 Digits (PIN)</label>
                <Input
                  type="password"
                  maxLength={4}
                  placeholder="e.g. 4821"
                  value={manualPin}
                  onChange={(e) => setManualPin(e.target.value)}
                  required
                />
              </div>
              <Button type="submit" className="w-full" disabled={recordAttendance.isPending}>
                {recordAttendance.isPending ? (
                  <Loader2 className="mr-2 size-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="mr-2 size-4" />
                )}
                Confirm {scanType === "gate_in" ? "Arrival" : "Exit"}
              </Button>
            </form>
          </Card>
        )}

        <div className="space-y-2">
          <h3 className="text-sm font-semibold">
            Today&apos;s Gate Manifest ({todayLogs.length} scans)
          </h3>
          <div className="max-h-64 space-y-1.5 overflow-y-auto rounded-md border p-2 text-xs">
            {todayLogs.length === 0 ? (
              <p className="py-4 text-center text-muted-foreground">No gate scans recorded today.</p>
            ) : (
              todayLogs.map((l) => (
                <div key={l.id} className="flex items-center justify-between gap-2 border-b pb-1 last:border-b-0">
                  <span className="truncate">
                    {l.students?.first_name} {l.students?.last_name} ({l.students?.adm_no})
                  </span>
                  <span className="shrink-0 font-mono text-muted-foreground">
                    {l.type === "gate_in" ? "In" : "Out"} {l.time.slice(0, 5)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
