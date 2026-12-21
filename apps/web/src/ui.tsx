import { Button, type ButtonProps } from "react-aria-components";
import emblem from "./urakle.svg";

export function Mark({ size = 26 }: { size?: number }) {
  return <img src={emblem} width={size} height={size} alt="" />;
}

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
