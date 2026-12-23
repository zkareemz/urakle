import type { ReactNode } from "react";
import { ShieldOff } from "lucide-react";
import { Button, type ButtonProps } from "react-aria-components";

export function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="4 4 32 32" aria-hidden="true">
      <path className="fill-ink" d="M8 10.5 14 8v12.5a6 6 0 0 0 12 0V10l6-2.5v13a12 12 0 0 1-24 0Z" />
      <path className="fill-accent" d="M20 6c.8 4.1 1.9 5.4 5.5 6.5-3.6 1.1-4.7 2.4-5.5 6.5-.8-4.1-1.9-5.4-5.5-6.5C18.1 11.4 19.2 10.1 20 6Z" />
    </svg>
  );
}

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

export function Unfold({ id, open, children }: { id: string; open: boolean; children: ReactNode }) {
  return (
    <div
      id={id}
      inert={!open}
      className={`grid transition-[grid-template-rows,opacity] duration-200 ease-snappy ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr] opacity-0"}`}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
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
