import { type HTMLAttributes, type ReactNode } from "react";

type BadgeVariant = "default" | "brand" | "success" | "warning" | "danger" | "info";

interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  children: ReactNode;
}

const variants: Record<BadgeVariant, string> = {
  default: "bg-atlas-muted text-ink-2 border border-border",
  brand: "bg-brand-soft text-brand-text",
  success: "bg-[var(--success-muted)] text-[var(--success-text)]",
  warning: "bg-[var(--warning-muted)] text-[var(--warning-text)]",
  danger: "bg-[var(--danger-muted)] text-[var(--danger-text)]",
  info: "bg-[var(--info-muted)] text-[var(--info-text)]",
};

export function Badge({ variant = "default", children, className, ...props }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${variants[variant]} ${className || ""}`}
      {...props}
    >
      {children}
    </span>
  );
}
