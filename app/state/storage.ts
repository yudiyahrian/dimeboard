/** Remembers things in this browser. Some browsers forbid that, and then the page forgets them when it is closed. */
const memory = new Map<string, string>();

export function recall(name: string): string | null {
  try {
    return localStorage.getItem(`dimeboard ${name}`);
  } catch {
    return memory.get(name) ?? null;
  }
}

export function remember(name: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(`dimeboard ${name}`);
    else localStorage.setItem(`dimeboard ${name}`, value);
  } catch {
    if (value === null) memory.delete(name);
    else memory.set(name, value);
  }
}

/** The secret that makes this browser the owner of what it buys. */
export function myKey(): string {
  let key = recall("key");
  if (!key || !/^[\w-]{43}$/.test(key)) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    key = btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
    remember("key", key);
  }
  return key;
}
