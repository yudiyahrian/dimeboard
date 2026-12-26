import { count, dollars, PRICE } from "../shared/board";
import type { Env } from "./env";

export { BoardRoom } from "./room";

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (/^\/api(\/|$)|^\/board\.png$|^\/p\/\d+\.png$/.test(pathname)) return room(env).fetch(request);
    const page = /^\/(?:p\/(\d{1,9})|admin)?$/.exec(pathname);
    return page ? withPreview(request, env, page[1]) : env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

const room = (env: Env) => env.BOARD.get(env.BOARD.idFromName("board"));

/** Fills in what other sites show when somebody shares a link: for `/p/12` it is that drawing. */
async function withPreview(request: Request, env: Env, id?: string): Promise<Response> {
  const { origin } = new URL(request.url);
  const page = await env.ASSETS.fetch(new Request(new URL("/", origin), request));
  const plot = id ? await room(env).look(Number(id)) : null;
  const facts: Record<string, string> = { "og:url": `${origin}/${plot ? `p/${id}` : ""}`, "og:image": `${origin}/${plot ? `p/${id}` : "board"}.png` };
  if (plot) {
    facts["og:title"] = `${plot.title || "A drawing"} on Dimeboard`;
    const price = plot.paid === "house" ? "" : ` for ${dollars(plot.pixels * PRICE)}`;
    facts["og:description"] = `${count(plot.pixels, "pixel")}${price}, at ${plot.x}, ${plot.y}.`;
  }
  return new HTMLRewriter()
    .on("meta[property]", {
      element(meta) {
        const value = facts[meta.getAttribute("property") ?? ""];
        if (value) meta.setAttribute("content", value);
      },
    })
    .on("title", {
      element(title) {
        if (plot) title.setInnerContent(facts["og:title"]);
      },
    })
    .transform(page);
}
