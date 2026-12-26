import { COVERED } from "../shared/board";
import { PALETTE } from "../shared/palette";

/** What the free places and the covered pixels look like in a picture. */
const BOARD_COLOR = "#274a86";
const COVERED_COLOR = "#46639a";

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function chunk(type: string, data: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(data.length + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) bytes[4 + i] = type.charCodeAt(i);
  bytes.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < data.length + 8; i++) crc = CRC[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  view.setUint32(data.length + 8, (crc ^ 0xffffffff) >>> 0);
  return bytes;
}

/** Makes a PNG out of color numbers. */
export async function png(width: number, height: number, colors: Uint8Array): Promise<ArrayBuffer> {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 3, 0, 0, 0], 8); // Eight bits for the number of a color

  const palette = new Uint8Array(256 * 3);
  const setColor = (i: number, hex: string) => {
    for (let c = 0; c < 3; c++) palette[i * 3 + c] = parseInt(hex.slice(1 + c * 2, 3 + c * 2), 16);
  };
  PALETTE.forEach((hex, i) => setColor(i, hex || BOARD_COLOR));
  setColor(COVERED, COVERED_COLOR);

  const lines = new Uint8Array((width + 1) * height); // Every line starts with a zero: no filter
  for (let y = 0; y < height; y++) lines.set(colors.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  const packed = await new Response(new Blob([lines]).stream().pipeThrough(new CompressionStream("deflate"))).bytes();

  const signature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
  return new Blob([signature, chunk("IHDR", header), chunk("PLTE", palette), chunk("IDAT", packed), chunk("IEND", new Uint8Array())]).arrayBuffer();
}
