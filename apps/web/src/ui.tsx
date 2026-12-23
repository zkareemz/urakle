import { Button, type ButtonProps } from "react-aria-components";
import emblem from "./urakle.svg";

export function Mark({ size = 26 }: { size?: number }) {
  return <img src={emblem} width={size} height={size} alt="" />;
}

export const field = "flex h-11 w-full items-center gap-2.5 rounded-xl border border-outline bg-surface px-3 text-sm shadow-xs focus-within:border-accent";

const variants = {
  danger: "bg-rose-700 text-white data-hovered:bg-rose-800 shadow-xs px-4 h-10",
  primary: "bg-ink text-surface data-hovered:opacity-85 shadow-xs px-4 h-10",
  secondary: "bg-surface text-ink border border-outline data-hovered:bg-soft shadow-xs px-4 h-10",
  icon: "size-8 text-muted data-hovered:bg-hover data-hovered:text-ink",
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

export function RunStatus({ running }: { running: boolean }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-soft px-2 py-1 text-xs font-medium text-muted sm:px-3" role="status">
      <span className={`size-1.5 rounded-full ${running ? "bg-accent" : "bg-muted"}`} />
      {running ? "Running" : "Idle"}
    </span>
  );
}
