import { FREE, PLACES, pack, type Pixels, placeAt } from "../../shared/board";
import type { Order } from "../state/api";
import list from "./drawings.json";
// Part of the code, because not every website sends out a file with such an ending
import file from "./pixels.bin?url&inline";

/** The sample drawings, see scripts/samples.ts. They are only loaded where they are needed. */
export async function loadSamples(): Promise<Order[]> {
  const packed = Uint8Array.from(atob(file.slice(file.indexOf(",") + 1)), (c) => c.charCodeAt(0));
  const colors = new Uint8Array(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  if (colors.length !== PLACES) throw new Error("The samples are not complete.");
  return (list as { title: string; link?: string; x: number; y: number; width: number; height: number }[]).map(({ title, link = "", x, y, width, height }) => {
    const pixels: number[] = [];
    for (let v = y; v < y + height; v++)
      for (let u = x; u < x + width; u++) if (colors[placeAt(u, v)] !== FREE) pixels.push(pack(placeAt(u, v), colors[placeAt(u, v)]));
    return { title, link, pixels: Uint32Array.from(pixels) as Pixels };
  });
}
