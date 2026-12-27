import React, { useState } from "react";
import { toast } from "sonner";
import { Bug, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const SUPPORT_EMAIL = "support@ironrabbitapps.com";

/**
 * Report a Glitch — prepares a support email with the selected hierarchy
 * item's permanent ID and ancestry. The user reviews and sends it themselves.
 */
export default function HierarchyGlitchReportDialog({
  context,
  onClose,
  isDark,
}) {
  const [description, setDescription] = useState("");

  const close = () => {
    setDescription("");
    onClose?.();
  };

  const sendReport = () => {
    if (!context) return;

    const pathText = Array.isArray(context.path)
      ? context.path.map((item) => {
          const label = item?.display_label || item?.type || "Hierarchy item";
          return `- ${label}: ${item?.name || "(unnamed)"} [ID: ${item?.id || "unknown"}]`;
        }).join("\n")
      : "Hierarchy path unavailable";

    const body = [
      "Iron Rabbit Apps — Report a Glitch",
      "",
      `Affected item: ${context.item_name || "(unnamed)"}`,
      `Item type: ${context.item_type || "unknown"}`,
      `Permanent item ID: ${context.item_id || "unknown"}`,
      `Affected element ID: ${context.element_id || `hierarchy-report-glitch-${context.item_id || "unknown"}`}`,
      `Parent ID: ${context.parent_id || "none"}`,
      "",
      "Hierarchy path:",
      pathText,
      "",
      "What happened?",
      description.trim() || "(Please describe the issue.)",
    ].join("\n");

    const subject = `Iron Rabbit glitch report — ${context.item_name || context.item_id || "Hierarchy item"}`;
    window.location.href = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    toast.success("Opening your email app with the report details...");
    close();
  };

  return (
    <Dialog open={!!context} onOpenChange={(open) => !open && close()}>
      <DialogContent
        className={`max-w-lg ${isDark ? "bg-[#0B1221] border-white/10 text-white" : "bg-white border-gray-200 text-gray-900"}`}
        data-testid="hierarchy-glitch-report-dialog"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bug className="h-5 w-5 text-amber-500" />
            Report a Glitch
          </DialogTitle>
          <DialogDescription className={isDark ? "text-slate-400" : "text-gray-600"}>
            Review the hierarchy details, then describe what went wrong. Nothing is sent until you send the email.
          </DialogDescription>
        </DialogHeader>

        {context && (
          <div
            className={`max-h-48 overflow-y-auto rounded-md border p-3 text-sm ${isDark ? "border-white/10 bg-white/[0.03]" : "border-gray-200 bg-gray-50"}`}
            data-testid="hierarchy-glitch-context"
          >
            <div className="font-medium">
              {context.item_name || "Unnamed hierarchy item"}
            </div>
            <div className={isDark ? "text-slate-400" : "text-gray-600"}>
              {context.item_type || "Unknown type"} · Permanent ID: {context.item_id}
              <div>Affected element ID: <code>{context.element_id || `hierarchy-report-glitch-${context.item_id || "unknown"}`}</code></div>
            </div>
            <div className="mt-2 font-medium">Hierarchy path</div>
            <ol className="mt-1 list-decimal space-y-1 pl-5">
              {(context.path || []).map((item) => (
                <li key={item.id}>
                  <span>{item.display_label || item.type || "Item"}: {item.name}</span>
                  <span className={`ml-1 text-xs ${isDark ? "text-slate-500" : "text-gray-500"}`}>
                    ({item.id})
                  </span>
                </li>
              ))}
            </ol>
          </div>
        )}

        <div className="space-y-2">
          <label
            htmlFor="hierarchy-glitch-description"
            className="text-sm font-medium"
          >
            What happened?
          </label>
          <textarea
            id="hierarchy-glitch-description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={4}
            placeholder="Describe what you tapped and what you expected to happen..."
            className={`w-full resize-y rounded-md border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-500 ${isDark ? "border-white/15 bg-[#070D18] text-white placeholder:text-slate-500" : "border-gray-300 bg-white text-gray-900 placeholder:text-gray-400"}`}
            data-testid="hierarchy-glitch-description"
          />
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={close} data-testid="hierarchy-glitch-cancel">
            Cancel
          </Button>
          <Button onClick={sendReport} data-testid="hierarchy-glitch-email">
            <Mail className="mr-2 h-4 w-4" />
            Review in Email App
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
