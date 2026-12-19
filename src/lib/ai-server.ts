// The only server code in the app: one TanStack Start server function that runs
// as a Vercel function. It keeps GEMINI_API_KEY secret, checks the student is
// signed in (Firebase ID token), re-runs the safety check, builds every prompt
// here on the server and calls Gemini. Everything else runs in the browser.
//
// Vercel environment variables:
//   GEMINI_API_KEY      required for real AI (without it the app uses its offline generators)
//   GEMINI_TEXT_MODEL   optional, default gemini-2.5-flash
//   GEMINI_IMAGE_MODEL  optional, default gemini-2.5-flash-image
//   FIREBASE_PROJECT_ID optional, defaults to the project in lib/auth.tsx
import { createServerFn } from "@tanstack/react-start";

import { cleanParse, imagePrompt, type StructuredInfo } from "@/lib/engine/design";
import { moderate } from "@/lib/engine/moderation";
import type { Blueprint, PaperSpec, Question } from "@/lib/engine/paper";

export interface InlineFile {
  data: string; // base64, no data: prefix
  mime: string;
}

export type AiTask =
  | { task: "status" }
  | { task: "parse"; raw: string; previous?: Partial<StructuredInfo> | null }
  | { task: "design_text"; info: StructuredInfo }
  | { task: "design_image"; info: StructuredInfo }
  | { task: "ocr"; file: InlineFile }
  | { task: "blueprint"; spec: PaperSpec }
  | { task: "questions"; spec: PaperSpec; blueprint: Blueprint }
  | { task: "repair"; blueprint: Blueprint; questions: Question[]; issues: string[] }
  | { task: "audit"; spec: PaperSpec; questions: Question[] }
  | { task: "mark"; questions: Question[]; typed: Record<string, string>; files: InlineFile[] };

export type AiResponse =
  | { ok: true; json: string } // JSON-encoded result
  | { ok: false; notConfigured: true }
  | { ok: false; error: string };

const QUESTION_TYPES = ["mcq", "very_short", "short", "long", "case_study"];
const MAX_MATERIAL_CHARS = 200_000;
const DEFAULT_FIREBASE_PROJECT = "autonomusagent-5bfc6";

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

const PARSE_SYSTEM = `You are the request-understanding stage of a student design tool.
Convert the student's natural-language request into strict JSON with these keys:
- subject (string): what the design is about
- purpose (string): e.g. poster, flyer, worksheet, logo, icon, notes, essay
- size (string): paper size, default "A4" if not specified
- orientation (string): "portrait" or "landscape", default "portrait"
- style (string): visual style, default "clean and colorful"
- workflow_type (string): one of ["poster_artwork", "flyer_worksheet", "logo_icon", "notes_essay"]
- missing_fields (array of strings): subset of ["subject", "purpose", "size", "orientation", "style"]
  that the student did not specify and were only filled in with defaults you guessed
- clarification_question (string or null): ONE short question to ask the student
  if a critical field (subject or purpose) is missing/ambiguous, else null
Respond with ONLY the JSON object.`;

const CONTENT_SYSTEM = `You are a content writer for a student design tool.
Write clear, age-appropriate educational content for the requested subject and
purpose. Return plain text organized into short sections with headings on
their own line followed by a colon, no markdown symbols.`;

const BLUEPRINT_SYSTEM = `You are an experienced school examiner designing the blueprint
for a mock exam paper. Base topic coverage on the provided study material and the
style of any past papers. Return ONLY JSON of this shape:
{
  "topics": [string, ...],
  "sections": [
    {
      "id": "A",
      "title": string,
      "question_type": one of ${JSON.stringify(QUESTION_TYPES)},
      "num_questions": integer >= 1,
      "marks_each": integer >= 1,
      "instructions": string
    }
  ],
  "general_instructions": [string, ...]
}
The sum of num_questions * marks_each over all sections MUST equal the requested
total marks exactly. Match the difficulty requested. Do not write questions yet.`;

const QUESTIONS_SYSTEM = `You are an experienced school examiner writing a mock exam paper
from an agreed blueprint. Use ONLY facts supported by the study material (or standard
curriculum knowledge for the subject and grade when material is thin). Mirror the
style of any past papers provided but never copy a question verbatim.

Return ONLY JSON: {"questions": [ ... ]} where each question is:
{
  "number": integer,                 // 1..N, continuous across sections
  "section": "A",                    // blueprint section id
  "type": question_type of the section,
  "marks": integer,                  // = marks_each of the section
  "topic": string,                   // use the blueprint's topic names
  "difficulty": "easy" | "medium" | "hard",
  "question": string,
  "options": [4 strings] only for mcq, else omit,
  "answer": string,                  // for mcq: the letter A-D; else a model answer
  "marking_scheme": string           // how marks are awarded, point by point
}
Write exactly the number of questions each section asks for, in section order.`;

const REPAIR_SYSTEM = `You fix a mock exam paper so it passes verification. You get the
blueprint, the current questions, and a list of problems. Return ONLY JSON
{"questions": [...]} with the full corrected list, same format as before, fixing every
problem. Keep good questions unchanged.`;

const AUDIT_SYSTEM = `You are a second examiner checking an answer key. For each question,
solve it independently and compare with the given answer. Return ONLY JSON:
{"findings": [{"number": int, "ok": bool, "issue": string}]}
Only include questions where ok is false (wrong answer, ambiguous question, more than
one correct option, or answer not supported by the material). Empty list if all good.`;

const MARKING_SYSTEM = `You are a fair, encouraging school examiner marking a student's mock
exam. You get the questions with the official answer and marking scheme, and the
student's answers: photos of handwritten work and/or typed answers.

For every question:
- Find the student's answer (match by question number; handwriting may be messy).
- Transcribe it briefly into "student_answer" ("" if not attempted).
- Award marks strictly by the marking scheme. Half marks (0.5 steps) are allowed.
  Give credit for correct ideas expressed in different words.
- For MCQs, full marks only if the chosen option is the correct one.
- "feedback": one or two short sentences to the student — what was right, what was
  missing, and the key fact to remember. Be specific and kind.

Return ONLY JSON:
{"results": [{"number": int, "student_answer": string, "marks_awarded": number,
              "feedback": string}],
 "summary": string   // 2-3 sentences of overall advice to the student
}
Include every question number exactly once.`;

function specBlock(spec: PaperSpec): string {
  let s =
    `Subject: ${spec.subject}\n` +
    `Grade/Class: ${spec.grade || "not specified"}\n` +
    `Board/Curriculum: ${spec.board || "not specified"}\n` +
    `Total marks: ${spec.total_marks}\n` +
    `Duration: ${spec.duration_minutes} minutes\n` +
    `Difficulty: ${spec.difficulty}\n` +
    `Extra instructions from the student: ${spec.instructions || "none"}`;
  if (spec.focus_topics?.length) {
    s +=
      "\nFOCUS TOPICS (the student was weak in these on their last attempt — make at least 70% " +
      `of the marks test these topics, from easier to harder): ${spec.focus_topics.join(", ")}`;
  }
  return s;
}

function materialsBlock(spec: PaperSpec): string {
  if (!spec.materials?.length)
    return "(No material uploaded — use standard curriculum content for this subject and grade.)";
  const parts: string[] = [];
  let used = 0;
  for (const m of spec.materials) {
    const text = (m.text || "").trim();
    if (!text) continue;
    const room = MAX_MATERIAL_CHARS - used;
    if (room <= 0) break;
    const chunk = text.slice(0, room);
    used += chunk.length;
    parts.push(`--- ${(m.kind || "material").toUpperCase()}: ${m.filename} ---\n${chunk}`);
  }
  return parts.join("\n\n") || "(Uploaded material had no readable text.)";
}

const slimQuestions = (qs: Question[]) =>
  JSON.stringify(
    qs.map(({ number, type, marks, question, options, answer, marking_scheme }) => ({
      number,
      type,
      marks,
      question,
      options,
      answer,
      marking_scheme,
    })),
  );

// ---------------------------------------------------------------------------
// Gemini REST calls
// ---------------------------------------------------------------------------

class NotConfigured extends Error {}

function apiKey(): string {
  const key = process.env["GEMINI_API_KEY"] ?? "";
  if (!key || key.startsWith("REPLACE_WITH_")) throw new NotConfigured();
  return key;
}

type Part = { text: string } | { inlineData: { mimeType: string; data: string } };

async function gemini(
  model: string,
  body: Record<string, unknown>,
): Promise<{
  parts: { text?: string; inlineData?: { mimeType: string; data: string } }[];
  finish: string | undefined;
}> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": apiKey() },
      body: JSON.stringify(body),
    },
  );
  const data = (await res.json().catch(() => ({}))) as {
    error?: { message?: string };
    candidates?: { content?: { parts?: [] }; finishReason?: string }[];
  };
  if (!res.ok)
    throw new Error(`Gemini error (${res.status}): ${data.error?.message ?? res.statusText}`);
  const c = data.candidates?.[0];
  return { parts: c?.content?.parts ?? [], finish: c?.finishReason };
}

const textModel = () => process.env["GEMINI_TEXT_MODEL"] || "gemini-2.5-flash";
const imageModel = () => process.env["GEMINI_IMAGE_MODEL"] || "gemini-2.5-flash-image";

async function geminiText(system: string, parts: Part[], json: boolean, temperature = 0.4) {
  const out = await gemini(textModel(), {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts }],
    generationConfig: { temperature, ...(json ? { responseMimeType: "application/json" } : {}) },
  });
  const text = out.parts.map((p) => p.text ?? "").join("");
  if (!text) throw new Error(`Gemini returned an empty answer (${out.finish ?? "no reason"})`);
  return text;
}

async function geminiJson<T = Record<string, unknown>>(
  system: string,
  prompt: string,
  temperature = 0.4,
  files: InlineFile[] = [],
): Promise<T> {
  const parts: Part[] = [
    ...files.map((f) => ({ inlineData: { mimeType: f.mime, data: f.data } })),
    { text: prompt },
  ];
  const text = await geminiText(system, parts, true, temperature);
  try {
    return JSON.parse(text) as T;
  } catch {
    // Occasionally wrapped in ```json fences
    return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, "")) as T;
  }
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

let jwks: ReturnType<typeof import("jose").createRemoteJWKSet> | undefined;

async function requireStudent(idToken: string | null | undefined): Promise<void> {
  if (process.env["VITE_DEMO_MODE"] === "true") return;
  if (!idToken) throw new Error("Please sign in");
  const { createRemoteJWKSet, jwtVerify } = await import("jose");
  jwks ??= createRemoteJWKSet(
    new URL(
      "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
    ),
  );
  const project =
    process.env["FIREBASE_PROJECT_ID"] ||
    process.env["VITE_FIREBASE_PROJECT_ID"] ||
    DEFAULT_FIREBASE_PROJECT;
  try {
    await jwtVerify(idToken, jwks, {
      issuer: `https://securetoken.google.com/${project}`,
      audience: project,
    });
  } catch {
    throw new Error("Your session has expired — please sign in again.");
  }
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

const MAX_FILE_B64 = 4_000_000; // Vercel request bodies are capped at 4.5 MB

function checkFiles(files: InlineFile[]) {
  const size = files.reduce((a, f) => a + f.data.length, 0);
  if (size > MAX_FILE_B64)
    throw new Error("Those files are too large — use fewer or smaller photos.");
  for (const f of files)
    if (!/^(image\/(png|jpeg|webp|heic)|application\/pdf)$/.test(f.mime))
      throw new Error("Only photos (JPG/PNG/WEBP) and PDFs can be read.");
}

function blockUnsafe(text: string) {
  const m = moderate(text);
  if (!m.allowed) throw new Error(m.reason ?? "This request failed the safety check.");
}

async function run(t: AiTask): Promise<unknown> {
  switch (t.task) {
    case "status":
      return {
        gemini_configured: (() => {
          try {
            apiKey();
            return true;
          } catch {
            return false;
          }
        })(),
      };

    case "parse": {
      blockUnsafe(t.raw);
      const prompt = t.previous
        ? `Original request: ${(t.previous as { _raw?: string })._raw ?? ""}\nStudent's clarification answer: ${t.raw}\nPreviously known fields: ${JSON.stringify(t.previous)}`
        : t.raw;
      return cleanParse(await geminiJson(PARSE_SYSTEM, prompt, 0.2));
    }

    case "design_text": {
      blockUnsafe(`${t.info.subject} ${t.info.purpose} ${t.info.style}`);
      const prompt = `Subject: ${t.info.subject}\nPurpose: ${t.info.purpose}\nWorkflow: ${t.info.workflow_type}\nStyle: ${t.info.style}`;
      return await geminiText(CONTENT_SYSTEM, [{ text: prompt }], false, 0.7);
    }

    case "design_image": {
      const prompt = imagePrompt(t.info);
      blockUnsafe(prompt);
      const out = await gemini(imageModel(), {
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          responseModalities: ["TEXT", "IMAGE"],
          imageConfig: { aspectRatio: t.info.orientation === "landscape" ? "4:3" : "3:4" },
        },
      });
      const img = out.parts.find((p) => p.inlineData?.data)?.inlineData;
      if (!img) throw new Error(`Gemini returned no image (${out.finish ?? "no reason"})`);
      return { dataUrl: `data:${img.mimeType};base64,${img.data}`, prompt };
    }

    case "ocr": {
      checkFiles([t.file]);
      return await geminiText(
        "You transcribe study material for a mock exam generator.",
        [
          { inlineData: { mimeType: t.file.mime, data: t.file.data } },
          {
            text: "Transcribe all text in this worksheet or exam paper exactly, keeping question numbering and marks. Plain text only.",
          },
        ],
        false,
        0,
      );
    }

    case "blueprint":
      blockUnsafe(`${t.spec.subject}\n${t.spec.instructions ?? ""}`);
      return await geminiJson(
        BLUEPRINT_SYSTEM,
        `${specBlock(t.spec)}\n\nSTUDY MATERIAL AND PAST PAPERS:\n${materialsBlock(t.spec)}`,
      );

    case "questions": {
      const raw = await geminiJson<{ questions?: unknown[] }>(
        QUESTIONS_SYSTEM,
        `${specBlock(t.spec)}\n\nBLUEPRINT:\n${JSON.stringify(t.blueprint, null, 1)}\n\nSTUDY MATERIAL AND PAST PAPERS:\n${materialsBlock(t.spec)}`,
        0.7,
      );
      return raw.questions ?? [];
    }

    case "repair": {
      const raw = await geminiJson<{ questions?: unknown[] }>(
        REPAIR_SYSTEM,
        `BLUEPRINT:\n${JSON.stringify(t.blueprint, null, 1)}\n\nQUESTIONS:\n${JSON.stringify(t.questions, null, 1)}\n\nPROBLEMS:\n${t.issues.map((i) => `- ${i}`).join("\n")}`,
      );
      return raw.questions ?? [];
    }

    case "audit": {
      const raw = await geminiJson<{
        findings?: { number: number; ok?: boolean; issue: string }[];
      }>(
        AUDIT_SYSTEM,
        `${specBlock(t.spec)}\n\nQUESTIONS WITH ANSWERS:\n${JSON.stringify(t.questions, null, 1)}`,
        0,
      );
      return (raw.findings ?? []).filter((f) => !f.ok);
    }

    case "mark": {
      checkFiles(t.files);
      let prompt = `QUESTIONS, OFFICIAL ANSWERS AND MARKING SCHEME:\n${slimQuestions(t.questions)}\n\n`;
      if (Object.keys(t.typed).length)
        prompt += `TYPED ANSWERS (by question number):\n${JSON.stringify(t.typed)}\n\n`;
      if (t.files.length)
        prompt += `The ${t.files.length} attached image(s)/PDF(s) are the student's handwritten answers.\n`;
      return await geminiJson(MARKING_SYSTEM, prompt, 0.2, t.files);
    }
  }
}

export const runAi = createServerFn({ method: "POST" })
  .validator((d: { idToken: string | null; request: AiTask }) => d)
  .handler(async ({ data }): Promise<AiResponse> => {
    try {
      if (data.request.task !== "status") await requireStudent(data.idToken);
      return { ok: true, json: JSON.stringify((await run(data.request)) ?? null) };
    } catch (e) {
      if (e instanceof NotConfigured) return { ok: false, notConfigured: true };
      console.error("[ai]", data.request.task, e);
      return { ok: false, error: (e as Error).message || "AI request failed" };
    }
  });
