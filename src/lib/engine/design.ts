// Design studio engine: offline request parser (used when no Gemini key is
// set), workflow routing, image prompts and offline text content.

export const WORKFLOW_TYPES = [
  "poster_artwork",
  "flyer_worksheet",
  "logo_icon",
  "notes_essay",
] as const;
export type WorkflowType = (typeof WORKFLOW_TYPES)[number];

export interface StructuredInfo {
  subject: string;
  purpose: string;
  size: string;
  orientation: string;
  style: string;
  workflow_type: WorkflowType;
  missing_fields: string[];
  clarification_question: string | null;
}

export function selectWorkflow(purpose: string): WorkflowType {
  const p = (purpose || "").toLowerCase();
  if (["logo", "icon", "emblem", "badge"].some((k) => p.includes(k))) return "logo_icon";
  if (["flyer", "worksheet", "handout", "pamphlet"].some((k) => p.includes(k)))
    return "flyer_worksheet";
  if (["note", "essay", "report", "summary", "write-up", "writeup"].some((k) => p.includes(k)))
    return "notes_essay";
  return "poster_artwork";
}

/** Deterministic parser used when Gemini isn't configured. */
export function stubParse(raw: string, previous?: Partial<StructuredInfo> | null): StructuredInfo {
  const lower = raw.trim().toLowerCase();
  const size = /\b(a3|a4|a5|letter)\b/.exec(lower)?.[1]?.toUpperCase() ?? "A4";
  const orientation = lower.includes("landscape") ? "landscape" : "portrait";
  const style =
    /\b(colorful|colourful|minimal(?:ist)?|clean|playful|professional|scientific|cartoon|realistic|watercolor|hand[- ]drawn)\b/.exec(
      lower,
    )?.[1] ?? "clean and colorful";
  let purpose = /\b(poster|flyer|worksheet|logo|icon|notes?|essay|report)\b/.exec(lower)?.[1] ?? "";
  let subject: string | null =
    lower
      .replace(
        /\b(create|make|design|generate|an?|the|for|about|poster|flyer|worksheet|logo|icon|notes?|essay|report|a4|a3|a5|letter|portrait|landscape|colorful|colourful|minimal(?:ist)?|clean|playful|professional|scientific|in|and|style|please)\b/g,
        " ",
      )
      .replace(/\s+/g, " ")
      .replace(/^[\s.,:;-]+|[\s.,:;-]+$/g, "") || null;

  if (previous) {
    subject = previous.subject || subject;
    purpose = previous.purpose || purpose;
  }
  const missing: string[] = [];
  if (!subject) missing.push("subject");
  if (!purpose) missing.push("purpose");
  const clarification_question = missing.includes("subject")
    ? "What topic or subject should the design be about?"
    : missing.includes("purpose")
      ? "What kind of design do you need — a poster, flyer, worksheet, logo, or notes?"
      : null;

  return {
    subject: subject ?? "",
    purpose,
    size,
    orientation,
    style,
    workflow_type: purpose ? selectWorkflow(purpose) : "poster_artwork",
    missing_fields: missing,
    clarification_question,
  };
}

/** Fills defaults and fixes the workflow on a parse from Gemini. */
export function cleanParse(data: Partial<StructuredInfo>): StructuredInfo {
  const purpose = String(data.purpose ?? "");
  return {
    subject: String(data.subject ?? ""),
    purpose,
    size: String(data.size || "A4").toUpperCase(),
    orientation:
      String(data.orientation || "portrait").toLowerCase() === "landscape"
        ? "landscape"
        : "portrait",
    style: String(data.style || "clean and colorful"),
    workflow_type: (WORKFLOW_TYPES as readonly string[]).includes(String(data.workflow_type))
      ? (data.workflow_type as WorkflowType)
      : selectWorkflow(purpose),
    missing_fields: Array.isArray(data.missing_fields) ? data.missing_fields.map(String) : [],
    clarification_question: data.clarification_question
      ? String(data.clarification_question)
      : null,
  };
}

export const needsClarification = (i: StructuredInfo) =>
  Boolean(i.clarification_question) && i.missing_fields.length > 0;

export function imagePrompt(info: StructuredInfo): string {
  const subject = info.subject || "the requested topic";
  if (info.workflow_type === "logo_icon") {
    return `A simple, flat, vector-style logo/icon representing '${subject}', ${info.style} style, centered on a plain background, no text unless requested.`;
  }
  return `An educational ${info.size} ${info.orientation} poster about '${subject}', ${info.style} style, suitable for a student audience, clear labels and legible layout.`;
}

export function stubContent(info: StructuredInfo): string {
  const subject = info.subject || "the topic";
  const Title = subject.replace(/\b\w/g, (c) => c.toUpperCase());
  if (info.workflow_type === "notes_essay") {
    return `${Title}\n\nIntroduction:\nThis document provides an overview of ${subject}, covering its key concepts and significance.\n\nKey Points:\n1. What ${subject} is and why it matters.\n2. Core concepts related to ${subject}.\n3. Real-world examples involving ${subject}.\n\nConclusion:\nA brief summary tying the key points together.\n\n[offline content — set GEMINI_API_KEY for AI-written text]`;
  }
  return `${Title}\n\nOverview:\nKey facts and highlights about ${subject}, presented for a ${info.purpose || "student handout"}.\n\nSection 1:\nMain idea one with a short explanation.\n\nSection 2:\nMain idea two with a short explanation.\n\nActivity:\nA short question or task for the student to complete.\n\n[offline content — set GEMINI_API_KEY for AI-written text]`;
}
