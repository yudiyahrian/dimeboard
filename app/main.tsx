import "@fontsource-variable/national-park";
import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { HOME } from "../shared/board";
import { ServerApi } from "./state/api";
import { Camera, isStill } from "./state/camera";
import { Desk } from "./state/desk";
import { Draft } from "./state/draft";
import { BoardModel } from "./state/model";
import { Purse } from "./state/purse";
import "./style.css";
import { SERVER } from "./where";

const root = createRoot(document.getElementById("root")!);

function start() {
  const api = new ServerApi(SERVER);
  const board = new BoardModel(api);
  const desk = new Desk(board, new Draft(board), new Camera(), new Purse());
  let begun = false;

  /** The first look at the board, once there is something to see. */
  async function begin() {
    if (begun) return;
    begun = true;
    const id = /\/p\/(\d+)$/.exec(location.pathname)?.[1];
    await board.arrival;
    if (id) {
      const plot = await api.plot(Number(id)).catch(() => null);
      if (plot) desk.select(plot);
      else desk.say("This drawing is not on the board any more.");
      return;
    }
    // From one drawing, in which every pixel is a coin, to the whole board
    const { camera } = desk;
    const star = board.newest.find(({ width, height }) => width < 60 && height < 60);
    if (!star || desk.mode !== "look" || !camera.isHome || isStill()) return;
    camera.set({ x: star.x + star.width / 2, y: star.y + star.height / 2, scale: 34 });
    setTimeout(() => {
      if (desk.mode === "look" && !desk.selected && camera.scale === 34) camera.goHome(2200);
    }, 700);
  }

  // The address in the browser always leads to the drawing that is open
  let shown = desk.selected;
  desk.subscribe(() => {
    if (desk.selected === shown) return;
    shown = desk.selected;
    history.replaceState(null, "", shown ? `${HOME}/p/${shown.id}` : HOME);
  });

  addEventListener("pagehide", desk.draft.flush);
  document.addEventListener("visibilitychange", desk.draft.flush);

  board.start();
  root.render(
    <StrictMode>
      <App desk={desk} onReady={begin} />
    </StrictMode>,
  );
}

if (location.pathname === `${HOME}/admin`) {
  // Only loaded for the owner of the site
  const Admin = lazy(async () => ({ default: (await import("./ui/Admin")).Admin }));
  root.render(
    <Suspense>
      <Admin />
    </Suspense>,
  );
} else start();
