import { coinsFor, count, HOME, type Plot } from "../shared/board";
import type { Env } from "./env";
import { mayAsk } from "./sharing";

export { BoardRoom } from "./room";

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname, hostname, origin } = new URL(request.url);
    // Whoever only knows the address of the server is better off on the website, because the coins are there
    if (pathname === "/") return Response.redirect((hostname === "localhost" ? origin : env.SITE) + HOME, 302);
    if (!pathname.startsWith(HOME)) return env.ASSETS.fetch(request);
    const path = pathname.slice(HOME.length);
    if (/^\/api(\/|$)/.test(path)) return request.method === "OPTIONS" ? mayAsk() : room(env).fetch(request);
    if (/^\/(board|p\/\d+)\.png$/.test(path)) return room(env).fetch(request);
    const page = /^(?:\/|\/p\/(\d{1,9})|(\/admin))?$/.exec(path);
    return page ? sendPage(request, env, page[1], Boolean(page[2])) : env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

const room = (env: Env) => env.BOARD.get(env.BOARD.idFromName("board"));

/**
 * The page, with a few facts that only the server knows. The first one is its own address: another website can pass this
 * page on to its visitors, but it passes on neither WebSockets nor who is asking. So the page talks straight to the server.
 * The others are for links to the page. For `/p/12`, they show that drawing.
 */
async function sendPage(request: Request, env: Env, id: string | undefined, isPrivate: boolean): Promise<Response> {
  const { origin } = new URL(request.url);
  // Without the headers of the visitor, who may already have the same file with other facts in it
  const file = await env.ASSETS.fetch(new URL("/", origin), { method: request.method });
  const plot = id ? await room(env).look(Number(id)) : null;
  const path = `${HOME}${plot ? `/p/${plot.id}` : ""}`;
  const facts: Record<string, string> = {
    server: origin,
    site: env.SITE,
    "og:url": env.SITE + path,
    "og:image": `${origin}${plot ? path : `${HOME}/board`}.png`,
    ...(plot && { "og:title": `${plot.title || "A drawing"} on Dimeboard`, "og:description": describe(plot) }),
  };

  const page = new Response(file.body, file);
  page.headers.delete("ETag");
  // Otherwise, Cloudflare adds a script that counts visitors to pages on your own domain, and the policy below blocks it
  page.headers.set("Cache-Control", "public, max-age=0, must-revalidate, no-transform");
  page.headers.set("Content-Security-Policy", policy(origin));
  if (isPrivate) page.headers.set("X-Robots-Tag", "noindex");
  return new HTMLRewriter()
    .on("meta", {
      element(meta) {
        const value = facts[meta.getAttribute("name") ?? meta.getAttribute("property") ?? ""];
        if (value) meta.setAttribute("content", value);
      },
    })
    .on("link[rel=canonical]", {
      element(link) {
        link.setAttribute("href", facts["og:url"]);
      },
    })
    .on("title", {
      element(title) {
        if (plot) title.setInnerContent(facts["og:title"]);
      },
    })
    .transform(page);
}

function describe({ pixels, paid, x, y }: Plot): string {
  const price = paid === "coins" ? ` for ${count(coinsFor(pixels), "coin")}` : "";
  return `${count(pixels, "pixel")}${price}, at ${x}, ${y}.`;
}

/** What the page may load, and from where. */
const policy = (server: string) =>
  [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src ${server} ${server.replace(/^http/, "ws")}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
