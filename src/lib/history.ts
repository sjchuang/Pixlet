import { computed, signal } from '@preact/signals';

const LIMIT = 200;
const MERGE_WINDOW_MS = 1200;

/**
 * Undo history over immutable snapshots.
 *
 * Edits that share a `key` collapse into one step while they keep coming; a key starting with
 * `!` marks one pointer gesture, which stays a single step however long it takes.
 */
export class History<T> {
  private past = signal<T[]>([]);
  private future = signal<T[]>([]);
  private state;
  private lastKey: string | undefined;
  private lastAt = 0;
  readonly canUndo = computed(() => this.past.value.length > 0);
  readonly canRedo = computed(() => this.future.value.length > 0);

  constructor(initial: T) {
    this.state = signal(initial);
  }

  get value(): T {
    return this.state.value;
  }
  peek(): T {
    return this.state.peek();
  }

  commit(next: T, key?: string) {
    if (next === this.state.peek()) return;
    const now = Date.now();
    const merge = !!key && key === this.lastKey && (key.startsWith('!') || now - this.lastAt < MERGE_WINDOW_MS);
    if (!merge) this.past.value = [...this.past.peek().slice(-(LIMIT - 1)), this.state.peek()];
    this.future.value = [];
    this.state.value = next;
    this.lastKey = key;
    this.lastAt = now;
  }

  /** Changes state without adding an undo step, for data that is derived or loaded. */
  replace(next: T) {
    this.state.value = next;
  }

  reset(next: T) {
    this.past.value = [];
    this.future.value = [];
    this.lastKey = undefined;
    this.state.value = next;
  }

  undo() {
    const past = this.past.peek();
    if (!past.length) return;
    this.future.value = [this.state.peek(), ...this.future.peek()];
    this.state.value = past[past.length - 1];
    this.past.value = past.slice(0, -1);
    this.lastKey = undefined;
  }

  redo() {
    const [next, ...rest] = this.future.peek();
    if (next === undefined) return;
    this.past.value = [...this.past.peek(), this.state.peek()];
    this.state.value = next;
    this.future.value = rest;
    this.lastKey = undefined;
  }
}
