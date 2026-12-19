// File helpers that run in the browser: pull text out of uploaded study
// material and shrink photos so they fit in a Vercel request (4.5 MB cap).
import type { InlineFile } from "@/lib/ai-server";

export const MAX_CHARS = 60_000; // per file, keeps prompts within budget

export type FileKind = "pdf" | "docx" | "text" | "image";

export function fileKind(file: File): FileKind | null {
  const name = file.name.toLowerCase();
  const ext = name.includes(".") ? name.split(".").pop()! : "";
  if (file.type === "application/pdf" || ext === "pdf") return "pdf";
  if (ext === "docx" || file.type.includes("wordprocessingml")) return "docx";
  if (["txt", "md"].includes(ext) || file.type.startsWith("text/")) return "text";
  if (file.type.startsWith("image/") || ["png", "jpg", "jpeg", "webp", "heic"].includes(ext))
    return "image";
  return null;
}

/** Text layer of a PDF (empty for scanned PDFs) and its page count. */
export async function pdfText(file: File): Promise<{ text: string; pages: number }> {
  const pdfjs = await import("pdfjs-dist");
  const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    pages.push(content.items.map((it) => ("str" in it ? it.str : "")).join(" "));
  }
  return { text: pages.join("\n\n").slice(0, MAX_CHARS), pages: doc.numPages };
}

export async function docxText(file: File): Promise<string> {
  const mammoth = await import("mammoth");
  const out = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return out.value.slice(0, MAX_CHARS);
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Photo -> JPEG no larger than maxSide px, as base64 for Gemini. Falls back
 * to the original bytes if the browser can't decode it (e.g. HEIC on Chrome). */
export async function compressImage(
  file: File,
  maxSide = 1600,
  quality = 0.82,
): Promise<InlineFile> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", quality);
    return { mime: "image/jpeg", data: dataUrl.slice(dataUrl.indexOf(",") + 1) };
  } catch {
    return { mime: file.type || "image/jpeg", data: toBase64(await file.arrayBuffer()) };
  }
}

export async function fileToInline(file: File): Promise<InlineFile> {
  if (fileKind(file) === "image") return compressImage(file);
  return { mime: "application/pdf", data: toBase64(await file.arrayBuffer()) };
}

export const MAX_UPLOAD_B64 = 3_800_000;
