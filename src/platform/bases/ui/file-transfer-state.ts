// G4/G5 bridge: byte progress never means server commit. The UI translates structured states/reasons.
import type { MediaRef, MediaScope } from '../service/media/protocol.ts';
export type FileTransferPhase = 'waiting' | 'transferring' | 'ready' | 'unsupported' | 'stopped' | 'error';
export interface FileTransferState extends MediaScope {
  /** Local UI attachment identity only; never included in a media request. */
  file?: string;
  slot: string;
  phase: FileTransferPhase;
  direction: 'upload' | 'download';
  doneBytes: number;
  totalBytes: number;
  reason?: string;
  errorCode?: string;
  limit?: number;
  retryable?: boolean;
  ref?: MediaRef;
  revokePending?: boolean;
}
export const transferIdentity = (
  state: Pick<FileTransferState, 'base' | 'row' | 'slot' | 'direction' | 'file'>,
): string =>
  JSON.stringify([
    state.base,
    state.row,
    state.slot,
    state.direction,
    state.direction === 'upload' ? (state.file ?? null) : null,
  ]);
export class FileTransferStates {
  readonly #states = new Map<string, FileTransferState>();
  readonly #listeners = new Set<() => void>();
  set(state: FileTransferState): void {
    this.#states.set(transferIdentity(state), structuredClone(state));
    for (const listener of [...this.#listeners]) listener();
  }
  get(
    key: Pick<FileTransferState, 'base' | 'row' | 'slot' | 'direction' | 'file'>,
  ): FileTransferState | null {
    const state = this.#states.get(transferIdentity(key));
    return state ? structuredClone(state) : null;
  }
  list(base: string): FileTransferState[] {
    return [...this.#states.values()].filter((s) => s.base === base).map((s) => structuredClone(s));
  }
  stop(base: string, revokePending: boolean): void {
    for (const [key, state] of this.#states)
      if (state.base === base)
        this.#states.set(key, {
          ...state,
          phase: 'stopped',
          reason: 'access',
          revokePending,
          ref: undefined,
        });
    for (const listener of [...this.#listeners]) listener();
  }
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}
