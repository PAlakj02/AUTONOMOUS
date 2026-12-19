import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Outlet, createFileRoute } from "@tanstack/react-router";
import { FileText, GraduationCap, Loader2, LogOut, Palette, Printer } from "lucide-react";

import { SignIn } from "@/components/studio/SignIn";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { api } from "@/lib/api";
import { AuthProvider, useAuth } from "@/lib/auth";
import { DEMO_MODE } from "@/lib/demo";

export const Route = createFileRoute("/studio")({
  head: () => ({
    meta: [
      { title: "Studio — AI Exam Coach" },
      {
        name: "description",
        content: "Create designs and mock papers, then send them to the printer.",
      },
    ],
  }),
  component: StudioLayout,
});

const tabs = [
  { to: "/studio", label: "Design", icon: Palette, exact: true },
  { to: "/studio/papers", label: "Mock paper", icon: FileText, exact: false },
  { to: "/studio/print", label: "Printing", icon: Printer, exact: false },
] as const;

function StudioLayout() {
  return (
    <AuthProvider>
      <StudioShell />
    </AuthProvider>
  );
}

function StudioShell() {
  const { user, loading } = useAuth();
  return (
    <div className="relative min-h-screen bg-background">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[480px] grid-backdrop opacity-60" />
      <div className="pointer-events-none absolute -top-48 left-1/3 h-[480px] w-[480px] rounded-full bg-primary/20 blur-[140px]" />

      <header className="sticky top-0 z-40 border-b border-border/60 bg-background/75 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3 lg:px-8">
          <Link to="/" className="flex shrink-0 items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-[image:var(--gradient-brand)]">
              <GraduationCap className="h-4 w-4 text-primary-foreground" strokeWidth={2.2} />
            </span>
            <span className="hidden font-display font-bold tracking-tight sm:inline">
              AI Exam <span className="text-gradient">Coach</span>
            </span>
          </Link>

          <nav className="mx-auto flex min-w-0 gap-1 overflow-x-auto rounded-xl border border-border bg-glass p-1">
            {tabs.map((t) => (
              <Link
                key={t.to}
                to={t.to}
                activeOptions={{ exact: t.exact }}
                className="flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground data-[status=active]:bg-secondary data-[status=active]:text-foreground"
              >
                <t.icon className="h-4 w-4" />
                <span className="hidden sm:inline">{t.label}</span>
              </Link>
            ))}
          </nav>

          {user && <StatusPills />}
          {user && <UserMenu />}
        </div>
      </header>

      {DEMO_MODE && (
        <div className="relative border-b border-amber-400/40 bg-amber-400/10 px-4 py-2 text-center text-xs text-amber-200">
          <strong>Demo mode</strong> — anyone can try the studio without signing in. Work is saved
          in this browser only.
        </div>
      )}

      <main className="relative mx-auto max-w-7xl px-4 py-6 lg:px-8 lg:py-10">
        {loading ? (
          <div className="grid min-h-[60vh] place-items-center">
            <Loader2 className="h-6 w-6 animate-spin text-cyan" />
          </div>
        ) : user ? (
          <Outlet />
        ) : (
          <SignIn />
        )}
      </main>
      <Toaster position="bottom-right" theme="dark" />
    </div>
  );
}

function StatusPills() {
  const health = useQuery({
    queryKey: ["health"],
    queryFn: api.health,
    refetchInterval: 60_000,
    retry: false,
  });
  const on = health.data?.gemini_configured;
  if (health.data === undefined) return null;
  return (
    <span
      title={
        on
          ? "Gemini is connected: real AI papers, marking and designs"
          : "No GEMINI_API_KEY on the server: using the built-in offline generators"
      }
      className="hidden shrink-0 items-center gap-1.5 rounded-full border border-border bg-glass px-3 py-1 text-xs text-muted-foreground md:flex"
    >
      <span className={`h-1.5 w-1.5 rounded-full ${on ? "bg-emerald-400" : "bg-amber-400"}`} />
      {on ? "AI connected" : "Offline mode"}
    </span>
  );
}

function UserMenu() {
  const { user, signOut } = useAuth();
  const qc = useQueryClient();
  if (!user) return null;
  const label = user.displayName ?? user.email ?? "Student";
  return (
    <div className="flex shrink-0 items-center gap-2">
      {user.photoURL ? (
        <img
          src={user.photoURL}
          alt=""
          className="h-8 w-8 rounded-full"
          referrerPolicy="no-referrer"
        />
      ) : (
        <span className="grid h-8 w-8 place-items-center rounded-full bg-secondary text-sm font-semibold">
          {label[0]?.toUpperCase()}
        </span>
      )}
      <span className="hidden max-w-32 truncate text-sm xl:inline">{label}</span>
      <Button
        size="icon"
        variant="ghost"
        className="h-8 w-8"
        onClick={() => signOut().then(() => qc.clear())}
        aria-label="Sign out"
      >
        <LogOut />
      </Button>
    </div>
  );
}
