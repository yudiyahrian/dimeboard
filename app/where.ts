import { HOME } from "../shared/board";

/** What the server has written into the page, see worker/index.ts. */
const fact = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content ?? "";

const server = fact("server") || location.origin;
const site = fact("site");

/** Where orders go and where news come from, also when another website shows this page. */
export const SERVER = server + HOME;

/**
 * The website that has the arcade, if this page is not a part of it. On the server's own address, somebody can look around
 * and has a few coins as well, but browsers keep the coins of the website for that website alone.
 */
export const ELSEWHERE = site && location.origin === server ? site : "";

export const ARCADE = `${ELSEWHERE}/arcade`;
