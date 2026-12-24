type PendingBatch<T> = {
  items: T[];
  timer: ReturnType<typeof setTimeout> | null;
  firstPushedAt: number;
};

/**
 * Agrupa ráfagas por conversación. Cada mensaje nuevo reinicia la espera (con
 * tope máximo opcional para evitar demoras infinitas) y el handler recibe una
 * única tanda cuando el cliente deja de escribir.
 * Además serializa las ejecuciones por conversación para evitar respuestas duplicadas.
 */
export class MessageBatcher<T> {
  private batches = new Map<string, PendingBatch<T>>();
  private inFlight = new Set<string>();

  constructor(
    private readonly waitMs: number,
    private readonly flush: (key: string, items: T[]) => Promise<void>,
  ) {}

  hasPending(key: string): boolean {
    return this.batches.has(key) || this.inFlight.has(key);
  }

  cancel(key: string): boolean {
    const pending = this.batches.get(key);
    if (!pending) return false;
    if (pending.timer) {
      clearTimeout(pending.timer);
    }
    this.batches.delete(key);
    return true;
  }

  private runFlush(key: string, items: T[]): void {
    this.inFlight.add(key);
    this.flush(key, items)
      .catch((error) => {
        console.error(`[BOT] Error procesando tanda de ${key}:`, error);
      })
      .finally(() => {
        this.inFlight.delete(key);
        const waiting = this.batches.get(key);
        if (waiting && waiting.timer === null) {
          this.batches.delete(key);
          this.runFlush(key, waiting.items);
        }
      });
  }

  push(key: string, item: T, options?: { waitMs?: number; maxWaitMs?: number }): void {
    const now = Date.now();
    const pending = this.batches.get(key);
    if (pending?.timer) {
      clearTimeout(pending.timer);
    }

    const items = pending?.items || [];
    items.push(item);
    const firstPushedAt = pending?.firstPushedAt ?? now;

    const baseWait = Math.max(0, options?.waitMs ?? this.waitMs);
    const delayMs =
      typeof options?.maxWaitMs === "number" && options.maxWaitMs > 0
        ? Math.min(baseWait, Math.max(0, options.maxWaitMs - (now - firstPushedAt)))
        : baseWait;

    const timer = setTimeout(() => {
      const current = this.batches.get(key);
      if (!current) return;
      if (this.inFlight.has(key)) {
        current.timer = null;
        return;
      }
      this.batches.delete(key);
      this.runFlush(key, current.items);
    }, delayMs);
    this.batches.set(key, { items, timer, firstPushedAt });
  }
}
