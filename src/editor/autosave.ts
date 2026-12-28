import type { NoteBody } from '../store/NoteStore';

export type SaveState = 'saved' | 'saving' | 'failed';

/**
 * Saves edits shortly after typing stops, one save at a time.
 * A failed save keeps its content and is tried again.
 */
export class Autosave {
  private pending = new Map<string, () => NoteBody>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;

  constructor(
    private save: (id: string, body: NoteBody) => Promise<void>,
    private onState: (state: SaveState) => void,
    private delay = 400,
    private retry = 3000,
  ) {}

  /** `body` is only built when the save runs, so typing stays cheap. */
  schedule(id: string, body: () => NoteBody) {
    this.pending.set(id, body);
    this.onState('saving');
    this.arm(this.delay);
  }

  /** Forgets unsaved edits of a note that is being deleted for good. */
  drop(id: string) {
    this.pending.delete(id);
  }

  /** Saves everything now. Resolves to false if something could not be saved. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    while (this.running) await this.running;
    if (!this.pending.size) return true;
    this.running = this.run();
    await this.running;
    return !this.pending.size;
  }

  private arm(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), ms);
  }

  private async run() {
    const batch = [...this.pending];
    this.pending.clear();
    let failed = false;
    for (const [id, body] of batch) {
      try {
        await this.save(id, body());
      } catch (error) {
        console.error('Save failed', error);
        failed = true;
        if (!this.pending.has(id)) this.pending.set(id, body);
      }
    }
    this.running = null;
    if (failed) {
      this.onState('failed');
      this.arm(this.retry);
    } else if (!this.pending.size) this.onState('saved');
  }
}
