import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { FileText, Laptop, Loader2, Palette, Printer } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { AutoPrintToggle } from "@/components/studio/AutoPrint";
import { Button } from "@/components/ui/button";
import { api, type PrintJob } from "@/lib/api";
import { printTestPage } from "@/lib/print";

export const Route = createFileRoute("/studio/print")({
  component: PrintPage,
});

const SOURCE_LABEL: Record<PrintJob["source_type"], string> = {
  design: "Design",
  paper: "Question paper",
  answer_key: "Answer key",
};

function PrintPage() {
  const [testing, setTesting] = useState(false);
  const jobs = useQuery({ queryKey: ["print-jobs"], queryFn: api.listPrintJobs });

  const testPage = async () => {
    setTesting(true);
    try {
      await printTestPage();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <section className="glass-panel min-w-0 rounded-2xl p-5 sm:p-6">
        <h1 className="font-display text-xl font-semibold">Print history</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Everything you've sent to a printer from this browser.
        </p>

        {jobs.isLoading && <Loader2 className="mt-8 h-5 w-5 animate-spin text-cyan" />}
        {jobs.data?.length === 0 && (
          <p className="mt-8 rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
            Nothing here yet. Confirm a design or generate a mock paper, then hit Print.
          </p>
        )}

        <ul className="mt-5 space-y-2">
          {jobs.data?.map((j) => (
            <li
              key={j.id}
              className="flex items-center gap-3 rounded-xl border border-border bg-secondary/25 p-3"
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-border bg-secondary/50">
                {j.source_type === "design" ? (
                  <Palette className="h-4 w-4 text-cyan" />
                ) : (
                  <FileText className="h-4 w-4 text-cyan" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{j.title}</p>
                <p className="text-xs text-muted-foreground">
                  {SOURCE_LABEL[j.source_type]} ·{" "}
                  {new Date(j.created_at).toLocaleString([], {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <aside>
        <section className="glass-panel rounded-2xl p-5">
          <h2 className="flex items-center gap-2 font-display text-sm font-semibold">
            <Laptop className="h-4 w-4 text-cyan" /> Your printer
          </h2>
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
            Prints go through your device's own print window, so any printer your laptop, tablet or
            phone is connected to works — Wi-Fi, USB, Bluetooth or AirPrint. No setup needed here.
          </p>
          <Button
            variant="outline"
            size="sm"
            className="mt-4 w-full"
            onClick={testPage}
            disabled={testing}
          >
            {testing ? <Loader2 className="animate-spin" /> : <Printer />} Print a test page
          </Button>
          <AutoPrintToggle className="mt-4" />
          <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
            For a hands-free demo, open Chrome with <code>--kiosk-printing</code>: prints then go
            straight to the computer's default printer with no print window.
          </p>
        </section>
      </aside>
    </div>
  );
}
