import type { Plot } from "../../shared/board";

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
const date = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });

export function ago(at: number, now = Date.now()): string {
  const seconds = Math.max(0, (now - at) / 1000);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return relative.format(-Math.floor(seconds / 60), "minute");
  if (seconds < 86_400) return relative.format(-Math.floor(seconds / 3600), "hour");
  return relative.format(-Math.floor(seconds / 86_400), "day");
}

export const when = (at: number) => date.format(at);
export const nameOf = (plot: Plot) => plot.title || "Untitled drawing";
/** A link as people say it: without the protocol and without a slash at the end. */
export const short = (link: string) => link.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
