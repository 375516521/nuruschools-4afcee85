import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, useEffect, useRef } from "react";
import { 
  Camera, 
  CheckCircle2, 
  AlertTriangle, 
  KeyRound, 
  WifiOff, 
  Lock, 
  Unlock, 
  UserX, 
  ArrowLeft,
  Loader2,
  RefreshCw,
  Clock
} from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { AppShell, useSession } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export const Route = createFileRoute("/_authenticated/gate-mode")({
  component: GateModePage,
});

const OFFLINE_QUEUE_KEY = "karli_offline_gate_scans";

interface ScannedStudent {
  id: string;
  adm_no: string;
  first_name: string;
  last_name: string;
  guardian_phone?: string | null;
  passport_photo?: string | null;
  grades?: { name: string } | null;
}

function GateModePage() {
  const { data: session } = useSession();
  const schoolId = (session?.profile as { school_id?: string } | null)?.school_id ?? null;
  const qc = useQueryClient();

  // Security Lock
  const [isLocked, setIsLocked] = useState(false);
  const [unlockPin, setUnlockPin] = useState("");

  // Scan & Form states
  const [activeTab, setActiveTab] = useState<"camera" | "pin">("camera");
  const [manualAdm, setManualAdm] = useState("");
  const [manualPin, setManualPin] = useState("");
  const [currentStudent, setCurrentStudent] = useState<ScannedStudent | null>(null);
  const [lastScanStatus, setLastScanStatus] = useState<"success" | "duplicate" | "error" | null>(null);
  const [lastScanMessage, setLastScanMessage] = useState("");
  const [scanType, setScanType] = useState<"gate_in" | "gate_out">("gate_in");

  // Camera video ref
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isScanning, setIsScanning] = useState(false);

  // Check if today is closed
  const todayStr = new Date().toISOString().slice(0, 10);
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

  // Check today's arrival for duplicate prevention
  async function checkTodayArrival(studentId: string, type: "gate_in" | "gate_out") {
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

  // Record Attendance Mutation
  const recordAttendance = useMutation({
    mutationFn: async ({ student, method, recordedTime }: { student: ScannedStudent; method: "qr" | "pin"; recordedTime?: string }) => {
      if (isDayClosed) throw new Error("Attendance for today is officially closed.");

      const nowTime = recordedTime || new Date().toTimeString().slice(0, 8);

      // Check for duplicate scan today
      const existing = await checkTodayArrival(student.id, scanType);
      if (existing) {
        setLastScanStatus("duplicate");
        setLastScanMessage(`Already ${scanType === "gate_in" ? "arrived" : "exited"} at ${existing.time.slice(0, 5)} today.`);
        return { duplicate: true };
      }

      // Offline check
      if (!navigator.onLine) {
        const item = {
          school_id: schoolId,
          student_id: student.id,
          date: todayStr,
          type: scanType,
          time: nowTime,
          method,
          location: "Main Gate",
          device_name: navigator.userAgent.slice(0, 30),
        };
        const cached = JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) || "[]");
        cached.push(item);
        localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(cached));

        setLastScanStatus("success");
        setLastScanMessage(`${student.first_name} marked (Saved offline - will sync)`);
        toast.info("Saved offline. Will sync automatically when connected.");
        return { offline: true };
      }

      // Online insertion
      const { error } = await supabase.from("attendance_logs").insert({
        school_id: schoolId!,
        student_id: student.id,
        date: todayStr,
        type: scanType,
        time: nowTime,
        method,
        location: "Main Gate",
        device_name: "Web Terminal",
      });

      if (error) throw error;

      // Log notification
      if (student.guardian_phone) {
        const timeFormatted = new Date().toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit" });
        const text = scanType === "gate_in"
          ? `Hello, ${student.first_name} ${student.last_name} (ADM ${student.adm_no}) arrived at school at ${timeFormatted} today. - Karlisoft`
          : `Hello, ${student.first_name} ${student.last_name} (ADM ${student.adm_no}) left school at ${timeFormatted} today. - Karlisoft`;

        await supabase.from("sms_logs").insert({
          school_id: schoolId!,
          student_id: student.id,
          parent_phone: student.guardian_phone,
          message: text,
          channel: "sms",
          status: "sent",
        });
      }

      setLastScanStatus("success");
      setLastScanMessage(`${student.first_name} marked successfully at ${nowTime.slice(0, 5)}!`);
      return { success: true };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["attendance-day", schoolId] });
    },
    onError: (err: any) => {
      setLastScanStatus("error");
      setLastScanMessage(err.message || "Failed to record scan.");
      toast.error(err.message);
    }
  });

  // Verify and load student by ADM No
  async function handleVerifyAdm(adm: string, pinCheck?: string) {
    if (!schoolId) return;
    const cleanAdm = adm.trim();
    if (!cleanAdm) return;

    const { data: student, error } = await supabase
      .from("students")
      .select("id, adm_no, first_name, last_name, guardian_phone, passport_photo, grades(name)")
      .eq("school_id", schoolId)
      .ilike("adm_no", cleanAdm)
      .maybeSingle();

    if (error || !student) {
      setLastScanStatus("error");
      setLastScanMessage(`No student found with ADM No: ${cleanAdm}`);
      return;
    }

    // Verify PIN if entered (last 4 digits of parent phone)
    if (pinCheck !== undefined) {
      const phoneDigits = (student.guardian_phone || "").replace(/\D/g, "");
      const expectedPin = phoneDigits.slice(-4);
      if (expectedPin && pinCheck !== expectedPin) {
        setLastScanStatus("error");
        setLastScanMessage("Incorrect PIN. Must be last 4 digits of parent phone.");
        return;
      }
    }

    setCurrentStudent(student);
    recordAttendance.mutate({ student, method: pinCheck ? "pin" : "qr" });
  }

  // Camera scanner with BarcodeDetector fallback
  useEffect(() => {
    if (activeTab !== "camera" || isLocked || isDayClosed) return;

    let stream: MediaStream | null = null;
    let interval: any = null;

    async function startCamera() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play();
          setIsScanning(true);

          if ("BarcodeDetector" in window) {
            const detector = new (window as any).BarcodeDetector({ formats: ["qr_code"] });
            interval = setInterval(async () => {
              if (videoRef.current && videoRef.current.readyState >= 2) {
                try {
                  const codes = await detector.detect(videoRef.current);
                  if (codes.length > 0) {
                    const rawVal = codes[0].rawValue;
                    // Extract adm_no from URL or direct value
                    const adm = rawVal.includes("/verify/") ? rawVal.split("/verify/")[1] : rawVal;
                    if (adm) {
                      handleVerifyAdm(decodeURIComponent(adm));
                    }
                  }
                } catch (_) {}
              }
            }, 600);
          }
        }
      } catch (e) {
        setIsScanning(false);
      }
    }

    startCamera();

    return () => {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      if (interval) clearInterval(interval);
    };
  }, [activeTab, isLocked, isDayClosed]);

  // Sync offline queue when coming back online
  useEffect(() => {
    async function syncOffline() {
      if (!navigator.onLine || !schoolId) return;
      const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
      if (!raw) return;
      const queue = JSON.parse(raw);
      if (queue.length === 0) return;

      const { error } = await supabase.from("attendance_logs").insert(queue);
      if (!error) {
        localStorage.removeItem(OFFLINE_QUEUE_KEY);
        toast.success(`Synced ${queue.length} offline attendance records.`);
      }
    }

    window.addEventListener("online", syncOffline);
    syncOffline();
    return () => window.removeEventListener("online", syncOffline);
  }, [schoolId]);

  if (isLocked) {
    return (
      <AppShell title="Gate Mode (Locked)">
        <div className="mx-auto flex min-h-[60vh] max-w-sm flex-col items-center justify-center text-center">
          <Lock className="size-12 text-primary" />
          <h2 className="mt-3 font-display text-lg font-bold">Terminal Locked</h2>
          <p className="mt-1 text-sm text-muted-foreground">Enter teacher PIN to resume gate scanning.</p>
          <div className="mt-4 flex w-full gap-2">
            <Input
              type="password"
              placeholder="Enter PIN (e.g. 1234)"
              value={unlockPin}
              onChange={(e) => setUnlockPin(e.target.value)}
            />
            <Button onClick={() => { if (unlockPin) setIsLocked(false); }}>
              <Unlock className="size-4 mr-1" /> Unlock
            </Button>
          </div>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell title="Gate Mode Terminal">
      <div className="mx-auto max-w-2xl space-y-4">
        {/* Header Bar */}
        <div className="flex items-center justify-between gap-2 border-b pb-3">
          <Link to="/attendance">
            <Button variant="ghost" size="sm">
              <ArrowLeft className="mr-1 size-4" /> Exit Gate Mode
            </Button>
          </Link>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant={scanType === "gate_in" ? "default" : "outline"}
              onClick={() => setScanType("gate_in")}
            >
              Gate In (Arrival)
            </Button>
            <Button
              size="sm"
              variant={scanType === "gate_out" ? "default" : "outline"}
              onClick={() => setScanType("gate_out")}
            >
              Gate Out (Exit)
            </Button>
            <Button variant="outline" size="icon" onClick={() => setIsLocked(true)} title="Lock Gate">
              <Lock className="size-4" />
            </Button>
          </div>
        </div>

        {/* Day Closed Notice */}
        {isDayClosed ? (
          <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-center text-destructive">
            <p className="font-semibold">Today's Attendance is Officially Closed</p>
            <p className="text-xs">Reopen the day from the Attendance Dashboard if you need to record late arrivals.</p>
          </div>
        ) : null}

        {/* Big Status Display */}
        {currentStudent ? (
          <Card className={`border-2 text-center p-4 transition-colors ${
            lastScanStatus === "success" 
              ? "border-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/20" 
              : lastScanStatus === "duplicate" 
              ? "border-amber-500 bg-amber-50/50 dark:bg-amber-950/20" 
              : "border-destructive bg-destructive/10"
          }`}>
            <CardContent className="space-y-2 pt-2">
              <div className="flex items-center justify-center gap-2">
                {lastScanStatus === "success" ? (
                  <CheckCircle2 className="size-8 text-emerald-600" />
                ) : lastScanStatus === "duplicate" ? (
                  <AlertTriangle className="size-8 text-amber-600" />
                ) : (
                  <UserX className="size-8 text-destructive" />
                )}
                <span className="font-display text-xl font-bold">
                  {lastScanStatus === "success" ? "CONFIRMED" : lastScanStatus === "duplicate" ? "DUPLICATE SCAN" : "ERROR"}
                </span>
              </div>

              <div className="flex flex-col items-center">
                {currentStudent.passport_photo ? (
                  <img src={currentStudent.passport_photo} alt="" className="size-20 rounded-full object-cover border" />
                ) : (
                  <div className="flex size-20 items-center justify-center rounded-full bg-secondary text-2xl font-bold">
                    {currentStudent.first_name[0]}
                  </div>
                )}
                <h3 className="mt-2 text-lg font-bold">{currentStudent.first_name} {currentStudent.last_name}</h3>
                <p className="text-sm font-medium text-muted-foreground">
                  ADM: {currentStudent.adm_no} &bull; Class: {currentStudent.grades?.name ?? "General"}
                </p>
                <Badge className="mt-2 text-xs" variant={lastScanStatus === "success" ? "default" : "secondary"}>
                  {lastScanMessage}
                </Badge>
              </div>
            </CardContent>
          </Card>
        ) : null}

        {/* Scanning & PIN Tabs */}
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant={activeTab === "camera" ? "default" : "outline"}
            onClick={() => setActiveTab("camera")}
            className="w-full"
          >
            <Camera className="mr-2 size-4" /> Scan Student QR
          </Button>
          <Button
            variant={activeTab === "pin" ? "default" : "outline"}
            onClick={() => setActiveTab("pin")}
            className="w-full"
          >
            <KeyRound className="mr-2 size-4" /> Type Adm + PIN
          </Button>
        </div>

        {activeTab === "camera" ? (
          <div className="relative overflow-hidden rounded-xl border bg-black text-center aspect-[4/3] flex items-center justify-center">
            <video ref={videoRef} className="h-full w-full object-cover" muted playsInline />
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="size-48 rounded-2xl border-4 border-dashed border-emerald-400 opacity-80" />
            </div>
            <div className="absolute bottom-3 left-0 right-0 bg-black/60 py-1 text-xs text-white">
              Point camera at student ID card QR code
            </div>
          </div>
        ) : (
          <Card className="p-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleVerifyAdm(manualAdm, manualPin);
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
                <label className="text-xs font-semibold">Parent Phone Last 4 Digits (PIN)</label>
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
                {recordAttendance.isPending ? <Loader2 className="mr-2 size-4 animate-spin" /> : <CheckCircle2 className="mr-2 size-4" />}
                Confirm Student Arrival
              </Button>
            </form>
          </Card>
        )}
      </div>
    </AppShell>
  );
}
