// Buba's file viewer offered to every module without importing it (modules do not depend on each other): the
// asset module provides it at load, a base's row page shows its files in it, above its own window (review 3,
// P-9). Absent (the asset module is off) — `quickLook` says so and the caller opens the file its own way.
import type { App } from 'obsidian';

/** Shows `paths[index]` in the viewer, arrows through `paths`; `false` — this file is not for the viewer. */
export type QuickLook = (app: App, paths: readonly string[], index: number) => boolean;

let provided: QuickLook | null = null;

/** The asset module provides its viewer; the returned function withdraws it (plugin unload). */
export function provideQuickLook(look: QuickLook): () => void {
  provided = look;
  return () => {
    if (provided === look) provided = null;
  };
}

/** Opens the viewer if there is one and it takes the file; `false` otherwise. */
export function quickLook(app: App, paths: readonly string[], index: number): boolean {
  return provided ? provided(app, paths, index) : false;
}
