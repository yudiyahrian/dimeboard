import { useRef } from "react";
import { count, dollars, PRICE } from "../../shared/board";
import { COLOR_NAMES, PALETTE } from "../../shared/palette";
import type { Desk, Stamp, Tool } from "../state/desk";
import { useChanges } from "../state/emitter";
import { missing } from "../tools/letters";
import { readPicture } from "../tools/picture";
import * as Icon from "./Icons";

const TOOLS: { tool: Tool; name: string; key: string; Picture: () => React.ReactNode }[] = [
  { tool: "pen", name: "Pen", key: "P", Picture: Icon.Pen },
  { tool: "eraser", name: "Eraser", key: "E", Picture: Icon.Eraser },
  { tool: "pick", name: "Pick", key: "C", Picture: Icon.Dropper },
  { tool: "move", name: "Move", key: "M", Picture: Icon.Move },
];

export async function openPicture(desk: Desk, file: Blob | null | undefined) {
  if (!file || desk.busy) return;
  try {
    desk.addPicture(await readPicture(file));
  } catch {
    desk.say("This file cannot be opened as a picture. Try a PNG or a JPEG.");
  }
}

/** Pens, colors and everything else to draw with. */
export function Toolbox({ desk }: { desk: Desk }) {
  const { draft, board, stamp, busy } = desk;
  useChanges(desk, draft, board);
  const file = useRef<HTMLInputElement>(null);
  const { fresh, mine, taken } = draft.sorted();

  return (
    <section className="toolbox" aria-label="Drawing tools" data-covers="bottom" inert={busy !== null}>
      {stamp ? (
        <StampSettings desk={desk} stamp={stamp} />
      ) : (
        <div className="tools">
          {TOOLS.map(({ tool, name, key, Picture }) => (
            <button key={tool} type="button" className="tool" aria-pressed={desk.tool === tool} title={`${tool === "pick" ? "Pick a color from the board" : name} (${key})`} onClick={() => desk.set({ tool })}>
              <Picture />
              <span>{name}</span>
            </button>
          ))}
          <button type="button" className="tool" onClick={() => desk.addText()}>
            <Icon.Letter />
            <span>Text</span>
          </button>
          <button type="button" className="tool" onClick={() => file.current?.click()}>
            <Icon.Photo />
            <span>Picture</span>
          </button>
          <input ref={file} type="file" accept="image/*" hidden onChange={(event) => {
            void openPicture(desk, event.target.files?.[0]);
            event.target.value = "";
          }} />
        </div>
      )}

      {stamp?.kind !== "picture" && (
        <fieldset className="palette">
          <legend>Color</legend>
          {PALETTE.map((hex, color) =>
            color === 0 ? null : (
              <input key={hex} type="radio" name="color" aria-label={COLOR_NAMES[color]} title={COLOR_NAMES[color]} style={{ backgroundColor: hex }} checked={desk.color === color}
                onChange={() => desk.set({ color, tool: desk.tool === "eraser" || desk.tool === "move" ? "pen" : desk.tool })}
              />
            ),
          )}
        </fieldset>
      )}

      {!stamp && (
        <div className="extras">
          <fieldset className="sizes">
            <legend>Pen size</legend>
            {[1, 2, 3, 4].map((size) => (
              <label key={size} title={`${size} × ${size} ${size === 1 ? "pixel" : "pixels"}`}>
                <input type="radio" name="size" aria-label={`${size} by ${size}`} checked={desk.size === size} onChange={() => desk.set({ size })} />
                <i style={{ width: 4 + size * 4, height: 4 + size * 4 }} />
              </label>
            ))}
          </fieldset>
          <div className="steps">
            <button type="button" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!draft.canUndo} onClick={() => draft.undo()}>
              <Icon.Undo />
            </button>
            <button type="button" aria-label="Redo" title="Redo (Ctrl+Y)" disabled={!draft.canRedo} onClick={() => draft.redo()}>
              <Icon.Redo />
            </button>
            <button type="button" aria-label="Clear the drawing" title="Clear the drawing" disabled={!draft.size} onClick={() => draft.clear()}>
              <Icon.Trash />
            </button>
          </div>
        </div>
      )}

      {!stamp && (
        <button type="button" className="checkout" disabled={!draft.size} onClick={() => desk.set({ isReceiptOpen: true })}>
          <span>{taken.length ? `${count(taken.length, "pixel")} taken` : draft.size ? count(fresh + mine, "pixel") : "Nothing drawn yet"}</span>
          <b>{fresh || !mine ? dollars(fresh * PRICE) : "Free"}</b>
        </button>
      )}
    </section>
  );
}

function StampSettings({ desk, stamp }: { desk: Desk; stamp: Stamp }) {
  const pixels = stamp.picture?.colors.reduce((sum, color) => sum + (color ? 1 : 0), 0) ?? 0;
  const unknown = stamp.kind === "text" ? missing(stamp.text) : [];
  return (
    <form
      className="stamp-settings"
      onSubmit={(event) => {
        event.preventDefault();
        desk.placeStamp();
      }}
    >
      {stamp.kind === "text" ? (
        <>
          <label className="grow">
            Text
            <input autoFocus value={stamp.text} maxLength={60} onFocus={(event) => event.target.select()} onChange={(event) => desk.changeStamp({ text: event.target.value })} />
          </label>
          <label>
            Size
            <input type="range" min={1} max={8} value={stamp.size} onChange={(event) => desk.changeStamp({ size: event.target.valueAsNumber })} />
          </label>
        </>
      ) : (
        <>
          <label className="grow">
            Width: {count(stamp.width, "pixel")}
            <input type="range" min={Math.min(4, desk.widest(stamp.source))} max={desk.widest(stamp.source)} value={stamp.width} onChange={(event) => desk.changeStamp({ width: event.target.valueAsNumber })} />
          </label>
          <label className="check">
            <input type="checkbox" checked={stamp.blend} onChange={(event) => desk.changeStamp({ blend: event.target.checked })} />
            Blend colors
          </label>
          <label className="check">
            <input type="checkbox" checked={stamp.cutOut} onChange={(event) => desk.changeStamp({ cutOut: event.target.checked })} />
            Cut out the background
          </label>
        </>
      )}
      <p role="status">
        {unknown.length ? `These cannot be written: ${unknown.join(" ")}` : pixels ? `${count(pixels, "pixel")}, ${dollars(pixels * PRICE)}. Drag it to its place on the board.` : "Write something."}
      </p>
      <div className="buttons">
        <button type="submit" className="main" disabled={!pixels}>
          Place it
        </button>
        <button type="button" onClick={() => desk.dropStamp()}>
          Cancel
        </button>
      </div>
    </form>
  );
}
