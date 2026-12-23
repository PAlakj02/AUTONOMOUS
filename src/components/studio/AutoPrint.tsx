import { useSyncExternalStore } from "react";
import { toast } from "sonner";

import { Switch } from "@/components/ui/switch";
import { api, type PrintSource } from "@/lib/api";
import { needsNewTab, printPdf } from "@/lib/print";

// "Auto-print when ready": a per-browser setting. When it's on, a paper prints
// as soon as it finishes generating and a design prints as soon as it's
// confirmed — no Print button. Opened in Chrome with --kiosk-printing, the page
// goes straight to the default printer with no print window at all.

const KEY = "aec:auto-print";
const listeners = new Set<() => void>();

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function setAutoPrint(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    /* storage blocked — setting just won't persist */
  }
  listeners.forEach((l) => l());
}

export function useAutoPrint(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    read,
    () => false,
  );
}

/**
 * Prints without a click when auto-print is on. Phones, tablets and Safari
 * can't print without the student tapping, so there it only shows a reminder.
 * Returns true if printing started.
 */
export async function autoPrint(source: PrintSource, id: string): Promise<boolean> {
  if (!read()) return false;
  if (needsNewTab()) {
    toast.info("Ready — tap Print. This device needs a tap to print.");
    return false;
  }
  try {
    const { url } = await api.preparePrint(source, id);
    await printPdf(url, null);
    toast.success("Sent to your printer.");
    return true;
  } catch (e) {
    toast.error(`Auto-print failed: ${(e as Error).message}`);
    return false;
  }
}

export function AutoPrintToggle({ className = "" }: { className?: string }) {
  const on = useAutoPrint();
  return (
    <label
      className={`flex cursor-pointer items-start gap-3 rounded-lg border border-border bg-secondary/25 p-3 ${className}`}
    >
      <Switch checked={on} onCheckedChange={setAutoPrint} className="mt-0.5" />
      <span className="text-xs leading-relaxed">
        <span className="block text-sm font-medium">Auto-print when ready</span>
        <span className="text-muted-foreground">
          Papers print as soon as they're generated, designs as soon as you confirm them.
        </span>
      </span>
    </label>
  );
}
