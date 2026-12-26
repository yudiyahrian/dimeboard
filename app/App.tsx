import { useEffect, useLayoutEffect, useRef } from "react";
import { Stage } from "./board/stage";
import type { Desk } from "./state/desk";
import { useChanges } from "./state/emitter";
import { Card } from "./ui/Card";
import { How } from "./ui/How";
import * as Icon from "./ui/Icons";
import { Mine } from "./ui/Mine";
import { Print } from "./ui/Print";
import { Receipt } from "./ui/Receipt";
import { openPicture, Toolbox } from "./ui/Toolbox";

export function App({ desk, onReady }: { desk: Desk; onReady: () => void }) {
  const { board, draft, mode, selected, dialog, note, spoken } = desk;
  useChanges(desk, board, draft);
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const ink = useRef<HTMLCanvasElement>(null);
  const print = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage>(null);

  useEffect(() => {
    stage.current = new Stage(root.current!, canvas.current!, ink.current!, print.current!, desk);
    onReady();
    return () => stage.current?.destroy();
  }, [desk, onReady]);
  // What the receipt and the tools cover can change whenever they do
  useLayoutEffect(() => stage.current?.arrange());

  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const file = [...(event.clipboardData?.files ?? [])].find(({ type }) => type.startsWith("image/"));
      if (file) void openPicture(desk, file);
    };
    const drag = (event: DragEvent) => event.preventDefault();
    const drop = (event: DragEvent) => {
      event.preventDefault();
      if (event.dataTransfer?.files.length) void openPicture(desk, event.dataTransfer.files[0]);
    };
    const leave = (event: BeforeUnloadEvent) => {
      if (desk.busy) event.preventDefault();
    };
    addEventListener("paste", paste);
    addEventListener("dragover", drag);
    addEventListener("drop", drop);
    addEventListener("beforeunload", leave);
    return () => {
      removeEventListener("paste", paste);
      removeEventListener("dragover", drag);
      removeEventListener("drop", drop);
      removeEventListener("beforeunload", leave);
    };
  }, [desk]);

  const isDrawing = mode === "draw";
  return (
    <div className={`page ${isDrawing ? "is-drawing" : ""} ${selected ? "has-card" : ""}`} ref={root}>
      <canvas className="layer" ref={canvas} aria-hidden="true" />
      <Print desk={desk} ref={print} />
      <canvas
        className="layer ink"
        ref={ink}
        tabIndex={0}
        role="application"
        aria-label={`The board. Walk over it with the arrow keys, and ${isDrawing ? "paint" : "open a drawing"} with Enter.`}
      />

      {isDrawing ? (
        <>
          <Receipt desk={desk} />
          <button type="button" className="leave on-phone" data-covers="top" aria-label="Stop drawing" onClick={() => desk.stopDrawing()} disabled={desk.busy !== null}>
            <Icon.Close />
          </button>
          <Toolbox desk={desk} />
        </>
      ) : (
        <>
          {selected && <Card key={selected.id} desk={desk} />}
          <div className="dock">
            <button type="button" className="main" aria-label={draft.size ? "Go on drawing" : "Draw on the board"} onClick={() => desk.startDrawing()}>
              {draft.size ? "Go on drawing" : <span>Draw<span className="rest"> on the board</span></span>}
            </button>
            <button type="button" onClick={() => desk.set({ dialog: "mine" })}>
              My pixels
            </button>
            <button type="button" className="how" aria-label="How it works" onClick={() => desk.set({ dialog: "how" })}>
              <span className="long">How it works</span>
              <span className="short">?</span>
            </button>
          </div>
        </>
      )}
      <Zoom desk={desk} />

      <div className="notes">
        {board.state !== "live" && <p>{board.state === "away" ? "No connection. Trying again." : "Loading the board."}</p>}
        <div role="status">{note && <p key={note.id}>{note.text}</p>}</div>
      </div>
      <p className="spoken" aria-live="polite">
        {spoken}
      </p>
      {dialog === "how" && <How desk={desk} />}
      {dialog === "mine" && <Mine desk={desk} />}
    </div>
  );
}

function Zoom({ desk: { camera } }: { desk: Desk }) {
  useChanges(camera);
  const zoom = (factor: number) => {
    camera.fly({ x: camera.x, y: camera.y, scale: camera.scale * factor }, 260);
  };
  return (
    <div className={`zoom ${camera.isHome ? "is-home" : ""}`}>
      <button type="button" aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoom(2)}>
        <Icon.Plus />
      </button>
      <button type="button" aria-label="Zoom out" title="Zoom out (-)" disabled={camera.isHome} onClick={() => zoom(0.5)}>
        <Icon.Minus />
      </button>
      <button type="button" className="whole" aria-label="Show the whole board" title="Show the whole board (0)" disabled={camera.isHome} onClick={() => camera.goHome()}>
        <Icon.Whole />
      </button>
    </div>
  );
}
