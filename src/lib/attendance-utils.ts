export type AttendanceScanType = "gate_in" | "gate_out" | "bus_board" | "bus_drop";

export function getNairobiDateTime(date = new Date()): { date: string; time: string } {
  const dateParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const getPart = (type: string) => dateParts.find((part) => part.type === type)?.value ?? "";
  const dateValue = `${getPart("year")}-${getPart("month")}-${getPart("day")}`;
  const timeValue = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(date);

  return { date: dateValue, time: timeValue };
}

export function admissionNumberFromQr(rawValue: string): string {
  const value = rawValue.trim();
  try {
    const url = new URL(value);
    const segments = url.pathname.split("/").filter(Boolean);
    const verifyIndex = segments.lastIndexOf("verify");
    const candidate = verifyIndex >= 0 ? segments[verifyIndex + 1] : segments.at(-1);
    return candidate ? decodeURIComponent(candidate).trim() : "";
  } catch {
    return value;
  }
}

export async function startQrCamera(
  video: HTMLVideoElement,
  onValue: (value: string) => void,
): Promise<() => void> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("This browser cannot access a camera. Use the admission number option instead.");
  }
  if (!("BarcodeDetector" in window)) {
    throw new Error("QR scanning is not supported by this browser. Use the admission number option instead.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" } },
    audio: false,
  });
  const Detector = (window as unknown as { BarcodeDetector: new (options: { formats: string[] }) => {
    detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
  } }).BarcodeDetector;
  const detector = new Detector({ formats: ["qr_code"] });
  let stopped = false;
  let frameId = 0;
  video.srcObject = stream;

  try {
    await video.play();
  } catch (error) {
    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    throw error;
  }

  const scanFrame = async () => {
    if (stopped) return;
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      try {
        const codes = await detector.detect(video);
        const value = codes[0]?.rawValue;
        if (value) onValue(value);
      } catch {
        // Continue scanning; camera frames can be undecodable between QR detections.
      }
    }
    if (!stopped) frameId = requestAnimationFrame(() => void scanFrame());
  };

  frameId = requestAnimationFrame(() => void scanFrame());
  return () => {
    stopped = true;
    cancelAnimationFrame(frameId);
    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  };
}