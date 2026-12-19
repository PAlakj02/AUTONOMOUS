import { Link, createFileRoute } from "@tanstack/react-router";
import {
  ArrowRight,
  Camera,
  FileText,
  GraduationCap,
  Palette,
  Printer,
  ShieldCheck,
  Target,
  Upload,
  Wand2,
} from "lucide-react";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "AI Exam Coach — practice papers from your own notes" },
      {
        name: "description",
        content:
          "Turn your notes, worksheets and past papers into verified practice papers, get your handwritten answers marked from a photo, and practise your weak topics.",
      },
      { property: "og:title", content: "AI Exam Coach" },
      {
        property: "og:description",
        content:
          "Verified practice papers from your own notes, AI marking of handwritten answers, and focused practice on weak topics.",
      },
      { property: "og:type", content: "website" },
    ],
  }),
  component: Home,
});

const STEPS = [
  {
    icon: Upload,
    title: "Upload your notes",
    text: "Class notes, worksheets or past papers — PDF, Word, or a photo of the page.",
  },
  {
    icon: Wand2,
    title: "Get a verified paper",
    text: "AI writes a full mock paper and answer key, then checks the marks, answers and structure.",
  },
  {
    icon: Printer,
    title: "Print and solve it",
    text: "Prints on any printer your device already uses. Solve it on paper, like a real exam.",
  },
  {
    icon: Camera,
    title: "Snap your answers",
    text: "Take photos of your answer sheets. Every question is marked with feedback.",
  },
  {
    icon: Target,
    title: "Practise weak topics",
    text: "One click builds your next paper around the topics you got wrong.",
  },
];

const FEATURES = [
  {
    icon: ShieldCheck,
    title: "Trust report on every paper",
    text: "Marks must add up, every question needs an answer, MCQs need four options, and a second AI examiner re-solves the answer key. You see every check.",
  },
  {
    icon: Camera,
    title: "Marks handwritten answers",
    text: "Upload photos of your answer sheets or type your answers. Get marks per question, kind feedback, and a score by topic.",
  },
  {
    icon: Target,
    title: "Adapts to you",
    text: "Topics where you scored under 60% become weak topics, and your next paper focuses on them.",
  },
  {
    icon: FileText,
    title: "Built from your own material",
    text: "Questions come from what your class actually covers, in the style of your past papers.",
  },
  {
    icon: Printer,
    title: "Works with any printer",
    text: "Printing goes through your device's own print window — Wi-Fi, USB, Bluetooth or AirPrint. Or save as PDF.",
  },
  {
    icon: Palette,
    title: "Design studio too",
    text: "Make posters, logos, flyers, worksheets and notes for school projects, then print them.",
  },
];

function Home() {
  return (
    <div className="relative min-h-screen overflow-x-hidden bg-background">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[560px] grid-backdrop opacity-60" />
      <div className="pointer-events-none absolute -top-48 left-1/3 h-[480px] w-[480px] rounded-full bg-primary/20 blur-[140px]" />

      <header className="relative mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-5 lg:px-8">
        <Link to="/" className="flex items-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-[image:var(--gradient-brand)]">
            <GraduationCap className="h-5 w-5 text-primary-foreground" strokeWidth={2.2} />
          </span>
          <span className="font-display font-bold tracking-tight">
            AI Exam <span className="text-gradient">Coach</span>
          </span>
        </Link>
        <nav className="flex items-center gap-1 text-sm sm:gap-4">
          <a href="#how" className="hidden text-muted-foreground hover:text-foreground sm:inline">
            How it works
          </a>
          <a
            href="#features"
            className="hidden text-muted-foreground hover:text-foreground sm:inline"
          >
            Features
          </a>
          <Link
            to="/studio/papers"
            className="rounded-full bg-[image:var(--gradient-brand)] px-4 py-2 font-medium text-primary-foreground"
          >
            Open the Studio
          </Link>
        </nav>
      </header>

      <main className="relative">
        <section className="mx-auto max-w-6xl px-4 pb-16 pt-10 text-center lg:px-8 lg:pt-20">
          <p className="mx-auto inline-flex items-center gap-2 rounded-full border border-border bg-glass px-3 py-1 text-xs text-muted-foreground">
            <span className="h-1.5 w-1.5 rounded-full bg-cyan" /> For students preparing for exams
          </p>
          <h1 className="mx-auto mt-6 max-w-3xl font-display text-4xl font-bold leading-tight tracking-tight sm:text-6xl">
            Practice papers from <span className="text-gradient">your own notes</span>
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base text-muted-foreground sm:text-lg">
            Upload what you're studying and get a verified mock exam with an answer key. Solve it on
            paper, snap a photo, and get marked — then practise exactly the topics you got wrong.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link
              to="/studio/papers"
              className="inline-flex items-center gap-2 rounded-full bg-[image:var(--gradient-brand)] px-6 py-3 font-medium text-primary-foreground"
            >
              Make a practice paper <ArrowRight className="h-4 w-4" />
            </Link>
            <a
              href="#how"
              className="inline-flex items-center rounded-full border border-border bg-glass px-6 py-3 font-medium"
            >
              See how it works
            </a>
          </div>
        </section>

        <section id="how" className="mx-auto max-w-6xl scroll-mt-8 px-4 py-16 lg:px-8">
          <h2 className="text-center font-display text-2xl font-semibold sm:text-3xl">
            How it works
          </h2>
          <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {STEPS.map((s, i) => (
              <li key={s.title} className="glass-panel rounded-2xl p-5">
                <div className="flex items-center gap-2">
                  <span className="grid h-9 w-9 place-items-center rounded-lg border border-border bg-secondary/60">
                    <s.icon className="h-4 w-4 text-cyan" />
                  </span>
                  <span className="text-xs font-semibold text-muted-foreground">0{i + 1}</span>
                </div>
                <h3 className="mt-4 font-display font-semibold">{s.title}</h3>
                <p className="mt-1.5 text-sm text-muted-foreground">{s.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="features" className="mx-auto max-w-6xl scroll-mt-8 px-4 py-16 lg:px-8">
          <h2 className="text-center font-display text-2xl font-semibold sm:text-3xl">
            Why students can trust it
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-center text-muted-foreground">
            AI can make mistakes, so every paper is checked before you see it — and you can see
            exactly what was checked.
          </p>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <div key={f.title} className="glass-panel rounded-2xl p-6">
                <f.icon className="h-6 w-6 text-cyan" />
                <h3 className="mt-4 font-display font-semibold">{f.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{f.text}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-16 lg:px-8">
          <div className="glass-panel rounded-3xl p-8 text-center sm:p-12">
            <h2 className="font-display text-2xl font-semibold sm:text-3xl">
              Ready for your next practice paper?
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-muted-foreground">
              Sign in, upload a chapter of notes, and have a verified paper ready to print in about
              a minute.
            </p>
            <Link
              to="/studio/papers"
              className="mt-6 inline-flex items-center gap-2 rounded-full bg-[image:var(--gradient-brand)] px-6 py-3 font-medium text-primary-foreground"
            >
              Open the Studio <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </section>
      </main>

      <footer className="relative border-t border-border/60 px-4 py-8 text-center text-xs text-muted-foreground">
        AI Exam Coach — practice papers, marking and weak-topic practice for students.
      </footer>
    </div>
  );
}
