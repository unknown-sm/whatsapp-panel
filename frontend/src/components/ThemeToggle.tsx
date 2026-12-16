import { useState, useRef, useEffect } from "react";
import { Sun, Moon, Monitor } from "lucide-react";
import { useThemeStore } from "../store/themeStore";

interface ThemeToggleProps {
  fullWidth?: boolean;
}

export default function ThemeToggle({ fullWidth = false }: ThemeToggleProps) {
  const { mode, resolvedMode, setMode } = useThemeStore();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClick(evt: MouseEvent) {
      if (ref.current && !ref.current.contains(evt.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  if (fullWidth) {
    const isDark = resolvedMode === "dark";
    return (
      <button
        type="button"
        onClick={() => setMode(isDark ? "light" : "dark")}
        className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-ink-2 hover:bg-[var(--bg-hover)] hover:text-ink transition-colors"
        aria-label="Cambiar tema"
      >
        {isDark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
        <span>{isDark ? "Modo claro" : "Modo oscuro"}</span>
      </button>
    );
  }

  const options = [
    { key: "light", label: "Claro", Icon: Sun },
    { key: "dark", label: "Oscuro", Icon: Moon },
    { key: "system", label: "Sistema", Icon: Monitor },
  ] as const;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-9 h-9 flex items-center justify-center rounded-xl bg-[var(--bg-surface)] text-ink border border-border hover:border-[var(--border-strong)] transition-colors"
        aria-label="Cambiar tema"
      >
        {mode === "light" ? <Sun className="h-4 w-4" /> : mode === "dark" ? <Moon className="h-4 w-4" /> : <Monitor className="h-4 w-4" />}
      </button>
      {open && (
        <div className="absolute right-0 mt-2 w-40 rounded-2xl bg-[var(--bg-surface)] border border-border shadow-lg overflow-hidden z-50">
          {options.map(({ key, label, Icon }) => (
            <button
              key={key}
              type="button"
              onClick={() => { setMode(key as any); setOpen(false); }}
              className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium transition-colors ${mode === key ? "bg-[var(--accent-soft)] text-[var(--accent-text)]" : "text-ink hover:bg-[var(--bg-hover)]"}`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
