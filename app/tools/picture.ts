import { FREE } from "../../shared/board";
import { nearestColor, RGB } from "../../shared/palette";

export interface Picture {
  width: number;
  height: number;
  colors: Uint8Array;
}

export interface Source {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface Options {
  width: number;
  /** Mixes colors that the palette does not have out of dots of others. */
  blend: boolean;
  /** Leaves out everything that looks like the corners and is connected to them. */
  cutOut: boolean;
}

/** Large pictures are made smaller first. More than this cannot be seen on the board anyway. */
const LARGEST = 1200;

export async function readPicture(file: Blob): Promise<Source> {
  const bitmap = await createImageBitmap(file);
  const shrink = Math.min(1, LARGEST / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * shrink));
  const height = Math.max(1, Math.round(bitmap.height * shrink));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return { width, height, data: context.getImageData(0, 0, width, height).data };
}

/** Turns a picture into pixels of the palette. */
export function toPixels(source: Source, { width, blend, cutOut }: Options): Picture {
  const height = Math.max(1, Math.round((source.height * width) / source.width));
  const small = shrink(source, width, height);
  const open = new Uint8Array(width * height);
  for (let i = 0; i < open.length; i++) open[i] = small[i * 4 + 3] >= 128 ? 1 : 0;
  if (cutOut) removeBackground(small, open, width, height);

  const colors = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!open[i]) {
        colors[i] = FREE;
        continue;
      }
      const wanted = [0, 1, 2].map((c) => Math.min(255, Math.max(0, small[i * 4 + c])));
      const color = nearestColor(Math.round(wanted[0]), Math.round(wanted[1]), Math.round(wanted[2]));
      colors[i] = color;
      if (!blend) continue;
      // Floyd and Steinberg: the neighbors make up for what this color got wrong
      for (let c = 0; c < 3; c++) {
        const error = (wanted[c] - RGB[color * 3 + c]) * 0.8;
        if (x + 1 < width) small[(i + 1) * 4 + c] += (error * 7) / 16;
        if (y + 1 === height) continue;
        if (x > 0) small[(i + width - 1) * 4 + c] += (error * 3) / 16;
        small[(i + width) * 4 + c] += (error * 5) / 16;
        if (x + 1 < width) small[(i + width + 1) * 4 + c] += error / 16;
      }
    }
  }
  return { width, height, colors };
}

/** Every new pixel is the average of the area it stands for. See-through parts do not count. */
function shrink({ width: from, height: rows, data }: Source, width: number, height: number): Float32Array {
  const small = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const top = (y * rows) / height;
    const bottom = ((y + 1) * rows) / height;
    for (let x = 0; x < width; x++) {
      const left = (x * from) / width;
      const right = ((x + 1) * from) / width;
      const sum = [0, 0, 0];
      let alpha = 0;
      let area = 0;
      for (let v = Math.floor(top); v < bottom; v++) {
        const tall = Math.min(bottom, v + 1) - Math.max(top, v);
        for (let u = Math.floor(left); u < right; u++) {
          const part = tall * (Math.min(right, u + 1) - Math.max(left, u));
          const i = (v * from + u) * 4;
          const visible = part * data[i + 3];
          for (let c = 0; c < 3; c++) sum[c] += data[i + c] * visible;
          alpha += visible;
          area += part;
        }
      }
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) small[i + c] = alpha ? sum[c] / alpha : 0;
      small[i + 3] = area ? alpha / area : 0;
    }
  }
  return small;
}

function removeBackground(small: Float32Array, open: Uint8Array, width: number, height: number) {
  const corners = [0, width - 1, (height - 1) * width, width * height - 1];
  for (const corner of corners) {
    if (!open[corner]) continue;
    const near = (i: number) => {
      let distance = 0;
      for (let c = 0; c < 3; c++) distance += (small[i * 4 + c] - small[corner * 4 + c]) ** 2;
      return distance < 40 ** 2;
    };
    const queue = [corner];
    open[corner] = 0;
    for (let i = queue.pop(); i !== undefined; i = queue.pop()) {
      const x = i % width;
      const neighbors = [x > 0 ? i - 1 : -1, x + 1 < width ? i + 1 : -1, i - width, i + width];
      for (const next of neighbors) {
        if (next < 0 || next >= open.length || !open[next] || !near(next)) continue;
        open[next] = 0;
        queue.push(next);
      }
    }
  }
}
