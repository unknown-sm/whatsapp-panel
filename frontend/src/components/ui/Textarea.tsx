import { forwardRef, type TextareaHTMLAttributes } from "react";

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, ...props }, ref) => {
    return (
      <textarea
        ref={ref}
        className={`w-full rounded-xl px-3.5 py-2.5 text-sm bg-[var(--bg-input)] text-ink border border-[var(--border-input)] transition-all duration-150 hover:border-[var(--border-strong)] focus:outline-none focus:border-[var(--accent)] focus:ring-[3px] focus:ring-[var(--accent-ring)] placeholder:text-[var(--text-4)] resize-none ${className || ""}`}
        {...props}
      />
    );
  }
);
Textarea.displayName = "Textarea";
