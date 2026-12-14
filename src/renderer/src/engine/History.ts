// Undo / redo stack shared by document edits and texture (paint) edits.
import type { ProjectDoc } from '../core/types';

export interface HistoryEntry {
  label: string;
  /** Approximate bytes held by this entry (for the memory budget). */
  bytes: number;
  undo(): void;
  redo(): void;
  dispose?(): void;
  /** Documents referenced by this entry (keeps GPU resources alive). */
  docs?: ProjectDoc[];
  coalesceKey?: string;
  time?: number;
}

type Listener = () => void;

export class History {
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  maxSteps = 60;
  maxBytes = 1024 * 1024 * 1024;
  private listeners = new Set<Listener>();
  onTrim: (() => void) | null = null;
  private busy = false;

  subscribe(l: Listener) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  private emit() {
    this.listeners.forEach((l) => l());
  }

  get canUndo() {
    return this.undoStack.length > 0;
  }
  get canRedo() {
    return this.redoStack.length > 0;
  }
  get undoLabel() {
    return this.undoStack[this.undoStack.length - 1]?.label ?? null;
  }
  get redoLabel() {
    return this.redoStack[this.redoStack.length - 1]?.label ?? null;
  }
  get entries() {
    return { undo: this.undoStack.map((e) => e.label), redo: this.redoStack.map((e) => e.label).reverse() };
  }
  get isApplying() {
    return this.busy;
  }

  push(entry: HistoryEntry) {
    entry.time = performance.now();
    const last = this.undoStack[this.undoStack.length - 1];
    if (entry.coalesceKey && last && last.coalesceKey === entry.coalesceKey && entry.time - (last.time ?? 0) < 1500 && last.docs && entry.docs) {
      // Merge consecutive edits of the same property (e.g. slider drags) into a single step.
      const before = last.docs[0];
      const after = entry.docs[1];
      last.docs = [before, after];
      const mergedRedo = entry.redo;
      last.redo = mergedRedo;
      last.time = entry.time;
      this.clearRedo();
      this.emit();
      return;
    }
    this.undoStack.push(entry);
    this.clearRedo();
    this.trim();
    this.emit();
  }

  /** Replaces the resulting document of the most recent entry (used to finalise a multi-step action). */
  amendLast(label: string, afterDoc: ProjectDoc) {
    const e = this.undoStack[this.undoStack.length - 1];
    if (e && e.label === label && e.docs) e.docs = [e.docs[0], afterDoc];
  }

  clearRedo() {
    for (const e of this.redoStack) e.dispose?.();
    this.redoStack = [];
  }

  private trim() {
    let total = this.undoStack.reduce((a, e) => a + e.bytes, 0);
    let trimmed = false;
    while (this.undoStack.length > 1 && (this.undoStack.length > this.maxSteps || total > this.maxBytes)) {
      const e = this.undoStack.shift()!;
      total -= e.bytes;
      e.dispose?.();
      trimmed = true;
    }
    if (trimmed) this.onTrim?.();
  }

  undo() {
    const e = this.undoStack.pop();
    if (!e) return;
    this.busy = true;
    try {
      e.undo();
    } finally {
      this.busy = false;
    }
    this.redoStack.push(e);
    this.emit();
  }

  redo() {
    const e = this.redoStack.pop();
    if (!e) return;
    this.busy = true;
    try {
      e.redo();
    } finally {
      this.busy = false;
    }
    this.undoStack.push(e);
    this.emit();
  }

  clear() {
    for (const e of this.undoStack) e.dispose?.();
    this.undoStack = [];
    this.clearRedo();
    this.emit();
    this.onTrim?.();
  }

  /** All documents referenced by any entry. */
  referencedDocs(): ProjectDoc[] {
    const out: ProjectDoc[] = [];
    for (const e of [...this.undoStack, ...this.redoStack]) if (e.docs) out.push(...e.docs);
    return out;
  }

  totalBytes() {
    return [...this.undoStack, ...this.redoStack].reduce((a, e) => a + e.bytes, 0);
  }
}

export const history = new History();
