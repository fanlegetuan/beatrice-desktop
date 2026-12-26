/**
 * [INPUT]:  What a form says now and what the server has, both as text.
 * [OUTPUT]: `AutoSave`: saves a moment after the last change. While one save runs only the latest text waits, so that a slow
 *           answer never covers a newer change. A save that failed is tried again with the next change.
 * [POS]:    `src/features/team/employees/`, no parts of the interface. Upstream: `employees/useAutoSave.ts`.
 */
import { signal } from "nsh";

export type AutoSaveStatus = "idle" | "saving" | "saved" | "error";

export class AutoSave {
  readonly status = signal<AutoSaveStatus>("idle");
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private waiting: string | null = null;
  private latest: string;
  private saved: string;
  private allowed = true;
  private open = true;

  constructor(
    saved: string,
    private readonly save: (text: string) => Promise<void>,
    private readonly delay = 650,
  ) {
    this.latest = saved;
    this.saved = saved;
  }

  /** The server has something else now. */
  onServer(text: string): void {
    this.saved = text;
  }

  /** The form changed. `allowed` is false while it cannot be saved, without a name for instance. */
  change(text: string, allowed: boolean): void {
    this.stop();
    this.latest = text;
    this.allowed = allowed;
    if (!allowed) {
      this.waiting = null;
      this.show("idle");
      return;
    }
    if (!this.running && text === this.saved) return;
    if (this.waiting !== null) this.waiting = text;
    this.show("saving");
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run(this.latest);
    }, this.delay);
  }

  /** Saves at once: a field was left, or the page. */
  flush(): void {
    this.stop();
    void this.run(this.latest);
  }

  /** The page is gone; what is not saved yet still is. */
  close(): void {
    this.flush();
    this.open = false;
  }

  private stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private show(status: AutoSaveStatus): void {
    if (this.open) this.status.set(status);
  }

  private async run(text: string): Promise<void> {
    if (!this.allowed) return;
    if (this.running) {
      this.waiting = text;
      return;
    }
    if (text === this.saved) return;
    this.running = true;
    this.show("saving");
    let done = false;
    try {
      await this.save(text);
      this.saved = text;
      done = true;
    } catch {
      this.show("error");
    } finally {
      this.running = false;
      const next = this.waiting;
      this.waiting = null;
      if (next !== null && next !== this.saved) void this.run(next);
      else if (done && this.allowed && text === this.latest) this.show("saved");
    }
  }
}
