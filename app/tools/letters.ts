/** Letters that are five pixels high, as small as they can be read. */
const GLYPHS: Record<string, string> = {
  A: ".##. #..# #### #..# #..#", B: "###. #..# ###. #..# ###.", C: ".### #... #... #... .###", D: "###. #..# #..# #..# ###.",
  E: "#### #... ###. #... ####", F: "#### #... ###. #... #...", G: ".### #... #.## #..# .###", H: "#..# #..# #### #..# #..#",
  I: "# # # # #", J: "..## ...# ...# #..# .##.", K: "#..# #.#. ##.. #.#. #..#", L: "#.. #.. #.. #.. ###",
  M: "#...# ##.## #.#.# #...# #...#", N: "#..# ##.# #.## #..# #..#", O: ".##. #..# #..# #..# .##.", P: "###. #..# ###. #... #...",
  Q: ".##. #..# #..# #.## .###", R: "###. #..# ###. #.#. #..#", S: ".### #... .##. ...# ###.", T: "### .#. .#. .#. .#.",
  U: "#..# #..# #..# #..# .##.", V: "#...# #...# .#.#. .#.#. ..#..", W: "#...# #...# #.#.# ##.## #...#", X: "#.# #.# .#. #.# #.#",
  Y: "#.# #.# .#. .#. .#.", Z: "#### ...# .##. #... ####",
  0: "### #.# #.# #.# ###", 1: ".# ## .# .# .#", 2: "### ..# ### #.. ###", 3: "### ..# ### ..# ###", 4: "#.# #.# ### ..# ..#",
  5: "### #.. ### ..# ###", 6: "### #.. ### #.# ###", 7: "### ..# .#. .#. .#.", 8: "### #.# ### #.# ###", 9: "### #.# ### ..# ###",
  " ": ".. .. .. .. ..", ".": ". . . . #", ",": ". . . # #", "!": "# # # . #", "?": "### ..# .## ... .#.", ":": ". # . # .",
  "'": "# # . . .", '"': "#.# #.# ... ... ...", "-": "... ... ### ... ...", "+": "... .#. ### .#. ...", "/": "..# ..# .#. #.. #..",
  "(": ".# #. #. #. .#", ")": "#. .# .# .# #.", "&": ".##.. #..#. .##.# #..#. .##.#", "@": ".###. #.### #.#.# #.### .##..",
  "#": ".#.#. ##### .#.#. ##### .#.#.", $: ".### #.#. .##. .#.# ###.", "%": "#..# ..#. .##. .#.. #..#", "*": "#.# .#. #.# ... ...",
  "=": "... ### ... ### ...", "<": "..# .#. #.. .#. ..#", ">": "#.. .#. ..# .#. #..", _: "... ... ... ... ###", "♥": ".#.#. ##### ##### .###. ..#..", "¢": ".#. ### #.. ### .#.",
};

const HEIGHT = 5;

const normal = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[❤♡]\ufe0f?/g, "♥");

/** The characters that cannot be written. */
export const missing = (text: string) => [...new Set([...normal(text)].filter((c) => !GLYPHS[c]))];

/** Writes a text as pixels, every one of them `size` pixels wide and high. */
export function write(text: string, color: number, size: number): { width: number; height: number; colors: Uint8Array } | null {
  const glyphs = [...normal(text)].flatMap((c) => (GLYPHS[c] ? [GLYPHS[c].split(" ")] : []));
  if (!glyphs.some((rows) => rows.some((row) => row.includes("#")))) return null;
  const width = (glyphs.reduce((sum, rows) => sum + rows[0].length + 1, 0) - 1) * size;
  const colors = new Uint8Array(width * HEIGHT * size);
  let left = 0;
  for (const rows of glyphs) {
    rows.forEach((row, y) =>
      [...row].forEach((c, x) => {
        if (c !== "#") return;
        for (let v = 0; v < size; v++) colors.fill(color, (y * size + v) * width + (left + x) * size, (y * size + v) * width + (left + x + 1) * size);
      }),
    );
    left += rows[0].length + 1;
  }
  return { width, height: HEIGHT * size, colors };
}
