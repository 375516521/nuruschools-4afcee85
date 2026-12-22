import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Bus, ArrowLeft, CheckCircle2, QrCode, AlertCircle, Loader2 } from "lucide-react";
import { toast } from "sonner";

import { supabase } from "@/integrations/supabase/client";
import { AppShell, useSession } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export const Route = createFileRoute("/_authenticated/bus-mode")({
  component: BusModePage,
});

function BusModePage() {
  const { data: session } = useSession();
  const schoolId = (session?.profile as { school_id?: string } | null)?.school_id ?? null;
  const qc = useQueryClient();

  const [route, setRoute] = useState("Route 1 - Westlands");
  const [busNo, setBusNo] = useState("KCA 123X");
  const [tripType, setTripType] = useState<"morning" | "evening">("morning");
  const [scanAction, setScanAction] = useState<"bus_board" | "bus_drop">("bus_board");
  const [admInput, setAdmInput] = useState("");

  const todayStr = new Date().toISOString().slice(0, 10);

  // Fetch today's bus logs
  const { data: busLogs } = useQuery({
    queryKey: ["bus-logs", schoolId, todayStr, busNo, tripType],
    enabled: !!schoolId,
    queryFn: async () => {
      const { data } = await supabase
        .from("attendance_logs")
        .select("id, student_id, type, time, students(first_name, last_name, adm_no)")
        .eq("school_id", schoolId!)
        .eq("date", todayStr)
        .eq("bus_number", busNo)
        .eq("trip_type", tripType);
      return data ?? [];
    },
  });

  const boardedCount = (busLogs ?? []).filter((l) => l.type === "bus_board").length;
  const droppedCount = (busLogs ?? []).filter((l) => l.type === "bus_drop").length;

  const recordBusScan = useMutation({
    mutationFn: async (adm: string) => {
      if (!schoolId) return;
      const { data: student } = await supabase
        .from("students")
        .select("id, adm_no, first_name, last_name, guardian_phone")
        .eq("school_id", schoolId)
        .ilike("adm_no", adm.trim())
        .maybeSingle();

      if (!student) throw new Error(`Learner with ADM ${adm} not found.`);

      const timeNow = new Date().toTimeString().slice(0, 8);
      const { error } = await supabase.from("attendance_logs").insert({
        school_id: schoolId,
        student_id: student.id,
        date: todayStr,
        type: scanAction,
        time: timeNow,
        location: route,
        method: "qr",
        bus_number: busNo,
        route_name: route,
        trip_type: tripType,
      });

      if (error) throw error;

      // Send SMS
      if (student.guardian_phone) {
        const msg = scanAction === "bus_board"
          ? `Hello, ${student.first_name} boarded Bus ${busNo} on ${route} at ${timeNow.slice(0, 5)}. - Karlisoft`
          : `Hello, ${student.first_name} safely dropped from Bus ${busNo} on ${route} at ${timeNow.slice(0, 5)}. - Karlisoft`;

        await supabase.from("sms_logs").insert({
          school_id: schoolId,
          student_id: student.id,
          parent_phone: student.guardian_phone,
          message: msg,
          channel: "sms",
        });
      }

      toast.success(`${student.first_name} ${scanAction === "bus_board" ? "boarded" : "dropped"} logged!`);
      setAdmInput("");
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["bus-logs"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  return (
    <AppShell title="Bus Transport Mode">
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="flex items-center justify-between border-b pb-2">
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

        {/* Route & Bus Settings */}
        <div className="grid grid-cols-3 gap-2 text-xs">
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
            <Select value={tripType} onValueChange={(v: any) => setTripType(v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="morning">Morning Pickup</SelectItem>
                <SelectItem value="evening">Evening Drop</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Live Counters */}
        <div className="grid grid-cols-2 gap-3">
          <Card className="bg-emerald-50 text-center dark:bg-emerald-950/20">
            <CardHeader className="p-3"><CardTitle className="text-xs uppercase text-emerald-800 dark:text-emerald-400">Boarded</CardTitle></CardHeader>
            <CardContent className="p-3 pt-0 text-2xl font-bold text-emerald-700">{boardedCount}</CardContent>
          </Card>
          <Card className="bg-blue-50 text-center dark:bg-blue-950/20">
            <CardHeader className="p-3"><CardTitle className="text-xs uppercase text-blue-800 dark:text-blue-400">Dropped</CardTitle></CardHeader>
            <CardContent className="p-3 pt-0 text-2xl font-bold text-blue-700">{droppedCount}</CardContent>
          </Card>
        </div>

        {/* Quick Admission Barcode/PIN Input */}
        <Card className="p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (admInput) recordBusScan.mutate(admInput);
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

        {/* Manifest Log */}
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Today's Manifest ({busLogs?.length ?? 0} events)</h3>
          <div className="max-h-60 space-y-1.5 overflow-y-auto rounded-md border p-2 text-xs">
            {(busLogs ?? []).map((l: any) => (
              <div key={l.id} className="flex items-center justify-between border-b pb-1">
                <span>{l.students?.first_name} {l.students?.last_name} ({l.students?.adm_no})</span>
                <span className="font-mono text-muted-foreground">{l.type === "bus_board" ? "Boarded" : "Dropped"} at {l.time.slice(0, 5)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
