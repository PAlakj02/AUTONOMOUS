// Answer marking: the student solves the printed paper, then uploads photos of
// their handwritten answers (or types them). The backend marks every question
// against the answer key, gives feedback, finds weak topics, and can build a
// new paper focused on those topics.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Camera,
  CheckCircle2,
  Keyboard,
  Loader2,
  Target,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { api, type Attempt, type MockPaper } from "@/lib/api";

type Mode = "photo" | "type";

export function MarkAnswers({
  paper,
  onOpenPaper,
}: {
  paper: MockPaper;
  onOpenPaper: (id: string) => void;
}) {
  const qc = useQueryClient();
  const health = useQuery({ queryKey: ["health"], queryFn: api.health, retry: false });
  const canReadPhotos = health.data?.gemini_configured ?? false;
  const [mode, setMode] = useState<Mode | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const activeMode: Mode = mode ?? (canReadPhotos ? "photo" : "type");

  const attempts = useQuery({
    queryKey: ["attempts", paper.id],
    queryFn: () => api.listAttempts(paper.id),
    retry: false,
  });
  const shownId = attemptId ?? attempts.data?.[0]?.id ?? null;

  const submit = useMutation({
    mutationFn: () =>
      api.submitAttempt(
        paper.id,
        activeMode === "photo" ? files : [],
        activeMode === "type" ? typed : {},
      ),
    onSuccess: (a) => {
      setAttemptId(a.id);
      setFiles([]);
      qc.invalidateQueries({ queryKey: ["attempts", paper.id] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const questions = paper.questions ?? [];
  const typedCount = Object.values(typed).filter((v) => v.trim()).length;
  const ready = activeMode === "photo" ? files.length > 0 : typedCount > 0;

  return (
    <div className="space-y-4 rounded-xl border border-border bg-background/40 p-4">
      <div>
        <h3 className="flex items-center gap-2 font-display font-semibold">
          <CheckCircle2 className="h-5 w-5 text-cyan" /> Mark my answers
        </h3>
        <p className="mt-1 text-xs text-muted-foreground">
          Solve the printed paper, then snap photos of your answer sheets — or type your answers.
          You get marks for every question, feedback, and your weak topics.
        </p>
      </div>

      <div className="flex gap-1 rounded-lg border border-border bg-background/40 p-1">
        {(
          [
            { m: "photo", label: "Photos of my answers", icon: Camera },
            { m: "type", label: "Type answers", icon: Keyboard },
          ] as const
        ).map(({ m, label, icon: Icon }) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs transition-colors ${
              activeMode === m
                ? "bg-secondary text-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Icon className="h-3.5 w-3.5" /> {label}
          </button>
        ))}
      </div>

      {activeMode === "photo" ? (
        <div className="space-y-2">
          {!canReadPhotos && (
            <p className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-2.5 text-xs text-amber-200">
              Reading handwriting needs GEMINI_API_KEY on the backend. Until it's set, use “Type
              answers”.
            </p>
          )}
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              setFiles((f) => [...f, ...Array.from(e.dataTransfer.files)].slice(0, 10));
            }}
            className="flex w-full flex-col items-center gap-2 rounded-xl border border-dashed border-border bg-background/30 px-4 py-6 text-sm text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
          >
            <Upload className="h-5 w-5" />
            Take or upload photos of your answer sheets
            <span className="text-xs">
              One photo per page, in order · JPG, PNG or PDF · up to 10
            </span>
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            accept="image/*,application/pdf"
            className="hidden"
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              setFiles((f) => [...f, ...picked].slice(0, 10));
              e.target.value = "";
            }}
          />
          {files.length > 0 && (
            <ul className="space-y-1">
              {files.map((f, i) => (
                <li
                  key={`${f.name}-${i}`}
                  className="flex items-center gap-2 rounded-lg border border-border bg-secondary/30 px-2.5 py-1.5 text-sm"
                >
                  <span className="text-xs text-muted-foreground">Page {i + 1}</span>
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7"
                    onClick={() => setFiles((fs) => fs.filter((_, j) => j !== i))}
                    aria-label={`Remove ${f.name}`}
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <ol className="max-h-[420px] space-y-3 overflow-y-auto pr-1">
          {questions.map((q) => {
            const key = String(q.number);
            return (
              <li key={key} className="space-y-1.5">
                <p className="text-sm">
                  <span className="font-medium">Q{q.number}.</span>{" "}
                  <span className="text-muted-foreground">{q.question}</span>{" "}
                  <span className="text-xs text-muted-foreground">[{q.marks}]</span>
                </p>
                {q.type === "mcq" && q.options?.length ? (
                  <div className="flex flex-wrap gap-1.5">
                    {q.options.map((opt, i) => {
                      const letter = "ABCD".charAt(i);
                      const on = typed[key] === letter;
                      return (
                        <button
                          type="button"
                          key={letter}
                          onClick={() => setTyped((t) => ({ ...t, [key]: on ? "" : letter }))}
                          className={`rounded-md border px-2.5 py-1 text-xs transition-colors ${
                            on
                              ? "border-primary bg-primary/15 text-foreground"
                              : "border-border text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {letter}) {opt}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <Textarea
                    rows={q.marks >= 4 ? 4 : 2}
                    value={typed[key] ?? ""}
                    onChange={(e) => setTyped((t) => ({ ...t, [key]: e.target.value ?? "" }))}
                    placeholder="Your answer"
                  />
                )}
              </li>
            );
          })}
        </ol>
      )}

      <Button
        onClick={() => submit.mutate()}
        disabled={!ready || submit.isPending || (activeMode === "photo" && !canReadPhotos)}
        className="w-full bg-[image:var(--gradient-brand)]"
      >
        {submit.isPending ? <Loader2 className="animate-spin" /> : <CheckCircle2 />}
        {activeMode === "photo"
          ? `Mark my answers${files.length ? ` (${files.length} page${files.length === 1 ? "" : "s"})` : ""}`
          : `Mark my answers (${typedCount}/${questions.length} answered)`}
      </Button>

      {shownId && <AttemptResultView id={shownId} onOpenPaper={onOpenPaper} />}
    </div>
  );
}

function AttemptResultView({ id, onOpenPaper }: { id: string; onOpenPaper: (id: string) => void }) {
  const qc = useQueryClient();
  const attempt = useQuery({
    queryKey: ["attempt", id],
    queryFn: () => api.getAttempt(id),
    refetchInterval: (q) => (q.state.data?.status === "marking" ? 1500 : false),
  });
  const practice = useMutation({
    mutationFn: () => api.practiceWeakTopics(id),
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: ["papers"] });
      toast.success("Building a practice paper on your weak topics…");
      onOpenPaper(p.id);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const a = attempt.data;
  if (!a || a.status === "marking") {
    return (
      <p className="flex items-center gap-2 rounded-lg border border-border bg-secondary/30 p-3 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin text-cyan" /> Marking your answers…
      </p>
    );
  }
  if (a.status === "failed") {
    return (
      <p className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
        <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
        {a.error_message ?? "Marking failed."}
      </p>
    );
  }
  return (
    <MarkedResult
      attempt={a}
      onPractice={() => practice.mutate()}
      practising={practice.isPending}
    />
  );
}

function MarkedResult({
  attempt: a,
  onPractice,
  practising,
}: {
  attempt: Attempt;
  onPractice: () => void;
  practising: boolean;
}) {
  const total = a.total_marks ?? 0;
  const score = a.score ?? 0;
  const pct = total ? Math.round((score / total) * 100) : 0;
  const topics = Object.entries(a.topic_scores ?? {}).sort(
    ([, x], [, y]) => x.scored / x.total - y.scored / y.total,
  );
  const weak = new Set(a.weak_topics ?? []);

  return (
    <div className="space-y-4 border-t border-border pt-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground">Your score</p>
          <p className="font-display text-3xl font-semibold tabular-nums">
            {score}
            <span className="text-lg text-muted-foreground">/{total}</span>
            <span className="ml-2 text-lg text-cyan">{pct}%</span>
          </p>
        </div>
        {a.source === "offline" && (
          <span className="rounded bg-amber-400/15 px-1.5 py-0.5 text-xs text-amber-300">
            quick offline marking — set GEMINI_API_KEY for examiner-quality marking
          </span>
        )}
      </div>
      {a.summary && <p className="text-sm">{a.summary}</p>}

      {topics.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">By topic</p>
          {topics.map(([t, s]) => {
            const tp = s.total ? Math.round((s.scored / s.total) * 100) : 0;
            return (
              <div
                key={t}
                className="grid grid-cols-[minmax(0,8rem)_1fr_3.5rem] items-center gap-2 text-xs"
              >
                <span className="truncate">{t}</span>
                <div className="h-2 overflow-hidden rounded-full bg-secondary">
                  <div
                    className={`h-full rounded-full ${weak.has(t) ? "bg-amber-400" : "bg-emerald-400"}`}
                    style={{ width: `${tp}%` }}
                  />
                </div>
                <span className="text-right tabular-nums text-muted-foreground">
                  {s.scored}/{s.total}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {weak.size > 0 ? (
        <Button onClick={onPractice} disabled={practising} variant="outline" className="w-full">
          {practising ? <Loader2 className="animate-spin" /> : <Target />}
          Practise my weak topics: {[...weak].slice(0, 3).join(", ")}
          {weak.size > 3 && ` +${weak.size - 3}`}
        </Button>
      ) : (
        <p className="text-sm text-emerald-300">No weak topics — great work!</p>
      )}

      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">
          Feedback on every question
        </summary>
        <ul className="mt-2 space-y-2">
          {(a.results ?? []).map((r) => (
            <li key={r.number} className="rounded-lg border border-border bg-secondary/30 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">
                  Q{r.number}{" "}
                  <span className="text-xs font-normal text-muted-foreground">· {r.topic}</span>
                </span>
                <span
                  className={`text-xs font-medium tabular-nums ${
                    r.marks_awarded >= r.max_marks
                      ? "text-emerald-300"
                      : r.marks_awarded > 0
                        ? "text-amber-300"
                        : "text-destructive"
                  }`}
                >
                  {r.marks_awarded}/{r.max_marks}
                </span>
              </div>
              {r.student_answer && (
                <p className="mt-1 text-xs text-muted-foreground">You wrote: {r.student_answer}</p>
              )}
              <p className="mt-1 text-xs">{r.feedback}</p>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
