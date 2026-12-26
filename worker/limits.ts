import { Refusal } from "../shared/order";

/** Counts what everybody does within a minute. This lives in memory: a restart forgives everybody. */
export class Limits {
  private minute = 0;
  private readonly counts = new Map<string, number>();

  /** Refuses if somebody has already done this too often. */
  check(what: string, who: string, most: number) {
    const minute = Math.floor(Date.now() / 60_000);
    if (minute !== this.minute) {
      this.minute = minute;
      this.counts.clear();
    }
    if ((this.counts.get(`${what} ${who}`) ?? 0) >= most)
      throw new Refusal(429, "too_fast", "That was a lot in one minute. Wait a moment and try again.");
  }

  add(what: string, who: string) {
    const key = `${what} ${who}`;
    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
  }

  take(what: string, who: string, most: number) {
    this.check(what, who, most);
    this.add(what, who);
  }
}

/** The network a request comes from. With IPv6, one person has a whole block of addresses. */
export function networkOf(request: Request): string {
  const ip = request.headers.get("CF-Connecting-IP") ?? "local";
  return ip.includes(":") ? expand(ip).slice(0, 4).join(":") : ip;
}

function expand(ip: string): string[] {
  const [head, tail] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  if (tail === undefined) return left;
  return [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
}
