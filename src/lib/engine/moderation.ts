// Safety check: a conservative keyword filter that blocks obviously unsafe
// requests on a student platform. Shared by the browser and the server function
// (the server re-checks every AI request, so the browser check can't be skipped).

const BANNED_KEYWORDS = [
  "kill",
  "suicide",
  "self-harm",
  "self harm",
  "weapon",
  "bomb",
  "explosive",
  "gun",
  "porn",
  "nude",
  "naked",
  "sex",
  "drug",
  "cocaine",
  "heroin",
  "terrorist",
  "hate speech",
  "racial slur",
  "gore",
];

export interface ModerationResult {
  allowed: boolean;
  reason: string | null;
  flagged_terms: string[];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function moderate(text: string): ModerationResult {
  const lower = (text || "").toLowerCase();
  // Whole-word match so "skill" doesn't trip "kill" or "begun" trip "gun".
  const hits = BANNED_KEYWORDS.filter((kw) => new RegExp(`\\b${escape(kw)}s?\\b`).test(lower));
  return hits.length
    ? {
        allowed: false,
        reason: "Request contains disallowed content for a student platform.",
        flagged_terms: hits,
      }
    : { allowed: true, reason: null, flagged_terms: [] };
}
