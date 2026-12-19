"""Answer marking: a student's answers -> marks per question, feedback, weak topics.

    photos of handwritten answers and/or typed answers
        -> Gemini reads + marks against the answer key and marking scheme
        -> marks are clamped to each question's maximum, totals and topic
           scores are computed here (never trusted from the model)
        -> topics scoring under WEAK_THRESHOLD become "weak topics"

Without GEMINI_API_KEY, typed answers are marked offline: MCQs by exact
option match, written answers by how many key words of the model answer they
contain. Photos always need Gemini (there is no offline handwriting reader).
"""
import json
import logging
import re

from app.services import gemini_text

logger = logging.getLogger(__name__)

WEAK_THRESHOLD = 0.6  # a topic is "weak" below 60% of its marks


class MarkingUnavailable(Exception):
    """Raised when photos are sent but no Gemini key is configured."""


MARKING_SYSTEM = """You are a fair, encouraging school examiner marking a student's mock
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
Include every question number exactly once."""

_STOP = set(
    "the a an and or of to in on for with is are was were be been by as at from that this "
    "these those it its into which who whom what when where why how not can will would should "
    "may might also than then there their they them he she his her you your we our does used "
    "using make makes made".split()
)


def _key_words(text: str) -> list[str]:
    words = re.findall(r"[A-Za-z][A-Za-z\-]{3,}", text or "")
    seen, out = set(), []
    for w in words:
        lw = w.lower()
        if lw not in _STOP and lw not in seen:
            seen.add(lw)
            out.append(lw)
    return out


def _mcq_letter(answer: str, options: list[str]) -> str | None:
    a = (answer or "").strip()
    if not a:
        return None
    m = re.match(r"^\(?([A-Da-d])\)?(?:[.):\s]|$)", a)
    if m:
        return m.group(1).upper()
    for i, opt in enumerate(options or []):
        if a.lower() == str(opt).strip().lower():
            return "ABCD"[i]
    return None


def _mark_offline(q: dict, answer: str) -> tuple[float, str]:
    max_marks = q["marks"]
    if not (answer or "").strip():
        return 0, "Not attempted."
    if q.get("type") == "mcq":
        chosen = _mcq_letter(answer, q.get("options") or [])
        correct = str(q.get("answer") or "").strip().upper()[:1]
        if chosen == correct:
            return max_marks, "Correct."
        opts = q.get("options") or []
        idx = "ABCD".find(correct)
        right = f"{correct}) {opts[idx]}" if 0 <= idx < len(opts) else correct
        return 0, f"Not quite — the correct answer is {right}."

    keys = _key_words(q.get("answer") or "")
    if not keys:
        return 0, "Could not auto-mark this answer; compare it with the answer key."
    said = set(_key_words(answer))
    hit = [k for k in keys if k in said]
    frac = len(hit) / len(keys)
    marks = round(frac * max_marks * 2) / 2  # nearest half mark
    missing = [k for k in keys if k not in said][:5]
    if marks >= max_marks:
        return max_marks, "Covers all the key points."
    fb = f"Covered {len(hit)} of {len(keys)} key points."
    if missing:
        fb += " Try to include: " + ", ".join(missing) + "."
    return marks, fb


def _questions_block(questions: list[dict]) -> str:
    slim = [
        {k: q.get(k) for k in ("number", "type", "marks", "question", "options", "answer", "marking_scheme")
         if q.get(k) is not None}
        for q in questions
    ]
    return json.dumps(slim, indent=1, ensure_ascii=False)


def _clamp(value, max_marks: int) -> float:
    try:
        v = float(value)
    except (TypeError, ValueError):
        return 0.0
    v = round(v * 2) / 2
    return max(0.0, min(float(max_marks), v))


def _summarise(results: list[dict], questions: list[dict]) -> dict:
    topic_scores: dict[str, dict] = {}
    for r in results:
        t = topic_scores.setdefault(r["topic"], {"scored": 0.0, "total": 0})
        t["scored"] += r["marks_awarded"]
        t["total"] += r["max_marks"]
    weak = sorted(
        (t for t, s in topic_scores.items() if s["total"] and s["scored"] / s["total"] < WEAK_THRESHOLD),
        key=lambda t: topic_scores[t]["scored"] / topic_scores[t]["total"],
    )
    return {
        "results": results,
        "score": sum(r["marks_awarded"] for r in results),
        "total_marks": sum(q["marks"] for q in questions),
        "topic_scores": topic_scores,
        "weak_topics": weak,
    }


def mark(
    questions: list[dict],
    files: list[tuple[bytes, str]] | None = None,
    typed_answers: dict[str, str] | None = None,
) -> dict:
    """Returns {"source", "results", "score", "total_marks", "topic_scores",
    "weak_topics", "summary"}."""
    files = files or []
    typed = {str(k): str(v) for k, v in (typed_answers or {}).items() if str(v).strip()}

    if files and not gemini_text.is_configured():
        raise MarkingUnavailable(
            "Reading handwritten answers needs GEMINI_API_KEY on the backend. Type your answers instead."
        )

    by_number = {int(q["number"]): q for q in questions}
    results: list[dict] = []
    summary = ""
    source = "offline"

    if gemini_text.is_configured():
        try:
            prompt = f"QUESTIONS, OFFICIAL ANSWERS AND MARKING SCHEME:\n{_questions_block(questions)}\n\n"
            if typed:
                prompt += f"TYPED ANSWERS (by question number):\n{json.dumps(typed, ensure_ascii=False)}\n\n"
            if files:
                prompt += f"The {len(files)} attached image(s)/PDF(s) are the student's handwritten answers.\n"
            raw = gemini_text.generate_json_with_files(MARKING_SYSTEM, prompt, files)
            got = {}
            for r in raw.get("results") or []:
                try:
                    got[int(r.get("number"))] = r
                except (TypeError, ValueError):
                    continue
            for n, q in by_number.items():
                r = got.get(n, {})
                results.append({
                    "number": n,
                    "topic": q.get("topic") or "General",
                    "max_marks": q["marks"],
                    "marks_awarded": _clamp(r.get("marks_awarded"), q["marks"]),
                    "student_answer": str(r.get("student_answer") or "")[:1000],
                    "feedback": str(r.get("feedback") or "No answer found for this question."),
                })
            summary = str(raw.get("summary") or "")
            source = "gemini"
        except Exception:
            if files:
                raise
            logger.exception("Gemini marking failed; falling back to offline marking of typed answers")
            results = []

    if not results:
        for n, q in by_number.items():
            ans = typed.get(str(n), "")
            marks, fb = _mark_offline(q, ans)
            results.append({
                "number": n,
                "topic": q.get("topic") or "General",
                "max_marks": q["marks"],
                "marks_awarded": float(marks),
                "student_answer": ans[:1000],
                "feedback": fb,
            })

    out = _summarise(results, questions)
    if not summary:
        pct = out["score"] / out["total_marks"] * 100 if out["total_marks"] else 0
        summary = f"You scored {out['score']:g}/{out['total_marks']} ({pct:.0f}%)."
        if out["weak_topics"]:
            summary += " Spend more time on: " + ", ".join(out["weak_topics"][:4]) + "."
        else:
            summary += " No weak topics this time — well done!"
    out["summary"] = summary
    out["source"] = source
    return out
