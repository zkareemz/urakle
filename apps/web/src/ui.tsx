import { CircleAlert, ShieldOff, X } from "lucide-react";
import { Button, type ButtonProps } from "react-aria-components";

export function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle className="fill-accent" cx="16" cy="16" r="16" />
      <circle className="fill-surface" fillOpacity="0.4" cx="12.6" cy="16" r="7.6" />
      <circle className="fill-surface" fillOpacity="0.62" cx="21.4" cy="16" r="5.4" />
    </svg>
  );
}

export const panelSpace = "pl-(--sidebar-space) pr-(--limits-space)";

export const field = "flex min-h-10 w-full items-center gap-2.5 rounded-xl bg-soft px-3 text-sm focus-within:outline-2 focus-within:outline-accent";

const variants = {
  danger: "h-10 bg-danger px-4 text-surface data-hovered:opacity-90",
  primary: "h-10 bg-accent px-4 font-semibold text-on-accent data-hovered:opacity-90",
  secondary: "h-10 bg-soft px-4 text-ink data-hovered:bg-lift",
  quiet: "h-10 px-3 text-muted data-hovered:text-ink",
  icon: "size-8 text-faint data-hovered:bg-soft data-hovered:text-ink",
  round: "size-9 rounded-full! bg-lift text-ink data-hovered:opacity-85",
  send: "size-9 rounded-full! bg-accent text-on-accent data-hovered:opacity-90",
};

type ActionButtonProps = Omit<ButtonProps, "className"> & {
  variant?: keyof typeof variants;
  className?: string;
};

export function ActionButton({ variant = "primary", className = "", ...props }: ActionButtonProps) {
  return (
    <Button
      {...props}
      className={`inline-flex shrink-0 items-center justify-center gap-2 rounded-xl text-sm font-medium transition data-pressed:scale-[.98] data-disabled:opacity-45 ${variants[variant]} ${className}`}
    />
  );
}

type NoticeProps = { message: string; className?: string; onDismiss(): void };

export function Notice({ message, className = "", onDismiss }: NoticeProps) {
  return (
    <div
      role="alert"
      className={`enter flex max-h-[30dvh] items-center gap-3 overflow-y-auto rounded-xl bg-danger-soft py-2 pr-2 pl-4 text-sm text-danger ${className}`}
    >
      <CircleAlert size={16} />
      <span className="flex-1 wrap-anywhere">{message}</span>
      <ActionButton variant="icon" className="text-danger!" aria-label="Dismiss" onPress={onDismiss}>
        <X size={16} />
      </ActionButton>
    </div>
  );
}

export function NoApprovalNote() {
  return (
    <span className="flex items-center gap-2 text-[13.5px] text-faint">
      <ShieldOff size={16} strokeWidth={1.75} />Runs commands and edits files without asking
    </span>
  );
}

export function RunStatus({ running }: { running: boolean }) {
  return <span role="status" className="sr-only">{running ? "Running" : "Idle"}</span>;
}

export function RunningDot({ label = "Running" }: { label?: string }) {
  return (
    <span title={label || undefined} className="grid size-2 shrink-0 place-items-center">
      <span className="size-2 rounded-full bg-accent motion-safe:animate-pulse" />
      {label && <span className="sr-only">{label}</span>}
    </span>
  );
}
