import { cn } from "@/lib/utils";
import type { ConnectionStatus } from "@/services/types";

export const STATUS_META: Record<ConnectionStatus, { label: string; dot: string; text: string; pulse: boolean }> = {
  connected: { label: "Connected", dot: "bg-success", text: "text-success", pulse: false },
  disconnected: { label: "Disconnected", dot: "bg-idle", text: "text-muted-foreground", pulse: false },
  connecting: { label: "Connecting", dot: "bg-warning", text: "text-warning", pulse: true },
  reconnecting: { label: "Reconnecting", dot: "bg-warning", text: "text-warning", pulse: true },
  error: { label: "Error", dot: "bg-destructive", text: "text-destructive", pulse: false },
};

export function StatusDot({ status, className }: { status: ConnectionStatus; className?: string }) {
  const meta = STATUS_META[status];
  return (
    <span
      aria-hidden="true"
      className={cn("inline-block size-2 shrink-0 rounded-full", meta.dot, meta.pulse && "animate-pulse", className)}
    />
  );
}

export function StatusLabel({ status, className }: { status: ConnectionStatus; className?: string }) {
  const meta = STATUS_META[status];
  return (
    <span className={cn("inline-flex items-center gap-2 font-medium", meta.text, className)} role="status">
      <StatusDot status={status} />
      {meta.label}
    </span>
  );
}
