import { type RefObject } from "react";
import { count, dollars, PLAY_MONEY, SIZE } from "../../shared/board";
import type { Desk } from "../state/desk";
import { useChanges } from "../state/emitter";
import { ago, nameOf } from "./format";
import { Thumbnail } from "./parts";

const PIXELS = SIZE * SIZE;

/** The title, printed on the cardboard next to the holes. */
export function Print({ desk, ref }: { desk: Desk; ref: RefObject<HTMLDivElement | null> }) {
  const { board } = desk;
  useChanges(desk, board);
  const sold = PIXELS - board.free;
  return (
    <div className="print" ref={ref} hidden={desk.mode === "draw" || desk.selected !== null}>
      <h1>Dimeboard</h1>
      <p className="claim">One million pixels. Ten cents each.</p>
      <p className="about">
        Draw something, buy the pixels it is made of, and it stays on this board with your title and your link. You can repaint your own pixels for free.
      </p>
      {board.isLoaded && (
        <p className="numbers">
          {sold === 0 ? "Nobody has bought a pixel yet." : `${count(sold, "pixel")} sold, ${(PIXELS - sold).toLocaleString("en-US")} free.`}
          {!board.api.isDemo && board.people > 1 && ` ${board.people.toLocaleString("en-US")} people are here right now.`}
        </p>
      )}
      <p className="honest">
        {board.api.isDemo
          ? `This is a demo. You get ${dollars(PLAY_MONEY)} of play money, and only you can see what you buy.`
          : "This is a test board. It takes play money and test USDC, so nobody pays real money."}
      </p>
      {board.newest.length > 0 && (
        <nav className="newest" aria-label="Newest drawings">
          <h2>Newest drawings</h2>
          <ul>
            {board.newest.slice(0, 5).map((plot) => (
              <li key={plot.id}>
                <button type="button" onClick={() => desk.select(plot)}>
                  <Thumbnail plot={plot} board={board} />
                  <span>
                    <b>{nameOf(plot)}</b>
                    <small>
                      {count(plot.pixels, "pixel")}, {ago(plot.at)}
                    </small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}
