"use client";

import { useEffect, useRef, useState } from "react";
import { Image as ImageIcon, RotateCcw, RotateCw, Trash2, Upload, X } from "lucide-react";

type SignatureSummary = { id: string; processedImageData: string; isActive: boolean; createdAt: string; deactivatedAt?: string | null };

async function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = dataUrl;
  });
}

function canvasDataUrl(canvas: HTMLCanvasElement, mime: "image/png" | "image/jpeg", quality?: number) {
  return canvas.toDataURL(mime, quality);
}

async function prepareSignature(sourceDataUrl: string, rotation: number, intensity: number) {
  const image = await loadImage(sourceDataUrl);
  const quarterTurn = Math.abs(rotation / 90) % 2 === 1;
  const maxSide = 1_400;
  const rawWidth = quarterTurn ? image.naturalHeight : image.naturalWidth;
  const rawHeight = quarterTurn ? image.naturalWidth : image.naturalHeight;
  const scale = Math.min(1, maxSide / Math.max(rawWidth, rawHeight));
  const width = Math.max(1, Math.round(rawWidth * scale));
  const height = Math.max(1, Math.round(rawHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("ไม่สามารถประมวลผลรูปภาพได้");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.translate(width / 2, height / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  const drawWidth = image.naturalWidth * scale;
  const drawHeight = image.naturalHeight * scale;
  ctx.drawImage(image, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);

  const originalImageData = canvasDataUrl(canvas, "image/jpeg", 0.82);
  const pixels = ctx.getImageData(0, 0, width, height);
  const edgeSamples: number[][] = [];
  const step = Math.max(1, Math.floor(Math.min(width, height) / 30));
  for (let x = 0; x < width; x += step) {
    for (const y of [0, height - 1]) {
      const i = (y * width + x) * 4;
      edgeSamples.push([pixels.data[i], pixels.data[i + 1], pixels.data[i + 2]]);
    }
  }
  for (let y = 0; y < height; y += step) {
    for (const x of [0, width - 1]) {
      const i = (y * width + x) * 4;
      edgeSamples.push([pixels.data[i], pixels.data[i + 1], pixels.data[i + 2]]);
    }
  }
  const background = edgeSamples.reduce((sum, rgb) => sum.map((value, i) => value + rgb[i]), [0, 0, 0]).map((value) => value / edgeSamples.length);
  const backgroundLum = background[0] * 0.299 + background[1] * 0.587 + background[2] * 0.114;
  let left = width, top = height, right = -1, bottom = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const red = pixels.data[i], green = pixels.data[i + 1], blue = pixels.data[i + 2];
      const lum = red * 0.299 + green * 0.587 + blue * 0.114;
      const distance = Math.sqrt((red - background[0]) ** 2 + (green - background[1]) ** 2 + (blue - background[2]) ** 2);
      const darkness = Math.max(0, backgroundLum - lum);
      const alpha = Math.max(0, Math.min(255, (distance - 8) * 3.2 * intensity + darkness * 2.2 * intensity));
      pixels.data[i] = 24;
      pixels.data[i + 1] = 24;
      pixels.data[i + 2] = 24;
      pixels.data[i + 3] = alpha < 18 ? 0 : alpha;
      if (pixels.data[i + 3] > 28) {
        left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
      }
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.putImageData(pixels, 0, 0);
  if (right < left || bottom < top) throw new Error("ไม่พบเส้นลายเซ็น กรุณาใช้ภาพที่มีลายเซ็นชัดเจน");
  const padding = Math.max(12, Math.round(Math.max(width, height) * 0.025));
  const cropLeft = Math.max(0, left - padding), cropTop = Math.max(0, top - padding);
  const cropWidth = Math.min(width - cropLeft, right - left + 1 + padding * 2);
  const cropHeight = Math.min(height - cropTop, bottom - top + 1 + padding * 2);
  const cropped = document.createElement("canvas");
  cropped.width = cropWidth;
  cropped.height = cropHeight;
  cropped.getContext("2d")?.drawImage(canvas, cropLeft, cropTop, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);
  return { originalImageData, processedImageData: canvasDataUrl(cropped, "image/png") };
}

export default function StaffSignatureEditor({
  staffId,
  staffName,
  initialSignature,
  onChanged,
}: {
  staffId: string;
  staffName: string;
  initialSignature: string | null;
  onChanged: (imageData: string | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ originalImageData: string; processedImageData: string } | null>(null);
  const [rotation, setRotation] = useState(0);
  const [intensity, setIntensity] = useState(1.2);
  const [history, setHistory] = useState<SignatureSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    fetch(`/api/accounting/staff-signatures/${staffId}`).then((res) => res.json()).then((body) => setHistory(body.signatures ?? [])).catch(() => undefined);
  }, [open, staffId]);

  useEffect(() => {
    if (!source) return;
    let cancelled = false;
    setBusy(true); setError(null);
    prepareSignature(source, rotation, intensity)
      .then((result) => { if (!cancelled) setPreview(result); })
      .catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : "ปรับภาพไม่สำเร็จ"); })
      .finally(() => { if (!cancelled) setBusy(false); });
    return () => { cancelled = true; };
  }, [source, rotation, intensity]);

  function chooseFile(file: File | undefined) {
    if (!file) return;
    if (!(["image/png", "image/jpeg"].includes(file.type))) return setError("รองรับเฉพาะไฟล์ JPG, JPEG และ PNG");
    if (file.size > 8_000_000) return setError("ไฟล์ต้นฉบับต้องไม่เกิน 8 MB");
    const reader = new FileReader();
    reader.onload = () => { setSource(String(reader.result)); setRotation(0); setError(null); };
    reader.onerror = () => setError("อ่านไฟล์ไม่สำเร็จ");
    reader.readAsDataURL(file);
  }

  async function save() {
    if (!preview) return;
    setBusy(true); setError(null);
    const res = await fetch(`/api/accounting/staff-signatures/${staffId}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(preview),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setError(body.error ?? "บันทึกลายเซ็นไม่สำเร็จ");
    onChanged(body.signature.processedImageData);
    setSource(null); setPreview(null);
    const refreshed = await fetch(`/api/accounting/staff-signatures/${staffId}`).then((response) => response.json());
    setHistory(refreshed.signatures ?? []);
  }

  async function remove() {
    if (!confirm(`นำลายเซ็นของ ${staffName} ออกจากการใช้งานใช่ไหม? เอกสารเก่าที่เคยลงนามยังคงแสดงลายเซ็นเดิม`)) return;
    setBusy(true);
    const res = await fetch(`/api/accounting/staff-signatures/${staffId}`, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) return setError("นำลายเซ็นออกไม่สำเร็จ");
    onChanged(null); setOpen(false);
  }

  return (
    <>
      <button onClick={() => setOpen(true)} className="flex items-center gap-2 rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:border-brand-300 hover:text-brand-700">
        {initialSignature ? <img src={initialSignature} alt="ลายเซ็น" className="h-7 w-16 object-contain" /> : <ImageIcon className="h-4 w-4" />}
        {initialSignature ? "เปลี่ยนลายเซ็น" : "แนบลายเซ็น"}
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={(event) => { if (event.currentTarget === event.target) setOpen(false); }}>
          <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between gap-4">
              <div><h2 className="text-lg font-bold text-gray-900">ลายเซ็นอิเล็กทรอนิกส์</h2><p className="text-sm text-gray-500">{staffName} · ระบบจะลบพื้นหลังและครอบตัดให้อัตโนมัติ</p></div>
              <button onClick={() => setOpen(false)} className="rounded-lg p-1 text-gray-400 hover:bg-gray-100"><X className="h-5 w-5" /></button>
            </div>
            <input ref={inputRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(event) => chooseFile(event.target.files?.[0])} />
            <button onClick={() => inputRef.current?.click()} className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-brand-200 bg-brand-50/40 px-4 py-7 text-sm font-medium text-brand-700 hover:bg-brand-50">
              <Upload className="h-5 w-5" /> เลือกภาพถ่ายหรือไฟล์ลายเซ็น (JPG / PNG)
            </button>
            {source && (
              <>
                <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-gray-50 p-3">
                  <button onClick={() => setRotation((value) => value - 90)} className="rounded-lg border bg-white p-2" title="หมุนซ้าย"><RotateCcw className="h-4 w-4" /></button>
                  <button onClick={() => setRotation((value) => value + 90)} className="rounded-lg border bg-white p-2" title="หมุนขวา"><RotateCw className="h-4 w-4" /></button>
                  <label className="flex flex-1 items-center gap-3 text-xs text-gray-600">ความเข้ม <input type="range" min="0.7" max="2.2" step="0.1" value={intensity} onChange={(event) => setIntensity(Number(event.target.value))} className="min-w-32 flex-1" /><span>{intensity.toFixed(1)}</span></label>
                </div>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <PreviewCard title="ภาพต้นฉบับที่จัดแนวแล้ว" image={preview?.originalImageData ?? source} />
                  <PreviewCard title="ภาพที่จะใช้ลงนาม (โปร่งใส)" image={preview?.processedImageData ?? null} checker />
                </div>
              </>
            )}
            {error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
            {history.length > 0 && (
              <div className="mt-5 border-t pt-4"><h3 className="text-sm font-semibold text-gray-700">ประวัติลายเซ็น</h3><div className="mt-2 flex flex-wrap gap-2">{history.map((item) => <div key={item.id} className={`rounded-lg border p-2 ${item.isActive ? "border-emerald-300 bg-emerald-50" : "border-gray-200"}`}><img src={item.processedImageData} alt="ประวัติลายเซ็น" className="h-9 w-24 object-contain" /><p className="mt-1 text-[10px] text-gray-500">{new Date(item.createdAt).toLocaleString("th-TH")}{item.isActive ? " · ใช้งานอยู่" : ""}</p></div>)}</div></div>
            )}
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
              <button onClick={remove} disabled={busy || !initialSignature} className="flex items-center gap-1.5 text-sm text-red-600 disabled:opacity-30"><Trash2 className="h-4 w-4" /> นำลายเซ็นออก</button>
              <div className="flex gap-2"><button onClick={() => setOpen(false)} className="rounded-xl border px-4 py-2 text-sm text-gray-600">ยกเลิก</button><button onClick={save} disabled={busy || !preview} className="rounded-xl bg-brand-600 px-5 py-2 text-sm font-medium text-white disabled:opacity-40">{busy ? "กำลังประมวลผล..." : "บันทึกลายเซ็น"}</button></div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function PreviewCard({ title, image, checker }: { title: string; image: string | null; checker?: boolean }) {
  return <div><p className="mb-1 text-xs font-medium text-gray-600">{title}</p><div className={`flex h-44 items-center justify-center overflow-hidden rounded-xl border p-3 ${checker ? "bg-[linear-gradient(45deg,#eee_25%,transparent_25%),linear-gradient(-45deg,#eee_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#eee_75%),linear-gradient(-45deg,transparent_75%,#eee_75%)] bg-[length:20px_20px] bg-[position:0_0,0_10px,10px_-10px,-10px_0px]" : "bg-white"}`}>{image ? <img src={image} alt={title} className="max-h-full max-w-full object-contain" /> : <span className="text-xs text-gray-400">กำลังประมวลผล...</span>}</div></div>;
}
