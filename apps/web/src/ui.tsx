import { Button, type ButtonProps } from "react-aria-components";

export function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 32 32" className="text-accent" fill="currentColor">
      <path d="M2 5.5 9 2v14a7 7 0 1 0 14 0V5.5L30 2v14a14 14 0 1 1-28 0Z" />
      <path d="M12.5 5.5 19.5 2v14a3.5 3.5 0 1 1-7 0Z" />
    </svg>
  );
}

const variants = {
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
