import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Camera,
  Keyboard,
  Loader2,
  WifiOff,
} from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { AppShell, useSession } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  admissionNumberFromQr,
  getNairobiDateTime,
  startQrCamera,
} from "@/lib/attendance-utils";

export const Route = createFileRoute("/_authenticated/bus-mode")({
  component: BusModePage,
});

const OFFLINE_BUS_QUEUE_KEY = "karli_offline_bus_scans";
const BUS_SETTINGS_KEY = "karli_bus_mode_settings";

interface OfflineBusScan {
  school_id: string;
  student_id: string;
  date: string;
  type: "bus_board" | "bus_drop";
  time: string;
  location: string;
  method: "qr" | "pin";
  bus_number: string;
  route_name: string;
  trip_type: "morning" | "evening";
}

function readOfflineBusQueue(): OfflineBusScan[] {
  try {
    const raw = localStorage.getItem(OFFLINE_BUS_QUEUE_KEY);
    return raw ? (JSON.parse(raw) as OfflineBusScan[]) : [];
  } catch {
    return [];
  }
}

function BusModePage() {
  const { data: session } = useSession();
  const schoolId = session?.profile?.school_id ?? null;
  const userId = session?.user?.id ?? null;
  const qc = useQueryClient();

  const [route, setRoute] = useState("Route 1 - Westlands");
  const [busNo, setBusNo] = useState("KCA 123X");
  const [tripType, setTripType] = useState<"morning" | "evening">("morning");
  const [scanAction, setScanAction] = useState<"bus_board" | "bus_drop">("bus_board");
  const [activeTab, setActiveTab] = useState<"manual" | "camera">("manual");
  const [admInput, setAdmInput] = useState("");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastScannedRef = useRef<{ adm: string; at: number }>({ adm: "", at: 0 });
  const todayStr = getNairobiDateTime().date;

  // Restore saved bus settings on client mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem(BUS_SETTINGS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as {
          route?: string;
          busNo?: string;
          tripType?: "morning" | "evening";
        };
        if (parsed.route) setRoute(parsed.route);
        if (parsed.busNo) setBusNo(parsed.busNo);
        if (parsed.tripType === "morning" || parsed.tripType === "evening") {
          setTripType(parsed.tripType);
        }
      }
    } catch {
      // Ignore corrupt local settings
    }
    setPendingOfflineCount(readOfflineBusQueue().length);
  }, []);

  // Persist bus settings
  useEffect(() => {
    try {
      localStorage.setItem(BUS_SETTINGS_KEY, JSON.stringify({ route, busNo, tripType }));
    } catch {
      // Ignore storage quota errors
    }
  }, [route, busNo, tripType]);

  const { data: busLogs = [] } = useQuery({
    queryKey: ["bus-logs", schoolId, todayStr, busNo, tripType],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("attendance_logs")
        .select("id, student_id, type, time, students(first_name, last_name, adm_no)")
        .eq("school_id", schoolId!)
        .eq("date", todayStr)
        .eq("bus_number", busNo)
        .eq("trip_type", tripType)
        .order("time", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const boardedCount = busLogs.filter((l) => l.type === "bus_board").length;
  const droppedCount = busLogs.filter((l) => l.type === "bus_drop").length;

  const recordBusScan = useMutation({
    mutationFn: async ({ rawAdm, method }: { rawAdm: string; method: "qr" | "pin" }) => {
      if (!schoolId) throw new Error("No school selected for this account.");
      const cleanAdm = admissionNumberFromQr(rawAdm);
      if (!cleanAdm) throw new Error("Enter or scan a valid admission number.");

      const { data: student, error: lookupError } = await supabase
        .from("students")
        .select("id, adm_no, first_name, last_name, guardian_name, guardian_phone")
        .eq("school_id", schoolId)
        .ilike("adm_no", cleanAdm)
        .maybeSingle();

      if (lookupError || !student) {
        throw new Error(`Learner with ADM ${cleanAdm} not found.`);
      }

      const { date, time } = getNairobiDateTime();

      if (!navigator.onLine) {
        const queue = readOfflineBusQueue();
        const duplicateOffline = queue.some(
          (q) =>
            q.student_id === student.id &&
            q.date === date &&
            q.type === scanAction &&
            q.trip_type === tripType,
        );
        if (duplicateOffline) {
          toast.warning(`${student.first_name} is already queued offline for this trip.`);
          return;
        }
        queue.push({
          school_id: schoolId,
          student_id: student.id,
          date,
          type: scanAction,
          time,
          location: route,
          method,
          bus_number: busNo,
          route_name: route,
          trip_type: tripType,
        });
        localStorage.setItem(OFFLINE_BUS_QUEUE_KEY, JSON.stringify(queue));
        setPendingOfflineCount(queue.length);
        toast.info(`${student.first_name} saved offline — will sync when online.`);
        setAdmInput("");
        return;
      }

      // Duplicate check for same student, date, trip, and action
      const { data: existing } = await supabase
        .from("attendance_logs")
        .select("id, time")
        .eq("school_id", schoolId)
        .eq("student_id", student.id)
        .eq("date", date)
        .eq("type", scanAction)
        .eq("trip_type", tripType)
        .maybeSingle();

      if (existing) {
        toast.warning(
          `${student.first_name} already ${scanAction === "bus_board" ? "boarded" : "dropped"} at ${existing.time.slice(0, 5)}.`,
        );
        return;
      }

      const { error } = await supabase.from("attendance_logs").insert({
        school_id: schoolId,
        student_id: student.id,
        date,
        type: scanAction,
        time,
        location: route,
        method,
        recorded_by: userId,
        bus_number: busNo,
        route_name: route,
        trip_type: tripType,
      });
      if (error) throw error;

      if (student.guardian_phone) {
        const timeShort = time.slice(0, 5);
        const msg =
          scanAction === "bus_board"
            ? `Hello, ${student.first_name} boarded Bus ${busNo} on ${route} at ${timeShort}.`
            : `Hello, ${student.first_name} was safely dropped from Bus ${busNo} on ${route} at ${timeShort}.`;

        await supabase.from("sms_logs").insert({
          school_id: schoolId,
          student_id: student.id,
          recipient_phone: student.guardian_phone,
          parent_phone: student.guardian_phone,
          recipient_name: student.guardian_name ?? null,
          message: msg,
          category: "reminder",
          units: 1,
          status: "sent",
          sent_by: userId,
        });
      }

      toast.success(
        `${student.first_name} ${scanAction === "bus_board" ? "boarded" : "dropped"} at ${time.slice(0, 5)}.`,
      );
      setAdmInput("");
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["bus-logs", schoolId, todayStr, busNo, tripType] });
    },
    onError: (e: unknown) => {
      toast.error(e instanceof Error ? e.message : "Failed to log bus scan.");
    },
  });

  useEffect(() => {
    if (activeTab !== "camera" || !videoRef.current) return;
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
      recordBusScan.mutate({ rawAdm: adm, method: "qr" });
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
              : "Could not start the camera. Use manual ADM entry instead.",
          );
        }
      });

    return () => {
      active = false;
      if (stop) stop();
    };
  }, [activeTab, schoolId, busNo, route, tripType, scanAction]);

  useEffect(() => {
    async function syncOffline() {
      if (!navigator.onLine || !schoolId) return;
      const queue = readOfflineBusQueue();
      if (queue.length === 0) return;

      const { error } = await supabase.from("attendance_logs").insert(queue);
      if (!error) {
        localStorage.removeItem(OFFLINE_BUS_QUEUE_KEY);
        setPendingOfflineCount(0);
        toast.success(`Synced ${queue.length} offline bus scan(s).`);
        qc.invalidateQueries({ queryKey: ["bus-logs", schoolId, todayStr] });
      }
    }

    window.addEventListener("online", syncOffline);
    void syncOffline();
    return () => window.removeEventListener("online", syncOffline);
  }, [schoolId, qc, todayStr]);

  return (
    <AppShell title="Bus Transport Mode">
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
          <Link to="/attendance">
            <Button variant="ghost" size="sm">
              <ArrowLeft className="mr-1 size-4" /> Back to Attendance
            </Button>
          </Link>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant={scanAction === "bus_board" ? "default" : "outline"}
              onClick={() => setScanAction("bus_board")}
            >
              Boarding
            </Button>
            <Button
              size="sm"
              variant={scanAction === "bus_drop" ? "default" : "outline"}
              onClick={() => setScanAction("bus_drop")}
            >
              Dropping
            </Button>
          </div>
        </div>

        {pendingOfflineCount > 0 ? (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-muted p-3 text-xs">
            <WifiOff className="size-4 text-muted-foreground" />
            <span>{pendingOfflineCount} offline bus scan(s) waiting to sync.</span>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
          <div>
            <label className="font-semibold">Bus No</label>
            <Input value={busNo} onChange={(e) => setBusNo(e.target.value)} />
          </div>
          <div>
            <label className="font-semibold">Route</label>
            <Input value={route} onChange={(e) => setRoute(e.target.value)} />
          </div>
          <div>
            <label className="font-semibold">Trip</label>
            <Select value={tripType} onValueChange={(v) => setTripType(v as "morning" | "evening")}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="morning">Morning Pickup</SelectItem>
                <SelectItem value="evening">Evening Drop</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Card className="text-center">
            <CardHeader className="p-3">
              <CardTitle className="text-xs uppercase text-muted-foreground">Boarded</CardTitle>
            </CardHeader>
            <CardContent className="p-3 pt-0 text-2xl font-bold">{boardedCount}</CardContent>
          </Card>
          <Card className="text-center">
            <CardHeader className="p-3">
              <CardTitle className="text-xs uppercase text-muted-foreground">Dropped</CardTitle>
            </CardHeader>
            <CardContent className="p-3 pt-0 text-2xl font-bold">{droppedCount}</CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button
            variant={activeTab === "manual" ? "default" : "outline"}
            onClick={() => setActiveTab("manual")}
          >
            <Keyboard className="mr-2 size-4" /> Type / USB Scan
          </Button>
          <Button
            variant={activeTab === "camera" ? "default" : "outline"}
            onClick={() => setActiveTab("camera")}
          >
            <Camera className="mr-2 size-4" /> Camera QR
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
                if (admInput.trim()) {
                  recordBusScan.mutate({ rawAdm: admInput, method: "qr" });
                }
              }}
              className="flex gap-2"
            >
              <Input
                placeholder="Scan or Type Student ADM No..."
                value={admInput}
                onChange={(e) => setAdmInput(e.target.value)}
                className="text-base"
                autoFocus
              />
              <Button type="submit" disabled={recordBusScan.isPending}>
                {recordBusScan.isPending ? <Loader2 className="size-4 animate-spin" /> : "Log"}
              </Button>
            </form>
          </Card>
        )}

        <div className="space-y-2">
          <h3 className="text-sm font-semibold">
            Today&apos;s Manifest ({busLogs.length} events)
          </h3>
          <div className="max-h-60 space-y-1.5 overflow-y-auto rounded-md border p-2 text-xs">
            {busLogs.length === 0 ? (
              <p className="py-4 text-center text-muted-foreground">No bus scans recorded for this trip.</p>
            ) : (
              busLogs.map((l) => (
                <div key={l.id} className="flex items-center justify-between gap-2 border-b pb-1 last:border-b-0">
                  <span className="truncate">
                    {l.students?.first_name} {l.students?.last_name} ({l.students?.adm_no})
                  </span>
                  <span className="shrink-0 font-mono text-muted-foreground">
                    {l.type === "bus_board" ? "Boarded" : "Dropped"} at {l.time.slice(0, 5)}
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
