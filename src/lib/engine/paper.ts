// Mock paper engine (runs in the browser): blueprint normalisation, the
// verification "marks check", the offline question writer used when no Gemini
// key is set, and answer marking helpers. Gemini itself is only called from
// the server function in src/server/ai.ts.

export const QUESTION_TYPES = ["mcq", "very_short", "short", "long", "case_study"] as const;

export interface PaperSpec {
  subject: string;
  total_marks: number;
  duration_minutes: number;
  difficulty: string;
  grade?: string | null;
  board?: string | null;
  instructions?: string | null;
  focus_topics?: string[];
  materials: { filename: string; kind: string; text: string }[];
}

export interface Section {
  id: string;
  title: string;
  question_type: string;
  num_questions: number;
  marks_each: number;
  instructions: string;
}

export interface Blueprint {
  topics: string[];
  sections: Section[];
  general_instructions: string[];
  total_marks?: number;
}

export interface Question {
  number: number;
  section: string;
  type: string;
  marks: number;
  topic?: string;
  difficulty?: string;
  question: string;
  options?: string[];
  answer: string;
  marking_scheme?: string;
}

export interface VerifyReport {
  passed: boolean;
  total_marks_expected: number;
  total_marks_actual: number;
  question_count: number;
  section_totals: Record<string, number>;
  auto_fixes: string[];
  issues: string[];
  repaired?: string[];
  answer_audit?: { number: number; issue: string }[];
  moderation?: { allowed: boolean; flagged_terms: string[] };
}

const letter = (i: number) => String.fromCharCode(65 + i);
const total = (secs: Section[]) => secs.reduce((a, s) => a + s.num_questions * s.marks_each, 0);
const int = (v: unknown, d: number) => {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? n : d;
};

/** Cleans section fields and rebalances question counts so the blueprint
 * totals exactly `totalMarks`. Returns the blueprint and the fixes applied. */
export function normalizeBlueprint(raw: unknown, totalMarks: number): [Blueprint, string[]] {
  const bp = (raw ?? {}) as Partial<Blueprint> & { sections?: Partial<Section>[] };
  const fixes: string[] = [];
  const sections: Section[] = (bp.sections ?? []).map((s, i) => ({
    id: letter(i),
    title: String(s.title || `Section ${letter(i)}`),
    question_type: (QUESTION_TYPES as readonly string[]).includes(String(s.question_type))
      ? String(s.question_type)
      : "short",
    num_questions: Math.max(1, int(s.num_questions, 1)),
    marks_each: Math.max(1, int(s.marks_each, 1)),
    instructions: String(s.instructions || ""),
  }));
  if (!sections.length) throw new Error("Blueprint has no sections");

  let diff = totalMarks - total(sections);
  if (diff)
    fixes.push(`Blueprint totalled ${totalMarks - diff} marks; rebalanced to ${totalMarks}.`);
  let guard = 0;
  while (diff && guard++ < 50) {
    // 1) a section whose marks_each divides the gap exactly
    const exact = [...sections]
      .sort((a, b) => a.marks_each - b.marks_each)
      .find((s) => diff % s.marks_each === 0 && s.num_questions + diff / s.marks_each >= 1);
    if (exact) {
      exact.num_questions += diff / exact.marks_each;
      diff = 0;
    } else if (diff > 0) {
      // 2) add 1-mark very short answers to cover the remainder
      let vs = sections.find((s) => s.marks_each === 1);
      if (!vs) {
        vs = {
          id: letter(sections.length),
          title: "Very Short Answer",
          question_type: "very_short",
          num_questions: 0,
          marks_each: 1,
          instructions: "Answer in one word or one sentence.",
        };
        sections.push(vs);
      }
      vs.num_questions += diff;
      diff = 0;
    } else {
      // 3) too many marks: drop a question from the biggest section that can spare one
      const spare = sections.filter((s) => s.num_questions > 1);
      if (!spare.length) throw new Error("Cannot rebalance blueprint to requested total");
      const s = spare.reduce((a, b) => (b.marks_each > a.marks_each ? b : a));
      s.num_questions -= 1;
      diff += s.marks_each;
    }
  }
  const out: Blueprint = {
    topics: (bp.topics ?? []).map(String),
    sections,
    general_instructions: (bp.general_instructions ?? []).map(String),
  };
  out.total_marks = total(sections);
  return [out, fixes];
}

// ---------------------------------------------------------------------------
// Offline generator (no Gemini key): builds questions from the uploaded text
// ---------------------------------------------------------------------------

const STOP = new Set(
  (
    "the a an and or of to in on for with is are was were be been by as at from that this " +
    "these those it its into which who whom what when where why how not can will would should " +
    "may might also than then there their they them he she his her you your we our"
  ).split(" "),
);

export function sentences(spec: PaperSpec): string[] {
  const text = spec.materials
    .map((m) => m.text || "")
    .join(" ")
    .replace(/\s+/g, " ");
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 40 && s.length <= 260 && s.split(" ").length >= 7);
}

function keywords(sentence: string): string[] {
  return (sentence.match(/[A-Za-z][A-Za-z-]{4,}/g) ?? []).filter((w) => !STOP.has(w.toLowerCase()));
}

const title = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();

export function topicsFrom(sents: string[], subject: string): string[] {
  const counts = new Map<string, number>();
  for (const s of sents)
    for (const w of keywords(s))
      counts.set(w.toLowerCase(), (counts.get(w.toLowerCase()) ?? 0) + 1);
  const top = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([w]) => title(w));
  return top.length ? top : [title(subject)];
}

export function stubBlueprint(spec: PaperSpec): Blueprint {
  let topics = topicsFrom(sentences(spec), spec.subject);
  const focus = spec.focus_topics ?? [];
  if (focus.length) topics = [...focus, ...topics.filter((t) => !focus.includes(t))];
  const t = spec.total_marks;
  let nMcq = Math.round(t * 0.2);
  const nLong = Math.max(1, Math.round((t * 0.4) / 5));
  const rest = t - nMcq - 5 * nLong;
  const nShort = Math.floor(rest / 2);
  nMcq += rest % 2;
  const sections = [
    {
      title: "Section A - Multiple Choice",
      question_type: "mcq",
      num_questions: nMcq,
      marks_each: 1,
      instructions: "Choose the correct option.",
    },
    {
      title: "Section B - Short Answer",
      question_type: "short",
      num_questions: nShort,
      marks_each: 2,
      instructions: "Answer in 2-3 sentences.",
    },
    {
      title: "Section C - Long Answer",
      question_type: "long",
      num_questions: nLong,
      marks_each: 5,
      instructions: "Answer in detail with examples.",
    },
  ].filter((s) => s.num_questions > 0) as Section[];
  return {
    topics,
    sections,
    general_instructions: [
      "All questions are compulsory.",
      "Marks for each question are shown in brackets.",
      "Write neatly and show working where required.",
    ],
  };
}

/** Small seeded RNG so the offline generator is repeatable. */
function rng(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

function shuffle<T>(arr: T[], rand: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function stubQuestions(spec: PaperSpec, bp: Blueprint): Question[] {
  const focus = spec.focus_topics ?? [];
  const rand = rng(`${spec.subject}-${spec.total_marks}-${focus.join("|")}`);
  let sents = shuffle(sentences(spec), rand);
  if (focus.length) {
    const f = focus.map((t) => t.toLowerCase());
    sents = [
      ...sents.filter((s) => f.some((x) => s.toLowerCase().includes(x))),
      ...sents.filter((s) => !f.some((x) => s.toLowerCase().includes(x))),
    ];
  }
  const vocab = [...new Set(sents.flatMap(keywords))].sort();
  const topics = bp.topics.length ? bp.topics : [title(spec.subject)];
  const questions: Question[] = [];
  let number = 1;
  let idx = 0;

  for (const sec of bp.sections) {
    for (let k = 0; k < sec.num_questions; k++) {
      const sent = sents[idx++];
      // Label by the topic the sentence mentions so marking gives meaningful weak topics.
      const topic =
        topics.find((t) => sent && sent.toLowerCase().includes(t.toLowerCase())) ??
        topics[(number - 1) % topics.length]!;
      const base = {
        number,
        section: sec.id,
        type: sec.question_type,
        marks: sec.marks_each,
        topic,
        difficulty: ["easy", "medium", "hard"][Math.min(2, Math.floor(sec.marks_each / 2))]!,
      };
      let q: Question;
      if (sec.question_type === "mcq") {
        const kws = sent ? keywords(sent) : [];
        const target = kws.reduce((a, b) => (b.length > a.length ? b : a), "");
        const others = vocab.filter((w) => w.toLowerCase() !== target.toLowerCase());
        if (target && sent && others.length >= 3) {
          const opts = shuffle([...shuffle([...others], rand).slice(0, 3), target], rand);
          const blanked = sent.replace(new RegExp(`\\b${reEscape(target)}\\b`), "________");
          q = {
            ...base,
            question: `Fill in the blank: ${blanked}`,
            options: opts,
            answer: letter(opts.indexOf(target)),
            marking_scheme: `1 mark for '${target}'.`,
          };
        } else {
          q = {
            ...base,
            question: `Which of the following best relates to ${topic}? (placeholder Q${number})`,
            options: [1, 2, 3, 4].map((c) => `${topic} - statement ${c}`),
            answer: "A",
            marking_scheme: "1 mark for the correct option.",
          };
        }
      } else if (sent) {
        const verb = sec.marks_each <= 3 ? "Explain" : "Discuss in detail, with examples,";
        const kw = (keywords(sent).length ? keywords(sent) : [topic]).reduce((a, b) =>
          b.length > a.length ? b : a,
        );
        q = {
          ...base,
          question: `${verb} the following in the context of ${kw}: "${sent}"`,
          answer: sent,
          marking_scheme: `Award up to ${sec.marks_each} marks for accurate, well-explained points matching the model answer.`,
        };
      } else {
        q = {
          ...base,
          question: `Write about ${topic} (question ${number}). [placeholder — upload more notes or set GEMINI_API_KEY]`,
          answer: `Model answer on ${topic}.`,
          marking_scheme: `Up to ${sec.marks_each} marks for relevant points.`,
        };
      }
      questions.push(q);
      number++;
    }
  }
  return questions;
}

// ---------------------------------------------------------------------------
// Verification (marks check)
// ---------------------------------------------------------------------------

/** Checks the paper against the blueprint, auto-fixing what can be fixed
 * deterministically. Returns [fixed questions, report]. */
export function verify(
  input: unknown[],
  bp: Blueprint,
  totalMarks: number,
): [Question[], VerifyReport] {
  const fixes: string[] = [];
  const issues: string[] = [];
  const bySection = new Map<string, Question[]>(bp.sections.map((s) => [s.id, []]));

  for (const raw of input) {
    const q = { ...(raw as Question) };
    const sid = String(q.section ?? "")
      .trim()
      .toUpperCase();
    const list = bySection.get(sid);
    if (!list) {
      issues.push(`Question '${String(q.question).slice(0, 40)}' has unknown section '${sid}'.`);
      continue;
    }
    list.push(q);
  }

  const fixed: Question[] = [];
  const seen = new Set<string>();
  for (const sec of bp.sections) {
    let qs = bySection.get(sec.id)!;
    if (qs.length > sec.num_questions) {
      fixes.push(`Section ${sec.id}: trimmed ${qs.length - sec.num_questions} extra question(s).`);
      qs = qs.slice(0, sec.num_questions);
    } else if (qs.length < sec.num_questions) {
      issues.push(
        `Section ${sec.id}: has ${qs.length} questions, blueprint needs ${sec.num_questions}.`,
      );
    }
    for (const q of qs) {
      q.section = sec.id;
      q.type = sec.question_type;
      if (q.marks !== sec.marks_each) {
        fixes.push(
          `Section ${sec.id}: set marks to ${sec.marks_each} on a question marked ${q.marks}.`,
        );
        q.marks = sec.marks_each;
      }
      const text = String(q.question ?? "").trim();
      if (!text) issues.push(`Section ${sec.id}: a question has no text.`);
      const norm = text.toLowerCase().replace(/\W+/g, " ").trim();
      if (norm && seen.has(norm))
        issues.push(`Section ${sec.id}: duplicate question '${text.slice(0, 50)}'.`);
      seen.add(norm);
      if (!String(q.answer ?? "").trim())
        issues.push(`Section ${sec.id}: question '${text.slice(0, 40)}' has no answer.`);
      if (sec.question_type === "mcq") {
        const opts = q.options ?? [];
        if (opts.length !== 4)
          issues.push(
            `Section ${sec.id}: MCQ '${text.slice(0, 40)}' has ${opts.length} options, needs 4.`,
          );
        const ans = String(q.answer ?? "")
          .trim()
          .toUpperCase()
          .slice(0, 1);
        if (!ans || !"ABCD".includes(ans))
          issues.push(`Section ${sec.id}: MCQ '${text.slice(0, 40)}' answer must be A-D.`);
        else q.answer = ans;
      } else {
        delete q.options;
      }
      q.answer = String(q.answer ?? "");
      q.question = text;
      fixed.push(q);
    }
  }
  fixed.forEach((q, i) => (q.number = i + 1));

  const actual = fixed.reduce((a, q) => a + q.marks, 0);
  if (actual !== totalMarks) issues.push(`Marks add up to ${actual}, expected ${totalMarks}.`);

  return [
    fixed,
    {
      passed: issues.length === 0,
      total_marks_expected: totalMarks,
      total_marks_actual: actual,
      question_count: fixed.length,
      section_totals: Object.fromEntries(
        bp.sections.map((s) => [
          s.id,
          fixed.filter((q) => q.section === s.id).reduce((a, q) => a + q.marks, 0),
        ]),
      ),
      auto_fixes: fixes,
      issues,
    },
  ];
}

// ---------------------------------------------------------------------------
// Marking
// ---------------------------------------------------------------------------

export const WEAK_THRESHOLD = 0.6; // a topic is "weak" below 60% of its marks

export interface MarkResult {
  number: number;
  topic: string;
  max_marks: number;
  marks_awarded: number;
  student_answer: string;
  feedback: string;
}

const MARK_STOP = new Set(
  [...STOP, ..."does used using make makes made".split(" ")].map((w) => w.toLowerCase()),
);

function keyWords(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of text.match(/[A-Za-z][A-Za-z-]{3,}/g) ?? []) {
    const lw = w.toLowerCase();
    if (!MARK_STOP.has(lw) && !seen.has(lw)) {
      seen.add(lw);
      out.push(lw);
    }
  }
  return out;
}

function mcqLetter(answer: string, options: string[]): string | null {
  const a = (answer || "").trim();
  if (!a) return null;
  const m = /^\(?([A-Da-d])\)?(?:[.):\s]|$)/.exec(a);
  if (m) return m[1]!.toUpperCase();
  const i = options.findIndex((o) => o.trim().toLowerCase() === a.toLowerCase());
  return i >= 0 ? letter(i) : null;
}

export const halfMark = (v: unknown, max: number) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(max, Math.round(n * 2) / 2));
};

/** Offline marking of one typed answer: MCQ exact match; written answers by
 * how many key words of the model answer they contain. */
export function markOffline(q: Question, answer: string): [number, string] {
  if (!(answer || "").trim()) return [0, "Not attempted."];
  if (q.type === "mcq") {
    const chosen = mcqLetter(answer, q.options ?? []);
    const correct = String(q.answer).trim().toUpperCase().slice(0, 1);
    if (chosen === correct) return [q.marks, "Correct."];
    const i = "ABCD".indexOf(correct);
    const opt = q.options?.[i];
    return [0, `Not quite — the correct answer is ${opt ? `${correct}) ${opt}` : correct}.`];
  }
  const keys = keyWords(q.answer);
  if (!keys.length) return [0, "Could not auto-mark this answer; compare it with the answer key."];
  const said = new Set(keyWords(answer));
  const hit = keys.filter((k) => said.has(k));
  const marks = halfMark((hit.length / keys.length) * q.marks, q.marks);
  if (marks >= q.marks) return [q.marks, "Covers all the key points."];
  const missing = keys.filter((k) => !said.has(k)).slice(0, 5);
  let fb = `Covered ${hit.length} of ${keys.length} key points.`;
  if (missing.length) fb += ` Try to include: ${missing.join(", ")}.`;
  return [marks, fb];
}

export function summarise(results: MarkResult[], questions: Question[]) {
  const topic_scores: Record<string, { scored: number; total: number }> = {};
  for (const r of results) {
    const t = (topic_scores[r.topic] ??= { scored: 0, total: 0 });
    t.scored += r.marks_awarded;
    t.total += r.max_marks;
  }
  const pct = (t: string) => topic_scores[t]!.scored / topic_scores[t]!.total;
  const weak_topics = Object.keys(topic_scores)
    .filter((t) => topic_scores[t]!.total && pct(t) < WEAK_THRESHOLD)
    .sort((a, b) => pct(a) - pct(b));
  return {
    score: results.reduce((a, r) => a + r.marks_awarded, 0),
    total_marks: questions.reduce((a, q) => a + q.marks, 0),
    topic_scores,
    weak_topics,
  };
}
