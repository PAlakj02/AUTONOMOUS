import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, Printer } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api, type PrintSource } from "@/lib/api";
import { printPdf, reservePrintTab } from "@/lib/print";

/**
 * Print entry point shared by designs and papers. Printing goes through the
 * device's own print window, which lists every printer the laptop, tablet or
 * phone already uses (Wi-Fi, USB, Bluetooth, AirPrint, Mopria). Copies, colour,
 * double-sided and "Save as PDF" are all chosen there.
 */
export function PrintDialog({
  open,
  onOpenChange,
  sourceType,
  sourceId,
  title,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sourceType: PrintSource;
  sourceId: string;
  title: string;
}) {
  const qc = useQueryClient();

  const print = useMutation({
    mutationFn: async (tab: Window | null) => {
      try {
        const { url } = await api.preparePrint(sourceType, sourceId);
        return await printPdf(url, tab);
      } catch (e) {
        tab?.close();
        throw e;
      }
    },
    onSuccess: (how) => {
      toast.success(
        how === "tab"
          ? "Your document opened in a new tab — tap Share / Print there."
          : "Choose your printer in the print window.",
      );
      qc.invalidateQueries({ queryKey: ["print-jobs"] });
      onOpenChange(false);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass-panel border-border sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display">
            <Printer className="h-5 w-5 text-cyan" /> Print
          </DialogTitle>
          <DialogDescription className="truncate">{title}</DialogDescription>
        </DialogHeader>

        <p className="rounded-lg border border-border bg-secondary/30 p-3 text-xs leading-relaxed text-muted-foreground">
          Your device's print window opens next. Pick your printer there — Wi-Fi, USB or Bluetooth
          all work — and set copies, colour or double-sided. Choose <b>Save as PDF</b> to keep a
          copy instead.
        </p>

        <DialogFooter className="gap-2">
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            // reservePrintTab must run synchronously in the click (pop-up blockers).
            onClick={() => print.mutate(reservePrintTab())}
            disabled={print.isPending}
            className="bg-[image:var(--gradient-brand)]"
          >
            {print.isPending ? <Loader2 className="animate-spin" /> : <Printer />} Print
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
