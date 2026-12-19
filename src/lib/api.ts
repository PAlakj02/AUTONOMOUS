// The app's data layer. Everything runs in the browser and is saved in the
// browser (lib/store.ts); only AI work goes to the server function in
// lib/ai-server.ts, which runs on Vercel and holds the Gemini key. With no key
// set, every step falls back to an offline generator so the app still works.
import { runAi, type AiResponse, type AiTask, type InlineFile } from "@/lib/ai-server";
import {
  needsClarification,
  stubContent,
  stubParse,
  type StructuredInfo,
} from "@/lib/engine/design";
import { moderate } from "@/lib/engine/moderation";
import {
  halfMark,
  markOffline,
  normalizeBlueprint,
  stubBlueprint,
  stubQuestions,
  summarise,
  verify,
  type Blueprint,
  type MarkResult,
  type PaperSpec,
  type VerifyReport,
} from "@/lib/engine/paper";
import { imagePrintHtml, paperHtml, placeholderImage, textDesignHtml } from "@/lib/engine/render";
import {
  compressImage,
  docxText,
  fileKind,
  fileToInline,
  MAX_CHARS,
  MAX_UPLOAD_B64,
  pdfText,
} from "@/lib/files";
import { getOne, newId, readAll, remove, setOwner, upsert } from "@/lib/store";

export type { BlueprintSection, Question } from "./api-types";
import type { BlueprintSection, Question } from "./api-types";

/** Asset URLs are already absolute (data: / blob:), kept for older call sites. */
export function fileUrl(path: string | null | undefined): string | undefined {
  return path ?? undefined;
}

// ---------------------------------------------------------------------------
// Auth + AI calls
// ---------------------------------------------------------------------------

let tokenGetter: () => Promise<string | null> = async () => null;

export function setTokenGetter(fn: () => Promise<string | null>) {
  tokenGetter = fn;
}

/** Scopes saved data to the signed-in student. */
export function setStudent(uid: string | null) {
  setOwner(uid);
}

export class ApiError extends Error {}

/** Runs an AI task on the server. Returns null when no Gemini key is set. */
async function ai<T>(request: AiTask): Promise<T | null> {
  let res: AiResponse;
  try {
    res = await runAi({ data: { idToken: await tokenGetter(), request } });
  } catch (e) {
    throw new ApiError(`Couldn't reach the AI service: ${(e as Error).message}`);
  }
  if (res.ok) return JSON.parse(res.json) as T;
  if ("notConfigured" in res) return null;
  throw new ApiError(res.error);
}

let statusCache: { at: number; value: Promise<boolean> } | undefined;
function geminiConfigured(): Promise<boolean> {
  if (!statusCache || Date.now() - statusCache.at > 60_000) {
    statusCache = {
      at: Date.now(),
      value: ai<{ gemini_configured: boolean }>({ task: "status" })
        .then((r) => !!r?.gemini_configured)
        .catch(() => false),
    };
  }
  return statusCache.value;
}

// ---------------------------------------------------------------------------
// Printable pages: built on demand, served as blob: URLs (cached per version)
// ---------------------------------------------------------------------------

const blobUrls = new Map<string, string>();
function htmlUrl(key: string, build: () => string): string {
  let url = blobUrls.get(key);
  if (!url) {
    url = URL.createObjectURL(new Blob([build()], { type: "text/html" }));
    blobUrls.set(key, url);
  }
  return url;
}

const now = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type DesignStatus =
  | "pending_clarification"
  | "ready_to_generate"
  | "generating"
  | "preview_ready"
  | "rejected"
  | "confirmed"
  | "failed";

export interface DesignRequest {
  id: string;
  status: DesignStatus;
  raw_request: string;
  structured_info: (StructuredInfo & { _raw?: string }) | null;
  clarification_question: string | null;
  workflow_type: string | null;
  rejection_reason: string | null;
  output_type: "image" | "pdf" | null;
  preview_url: string | null;
  final_url: string | null;
  print_url: string | null;
  page_count: number | null;
  error_message: string | null;
  source?: "gemini" | "offline" | null;
  created_at: string;
}

interface StoredDesign extends DesignRequest {
  image?: string | null; // data: URL
  html?: string | null; // text designs
  updated_at: string;
}

export type MaterialKind = "worksheet" | "past_paper" | "notes";

export interface Material {
  id: string;
  filename: string;
  kind: MaterialKind;
  file_url: string;
  char_count: number;
  page_count: number | null;
  created_at: string;
  text?: string;
}

export type PaperStatus =
  | "queued"
  | "blueprinting"
  | "writing"
  | "verifying"
  | "rendering"
  | "ready"
  | "failed"
  | "confirmed";

export type Verification = VerifyReport;

export interface MockPaper {
  id: string;
  status: PaperStatus;
  title: string;
  subject: string;
  grade: string | null;
  board: string | null;
  total_marks: number;
  duration_minutes: number;
  difficulty: string;
  instructions: string | null;
  material_ids: string[];
  focus_topics: string[] | null;
  from_attempt_id: string | null;
  blueprint: {
    topics: string[];
    sections: BlueprintSection[];
    general_instructions?: string[];
  } | null;
  questions: Question[] | null;
  verification: Verification | null;
  source: "gemini" | "stub" | null;
  paper_url: string | null;
  answer_key_url: string | null;
  page_count: number | null;
  answer_key_page_count: number | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreatePaperInput {
  subject: string;
  title?: string;
  grade?: string;
  board?: string;
  total_marks: number;
  duration_minutes: number;
  difficulty: "easy" | "medium" | "hard" | "mixed";
  instructions?: string;
  material_ids: string[];
}

export type AttemptStatus = "marking" | "marked" | "failed";
export type AttemptResult = MarkResult;

export interface Attempt {
  id: string;
  paper_id: string;
  status: AttemptStatus;
  source: "gemini" | "offline" | null;
  file_urls: string[];
  results: AttemptResult[] | null;
  score: number | null;
  total_marks: number | null;
  topic_scores: Record<string, { scored: number; total: number }> | null;
  weak_topics: string[] | null;
  summary: string | null;
  error_message: string | null;
  created_at: string;
}

export type PrintSource = "design" | "paper" | "answer_key";

export interface PrintJob {
  id: string;
  source_type: PrintSource;
  source_id: string;
  title: string;
  created_at: string;
}

export interface Health {
  status: string;
  gemini_configured: boolean;
}

// Work started in this tab; anything else "in progress" was interrupted by a reload.
const running = new Set<string>();

// ---------------------------------------------------------------------------
// Design studio
// ---------------------------------------------------------------------------

function hydrateDesign(d: StoredDesign): DesignRequest {
  const { image, html, ...out } = d;
  const v = `${d.id}:${d.updated_at}`;
  let preview: string | null = null;
  if (d.output_type === "image" && image) preview = image;
  if (d.output_type === "pdf" && html) preview = htmlUrl(`${v}:doc`, () => html);
  const ready = d.status === "preview_ready" || d.status === "confirmed";
  out.preview_url = ready ? preview : null;
  out.final_url = d.status === "confirmed" ? preview : null;
  out.print_url =
    d.status === "confirmed" && preview
      ? d.output_type === "image"
        ? htmlUrl(`${v}:print`, () => imagePrintHtml(d.structured_info!, image!))
        : preview
      : null;
  out.page_count = d.status === "confirmed" ? 1 : null;
  return out;
}

async function parseRequest(raw: string, previous?: StructuredInfo & { _raw?: string }) {
  let info: StructuredInfo;
  try {
    info =
      (await ai<StructuredInfo>({ task: "parse", raw, previous: previous ?? null })) ??
      stubParse(raw, previous);
  } catch (e) {
    if (!moderate(raw).allowed) throw e;
    info = stubParse(raw, previous); // AI hiccup: the offline parser still understands most requests
  }
  return { ...info, _raw: previous?._raw ?? raw };
}

async function saveParsed(
  base: Partial<StoredDesign> & { id: string },
  info: StructuredInfo & { _raw?: string },
) {
  const clarify = needsClarification(info);
  return hydrateDesign(
    await upsert<StoredDesign>("designs", {
      ...base,
      structured_info: info,
      workflow_type: info.workflow_type,
      status: clarify ? "pending_clarification" : "ready_to_generate",
      clarification_question: clarify ? info.clarification_question : null,
      updated_at: now(),
    }),
  );
}

const designApi = {
  createDesign: async (raw_request: string): Promise<DesignRequest> => {
    const info = await parseRequest(raw_request);
    return saveParsed(
      {
        id: newId(),
        raw_request,
        rejection_reason: null,
        output_type: null,
        preview_url: null,
        final_url: null,
        print_url: null,
        page_count: null,
        error_message: null,
        created_at: now(),
      },
      info,
    );
  },

  clarifyDesign: async (id: string, answer: string): Promise<DesignRequest> => {
    const d = await getOne<StoredDesign>("designs", id);
    if (!d) throw new ApiError("Design not found");
    return saveParsed({ id }, await parseRequest(answer, d.structured_info ?? undefined));
  },

  generateDesign: async (id: string): Promise<DesignRequest> => {
    const d = await getOne<StoredDesign>("designs", id);
    if (!d?.structured_info) throw new ApiError("Design not found");
    const info = d.structured_info;
    const save = async (patch: Partial<StoredDesign>) =>
      hydrateDesign(await upsert<StoredDesign>("designs", { id, ...patch, updated_at: now() }));

    const check = moderate(`${d.raw_request}\n${info.subject} ${info.purpose} ${info.style}`);
    if (!check.allowed) return save({ status: "rejected", rejection_reason: check.reason });

    await save({ status: "generating", error_message: null, rejection_reason: null });
    try {
      if (info.workflow_type === "poster_artwork" || info.workflow_type === "logo_icon") {
        let image: string;
        let source: "gemini" | "offline" = "gemini";
        try {
          const out = await ai<{ dataUrl: string }>({ task: "design_image", info });
          image = out?.dataUrl ?? placeholderImage(info);
          if (!out) source = "offline";
        } catch (e) {
          if (/safety|disallowed|sign in/i.test((e as Error).message)) throw e;
          image = placeholderImage(info); // e.g. image model needs billing
          source = "offline";
        }
        return save({ status: "preview_ready", output_type: "image", image, html: null, source });
      }
      const text = (await ai<string>({ task: "design_text", info })) ?? stubContent(info);
      const out = moderate(text);
      if (!out.allowed)
        return save({
          status: "rejected",
          rejection_reason: "Generated design failed the safety check.",
        });
      return save({
        status: "preview_ready",
        output_type: "pdf",
        html: textDesignHtml(info, text),
        image: null,
        source: (await geminiConfigured()) ? "gemini" : "offline",
      });
    } catch (e) {
      return save({ status: "failed", error_message: (e as Error).message });
    }
  },

  confirmDesign: async (id: string): Promise<DesignRequest> => {
    const d = await getOne<StoredDesign>("designs", id);
    if (d?.status !== "preview_ready")
      throw new ApiError("Only a previewed design can be confirmed");
    return hydrateDesign(
      await upsert<StoredDesign>("designs", { id, status: "confirmed", updated_at: now() }),
    );
  },

  rejectDesign: async (id: string): Promise<DesignRequest> =>
    hydrateDesign(
      await upsert<StoredDesign>("designs", {
        id,
        status: "ready_to_generate",
        image: null,
        html: null,
        updated_at: now(),
      }),
    ),

  listDesigns: async (): Promise<DesignRequest[]> =>
    (await readAll<StoredDesign>("designs")).map(hydrateDesign),
};

// ---------------------------------------------------------------------------
// Mock papers
// ---------------------------------------------------------------------------

const IN_PROGRESS: PaperStatus[] = ["queued", "blueprinting", "writing", "verifying", "rendering"];

function hydratePaper(p: MockPaper): MockPaper {
  if (IN_PROGRESS.includes(p.status) && !running.has(p.id)) {
    p = {
      ...p,
      status: "failed",
      error_message:
        "Generation was interrupted (the page was closed or reloaded). Click Regenerate.",
    };
  }
  if (p.status !== "ready" || !p.blueprint || !p.questions) return p;
  const forRender = { ...p, blueprint: p.blueprint as Blueprint, questions: p.questions };
  const v = `${p.id}:${p.updated_at}`;
  return {
    ...p,
    paper_url: htmlUrl(`${v}:paper`, () => paperHtml(forRender, false)),
    answer_key_url: htmlUrl(`${v}:key`, () => paperHtml(forRender, true)),
  };
}

async function paperSpec(p: MockPaper): Promise<PaperSpec> {
  const materials = (await readAll<Material>("materials"))
    .filter((m) => p.material_ids.includes(m.id))
    .map((m) => ({ filename: m.filename, kind: m.kind, text: m.text ?? "" }));
  return {
    subject: p.subject,
    total_marks: p.total_marks,
    duration_minutes: p.duration_minutes,
    difficulty: p.difficulty,
    grade: p.grade,
    board: p.board,
    instructions: p.instructions,
    focus_topics: p.focus_topics ?? [],
    materials,
  };
}

async function runPaper(id: string) {
  running.add(id);
  const save = (patch: Partial<MockPaper>) =>
    upsert<MockPaper>("papers", { id, ...patch, updated_at: now() });
  try {
    const paper = (await getOne<MockPaper>("papers", id))!;
    const request = moderate(`${paper.subject}\n${paper.instructions ?? ""}`);
    if (!request.allowed) {
      await save({ status: "failed", error_message: request.reason });
      return;
    }
    const spec = await paperSpec(paper);

    await save({ status: "blueprinting" });
    const rawBp = await ai({ task: "blueprint", spec });
    const source = rawBp ? "gemini" : "stub";
    const [blueprint, bpFixes] = normalizeBlueprint(rawBp ?? stubBlueprint(spec), spec.total_marks);
    await save({ blueprint, source });

    await save({ status: "writing" });
    let raw: unknown[] =
      source === "gemini"
        ? ((await ai<unknown[]>({ task: "questions", spec, blueprint })) ?? [])
        : stubQuestions(spec, blueprint);

    await save({ status: "verifying" });
    let [questions, report] = verify(raw, blueprint, spec.total_marks);
    if (!report.passed && source === "gemini") {
      const first = report.issues;
      raw = (await ai<unknown[]>({ task: "repair", blueprint, questions, issues: first })) ?? raw;
      [questions, report] = verify(raw, blueprint, spec.total_marks);
      report.repaired = first;
    }
    report.auto_fixes = [...bpFixes, ...report.auto_fixes];
    report.answer_audit = [];
    if (report.passed && source === "gemini") {
      try {
        report.answer_audit = (await ai({ task: "audit", spec, questions })) ?? [];
      } catch {
        /* the audit is a bonus check; continue without it */
      }
    }
    const output = moderate(questions.map((q) => `${q.question} ${q.answer}`).join("\n"));
    report.moderation = { allowed: output.allowed, flagged_terms: output.flagged_terms };
    await save({ questions, verification: report });

    if (!report.passed) {
      await save({
        status: "failed",
        error_message: `Paper failed verification: ${report.issues.slice(0, 5).join("; ")}`,
      });
      return;
    }
    if (!output.allowed) {
      await save({
        status: "failed",
        error_message: output.reason ?? "Generated paper failed the safety check.",
      });
      return;
    }
    await save({ status: "rendering" });
    await save({ status: "ready" });
  } catch (e) {
    await save({ status: "failed", error_message: (e as Error).message });
  } finally {
    running.delete(id);
  }
}

function startPaper(p: MockPaper) {
  running.add(p.id);
  void runPaper(p.id);
}

const paperApi = {
  uploadMaterial: async (file: File, kind: MaterialKind): Promise<Material> => {
    const type = fileKind(file);
    if (!type) throw new ApiError("Upload a PDF, DOCX, TXT/MD, or a photo (PNG/JPG/WEBP).");
    if (file.size > 15 * 1024 * 1024) throw new ApiError("File is larger than 15 MB");
    if (!file.size) throw new ApiError("File is empty");

    let text = "";
    let pages: number | null = null;
    try {
      if (type === "pdf") {
        ({ text, pages } = await pdfText(file));
        if (!text.trim()) {
          // Scanned PDF: let Gemini read it, if small enough to send
          const inline = await fileToInline(file);
          if (inline.data.length <= MAX_UPLOAD_B64)
            text = (await ai<string>({ task: "ocr", file: inline })) ?? "";
        }
      } else if (type === "docx") {
        text = await docxText(file);
      } else if (type === "text") {
        text = (await file.text()).slice(0, MAX_CHARS);
      } else {
        text =
          (await ai<string>({ task: "ocr", file: await compressImage(file, 2000, 0.85) })) ?? "";
        pages = 1;
      }
    } catch (e) {
      throw new ApiError(`Could not read this file: ${(e as Error).message}`);
    }
    text = text.slice(0, MAX_CHARS);
    return upsert<Material>("materials", {
      id: newId(),
      filename: file.name.slice(0, 200),
      kind,
      file_url: "",
      text,
      char_count: text.length,
      page_count: pages,
      created_at: now(),
    });
  },

  listMaterials: async (): Promise<Material[]> => readAll<Material>("materials"),
  deleteMaterial: (id: string) => remove("materials", id),

  createPaper: async (input: CreatePaperInput): Promise<MockPaper> => {
    const paper = await upsert<MockPaper>("papers", {
      id: newId(),
      status: "queued",
      title:
        input.title ||
        `${input.subject.trim().replace(/\b\w/g, (c) => c.toUpperCase())} Mock Paper`,
      subject: input.subject.trim(),
      grade: input.grade || null,
      board: input.board || null,
      total_marks: Math.min(200, Math.max(10, Math.round(input.total_marks))),
      duration_minutes: Math.min(240, Math.max(15, Math.round(input.duration_minutes))),
      difficulty: input.difficulty,
      instructions: input.instructions || null,
      material_ids: input.material_ids,
      focus_topics: null,
      from_attempt_id: null,
      blueprint: null,
      questions: null,
      verification: null,
      source: null,
      paper_url: null,
      answer_key_url: null,
      page_count: null,
      answer_key_page_count: null,
      error_message: null,
      created_at: now(),
      updated_at: now(),
    });
    startPaper(paper);
    return paper;
  },

  getPaper: async (id: string): Promise<MockPaper> => {
    const p = await getOne<MockPaper>("papers", id);
    if (!p) throw new ApiError("Paper not found");
    return hydratePaper(p);
  },

  listPapers: async (): Promise<MockPaper[]> =>
    (await readAll<MockPaper>("papers")).map(hydratePaper),

  regeneratePaper: async (id: string): Promise<MockPaper> => {
    const p = await getOne<MockPaper>("papers", id);
    if (!p) throw new ApiError("Paper not found");
    if (running.has(id)) throw new ApiError("Paper is still being generated");
    const reset = await upsert<MockPaper>("papers", {
      id,
      status: "queued",
      blueprint: null,
      questions: null,
      verification: null,
      paper_url: null,
      answer_key_url: null,
      error_message: null,
      updated_at: now(),
    });
    startPaper(reset);
    return reset;
  },
};

// ---------------------------------------------------------------------------
// Answer marking
// ---------------------------------------------------------------------------

async function runMarking(attemptId: string, files: InlineFile[], typed: Record<string, string>) {
  running.add(attemptId);
  const save = (patch: Partial<Attempt>) =>
    upsert<Attempt>("attempts", { id: attemptId, ...patch });
  try {
    const attempt = (await getOne<Attempt>("attempts", attemptId))!;
    const paper = (await getOne<MockPaper>("papers", attempt.paper_id))!;
    const questions = paper.questions ?? [];
    let results: MarkResult[] = [];
    let summary = "";
    let source: "gemini" | "offline" = "offline";

    try {
      const raw = await ai<{ results?: Record<string, unknown>[]; summary?: string }>({
        task: "mark",
        questions,
        typed,
        files,
      });
      if (raw) {
        const got = new Map<number, Record<string, unknown>>();
        for (const r of raw.results ?? []) {
          const n = Number(r["number"]);
          if (Number.isFinite(n)) got.set(n, r);
        }
        results = questions.map((q) => {
          const r = got.get(q.number) ?? {};
          return {
            number: q.number,
            topic: q.topic || "General",
            max_marks: q.marks,
            marks_awarded: halfMark(r["marks_awarded"], q.marks),
            student_answer: String(r["student_answer"] ?? "").slice(0, 1000),
            feedback: String(r["feedback"] || "No answer found for this question."),
          };
        });
        summary = String(raw.summary ?? "");
        source = "gemini";
      } else if (files.length) {
        throw new ApiError(
          "Reading handwritten answers needs GEMINI_API_KEY. Type your answers instead.",
        );
      }
    } catch (e) {
      if (files.length) throw e;
      results = []; // typed answers: fall back to offline marking
    }

    if (!results.length) {
      results = questions.map((q) => {
        const ans = typed[String(q.number)] ?? "";
        const [marks, feedback] = markOffline(q, ans);
        return {
          number: q.number,
          topic: q.topic || "General",
          max_marks: q.marks,
          marks_awarded: marks,
          student_answer: ans.slice(0, 1000),
          feedback,
        };
      });
    }

    const s = summarise(results, questions);
    if (!summary) {
      const pct = s.total_marks ? Math.round((s.score / s.total_marks) * 100) : 0;
      summary = `You scored ${s.score}/${s.total_marks} (${pct}%).`;
      summary += s.weak_topics.length
        ? ` Spend more time on: ${s.weak_topics.slice(0, 4).join(", ")}.`
        : " No weak topics this time — well done!";
    }
    await save({ ...s, results, summary, source, status: "marked" });
  } catch (e) {
    await save({ status: "failed", error_message: (e as Error).message });
  } finally {
    running.delete(attemptId);
  }
}

function hydrateAttempt(a: Attempt): Attempt {
  if (a.status === "marking" && !running.has(a.id))
    return {
      ...a,
      status: "failed",
      error_message: "Marking was interrupted — please submit again.",
    };
  return a;
}

const markingApi = {
  submitAttempt: async (
    paperId: string,
    files: File[],
    typed: Record<string, string>,
  ): Promise<Attempt> => {
    const paper = await getOne<MockPaper>("papers", paperId);
    if (paper?.status !== "ready" || !paper.questions)
      throw new ApiError("This paper isn't ready yet");
    const answers = Object.fromEntries(
      Object.entries(typed)
        .filter(([, v]) => v.trim())
        .map(([k, v]) => [k, v.slice(0, 5000)]),
    );
    if (!files.length && !Object.keys(answers).length)
      throw new ApiError("Upload photos of your answers or type at least one answer");
    if (files.length > 10) throw new ApiError("Upload at most 10 pages");
    if (files.length && !(await geminiConfigured()))
      throw new ApiError(
        "Reading handwritten answers needs GEMINI_API_KEY. Type your answers instead.",
      );

    const inline: InlineFile[] = [];
    for (const f of files) {
      if (!["image", "pdf"].includes(fileKind(f) ?? ""))
        throw new ApiError(`${f.name}: upload photos or a PDF`);
      inline.push(await fileToInline(f));
    }
    if (inline.reduce((a, f) => a + f.data.length, 0) > MAX_UPLOAD_B64)
      throw new ApiError("Those pages are too large together — upload fewer pages at a time.");

    const attempt = await upsert<Attempt>("attempts", {
      id: newId(),
      paper_id: paperId,
      status: "marking",
      source: null,
      file_urls: [],
      results: null,
      score: null,
      total_marks: null,
      topic_scores: null,
      weak_topics: null,
      summary: null,
      error_message: null,
      created_at: now(),
    });
    running.add(attempt.id);
    void runMarking(attempt.id, inline, answers);
    return attempt;
  },

  listAttempts: async (paperId: string): Promise<Attempt[]> =>
    (await readAll<Attempt>("attempts")).filter((a) => a.paper_id === paperId).map(hydrateAttempt),

  getAttempt: async (id: string): Promise<Attempt> => {
    const a = await getOne<Attempt>("attempts", id);
    if (!a) throw new ApiError("Attempt not found");
    return hydrateAttempt(a);
  },

  practiceWeakTopics: async (attemptId: string): Promise<MockPaper> => {
    const a = await getOne<Attempt>("attempts", attemptId);
    if (a?.status !== "marked") throw new ApiError("This attempt hasn't been marked yet");
    if (!a.weak_topics?.length)
      throw new ApiError("No weak topics in this attempt — nothing to practise!");
    const p = await getOne<MockPaper>("papers", a.paper_id);
    if (!p) throw new ApiError("Paper not found");
    const paper = await upsert<MockPaper>("papers", {
      ...p,
      id: newId(),
      status: "queued",
      title: `${p.subject.replace(/\b\w/g, (c) => c.toUpperCase())} — Weak Topics Practice`,
      focus_topics: a.weak_topics.slice(0, 6),
      from_attempt_id: a.id,
      blueprint: null,
      questions: null,
      verification: null,
      source: null,
      paper_url: null,
      answer_key_url: null,
      error_message: null,
      created_at: now(),
      updated_at: now(),
    });
    startPaper(paper);
    return paper;
  },
};

// ---------------------------------------------------------------------------
// Printing (history only: printing itself goes through the device's dialog)
// ---------------------------------------------------------------------------

const printApi = {
  /** Resolves what to print and records it in the print history. */
  preparePrint: async (
    source_type: PrintSource,
    source_id: string,
  ): Promise<{ url: string; title: string }> => {
    let url: string | null = null;
    let title = "Document";
    if (source_type === "design") {
      const d = await designApi.listDesigns().then((ds) => ds.find((x) => x.id === source_id));
      url = d?.print_url ?? null;
      const i = d?.structured_info;
      title =
        `${(i?.subject ?? "Design").replace(/\b\w/g, (c) => c.toUpperCase())} ${i?.purpose ?? ""}`.trim();
    } else {
      const p = await paperApi.getPaper(source_id);
      url = source_type === "answer_key" ? p.answer_key_url : p.paper_url;
      title = source_type === "answer_key" ? `${p.title} — Answer Key` : p.title;
    }
    if (!url) throw new ApiError("This document isn't ready to print yet");
    await upsert<PrintJob>("prints", {
      id: newId(),
      source_type,
      source_id,
      title,
      created_at: now(),
    });
    return { url, title };
  },
  listPrintJobs: () => readAll<PrintJob>("prints"),
};

export const api = {
  health: async (): Promise<Health> => ({
    status: "ok",
    gemini_configured: await geminiConfigured(),
  }),
  ...designApi,
  ...paperApi,
  ...markingApi,
  ...printApi,
};
