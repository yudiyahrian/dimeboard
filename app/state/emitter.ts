import { useSyncExternalStore } from "react";

/** Something that changes, and that parts of the page can follow. */
export class Emitter {
  private version = 0;
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  readonly getVersion = () => this.version;

  protected emit() {
    this.version++;
    for (const listener of this.listeners) listener();
  }
}

/** Renders again whenever one of these changes. */
export function useChanges(...emitters: Emitter[]) {
  for (const emitter of emitters) useSyncExternalStore(emitter.subscribe, emitter.getVersion);
}
