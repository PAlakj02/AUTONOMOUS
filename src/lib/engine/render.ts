// Printable pages, built in the browser. Each returns a complete HTML document
// with print CSS; the print dialog (lib/print.ts) prints it, and "Save as PDF"
// in that dialog gives a PDF. Replaces the server-side PDF rendering.
import type { Blueprint, Question } from "./paper";
import type { StructuredInfo } from "./design";

const esc = (s: unknown) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

const PAPER_SIZES: Record<string, [number, number]> = {
  A3: [297, 420],
  A4: [210, 297],
  A5: [148, 210],
  LETTER: [216, 279],
};

function pageSize(size: string, orientation: string): string {
  const [w, h] = PAPER_SIZES[(size || "A4").toUpperCase()] ?? PAPER_SIZES["A4"]!;
  return orientation === "landscape" ? `${h}mm ${w}mm` : `${w}mm ${h}mm`;
}

export interface PaperForRender {
  title: string;
  subject: string;
  grade: string | null;
  board: string | null;
  duration_minutes: number;
  total_marks: number;
  blueprint: Blueprint;
  questions: Question[];
}

export function paperHtml(p: PaperForRender, includeAnswers: boolean): string {
  const L = "ABCD";
  const sections = p.blueprint.sections
    .map((sec) => {
      const qs = p.questions.filter((q) => q.section === sec.id);
      const marks = qs.reduce((a, q) => a + q.marks, 0);
      const body = qs
        .map((q) => {
          const opts = q.options?.length
            ? `<div class="opts">${q.options
                .map(
                  (o, i) =>
                    `<span class="${includeAnswers && q.answer === L[i] ? "correct" : ""}">(${L[i]!.toLowerCase()}) ${esc(o)}</span>`,
                )
                .join("")}</div>`
            : "";
          const ans = includeAnswers
            ? `<div class="ans"><b>Answer:</b> ${esc(q.answer)}${
                q.options && L.includes(q.answer) && q.answer
                  ? ` — ${esc(q.options[L.indexOf(q.answer)])}`
                  : ""
              }${q.marking_scheme ? `<div class="ms"><b>Marking:</b> ${esc(q.marking_scheme)}</div>` : ""}</div>`
            : "";
          return `<div class="q"><span class="qn">Q${q.number}.</span><div class="qb">${esc(q.question)}${opts}${ans}</div><span class="qm">[${q.marks}]</span></div>`;
        })
        .join("");
      return `<div class="section-title">${esc(sec.title)} <span>(${sec.num_questions} × ${sec.marks_each} = ${marks} marks)</span></div>${
        sec.instructions ? `<p class="section-ins">${esc(sec.instructions)}</p>` : ""
      }${body}`;
    })
    .join("");

  const gi =
    !includeAnswers && p.blueprint.general_instructions.length
      ? `<b>General instructions</b><ol class="gi">${p.blueprint.general_instructions.map((l) => `<li>${esc(l)}</li>`).join("")}</ol>`
      : "";

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(p.title)}${includeAnswers ? " - Answer Key" : ""}</title>
<style>
@page { size: A4 portrait; margin: 18mm; }
* { box-sizing: border-box; }
body { font-family: Helvetica, Arial, sans-serif; font-size: 10.5pt; color: #111; line-height: 1.45; margin: 0; padding: 18mm; background: #fff; }
@media print { body { padding: 0; } }
h1 { font-size: 17pt; text-align: center; margin: 0 0 2pt; }
.sub { text-align: center; font-size: 10pt; color: #444; margin: 0 0 8pt; }
.meta { display: flex; justify-content: space-between; border-top: 1.5pt solid #111; border-bottom: 1.5pt solid #111; padding: 4pt 0; margin-bottom: 8pt; font-size: 10pt; }
.key-banner { background: #111; color: #fff; text-align: center; padding: 4pt; font-weight: bold; margin-bottom: 8pt; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.gi { margin: 0 0 10pt; padding-left: 16pt; font-size: 9.5pt; }
.section-title { font-size: 12pt; font-weight: bold; margin: 12pt 0 2pt; border-bottom: .75pt solid #999; padding-bottom: 2pt; break-after: avoid; }
.section-title span { font-weight: normal; }
.section-ins { font-style: italic; font-size: 9.5pt; color: #444; margin: 0 0 6pt; }
.q { display: flex; gap: 6pt; margin: 0 0 8pt; break-inside: avoid; }
.qn { width: 26pt; flex: none; font-weight: bold; }
.qb { flex: 1; }
.qm { width: 40pt; flex: none; text-align: right; font-weight: bold; }
.opts { display: grid; grid-template-columns: 1fr 1fr; gap: 2pt 12pt; margin-top: 3pt; }
.ans { margin-top: 4pt; padding: 4pt 6pt; background: #f1f4f9; border-left: 2pt solid #3b5bdb; font-size: 9.5pt; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.ms { margin-top: 2pt; font-size: 9pt; color: #333; }
.correct { font-weight: bold; text-decoration: underline; }
</style></head><body>
<h1>${esc(p.title)}</h1>
<p class="sub">${[p.subject, p.grade, p.board].filter(Boolean).map(esc).join(" · ")}</p>
<div class="meta"><span>Time allowed: <b>${p.duration_minutes} minutes</b></span><span>Maximum marks: <b>${p.total_marks}</b></span></div>
${includeAnswers ? '<div class="key-banner">ANSWER KEY &amp; MARKING SCHEME</div>' : ""}
${gi}${sections}
</body></html>`;
}

/** Flyer / worksheet / notes: plain text with "Heading:" lines -> a styled page. */
export function textDesignHtml(info: StructuredInfo, text: string): string {
  const titleText = (info.subject || "Untitled").replace(/\b\w/g, (c) => c.toUpperCase());
  const blocks = text
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean)
    .map((b) => {
      const [first, ...rest] = b.split("\n");
      if (first!.trim().endsWith(":"))
        return `<h2>${esc(first!.trim().slice(0, -1))}</h2>${rest.length ? `<p>${rest.map(esc).join("<br>")}</p>` : ""}`;
      return `<p>${b.split("\n").map(esc).join("<br>")}</p>`;
    })
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(titleText)}</title><style>
@page { size: ${pageSize(info.size, info.orientation)}; margin: 20mm; }
body { font-family: Georgia, 'Times New Roman', serif; color: #1a1a2e; line-height: 1.55; margin: 0; padding: 20mm; background: #fff; }
@media print { body { padding: 0; } }
h1 { font-family: Helvetica, Arial, sans-serif; font-size: 24pt; margin: 0 0 12pt; padding-bottom: 6pt; border-bottom: 3pt solid #3b5bdb; }
h2 { font-family: Helvetica, Arial, sans-serif; font-size: 14pt; color: #3b5bdb; margin: 14pt 0 4pt; break-after: avoid; }
p { margin: 0 0 8pt; font-size: 11.5pt; }
</style></head><body><h1>${esc(titleText)}</h1>${blocks}</body></html>`;
}

/** Image design fitted onto the chosen paper size, for printing. */
export function imagePrintHtml(info: StructuredInfo, imageSrc: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(info.subject || "Design")}</title><style>
@page { size: ${pageSize(info.size, info.orientation)}; margin: 8mm; }
html, body { margin: 0; height: 100%; background: #fff; }
.wrap { height: 100vh; display: flex; align-items: center; justify-content: center; }
img { max-width: 100%; max-height: 100%; object-fit: contain; }
</style></head><body><div class="wrap"><img src="${esc(imageSrc)}" alt=""></div></body></html>`;
}

/** Offline stand-in for an AI image: an SVG card with the topic and style. */
export function placeholderImage(info: StructuredInfo): string {
  const landscape = info.orientation === "landscape";
  const [w, h] = landscape ? [1587, 1123] : [1123, 1587];
  const titleText = (info.subject || "Untitled").replace(/\b\w/g, (c) => c.toUpperCase());
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<rect width="100%" height="100%" fill="#eef5ff"/>
<rect x="${w / 20}" y="${w / 20}" width="${w - w / 10}" height="${h - w / 10}" fill="none" stroke="#466ec8" stroke-width="6"/>
<text x="50%" y="42%" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="${w / 18}" font-weight="700" fill="#1e2850">${esc(titleText)}</text>
<text x="50%" y="56%" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="${w / 40}" fill="#5a6482">[offline placeholder — set GEMINI_API_KEY for AI images]</text>
<text x="50%" y="60%" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="${w / 40}" fill="#5a6482">style: ${esc(info.style)}</text>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
