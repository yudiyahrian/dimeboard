import { count, PER_COIN } from "../../shared/board";
import type { Desk } from "../state/desk";
import { useChanges } from "../state/emitter";
import { ARCADE } from "../where";
import { nameOf } from "./format";
import { Dialog, Thumbnail } from "./parts";

export function Mine({ desk }: { desk: Desk }) {
  const { board, purse } = desk;
  useChanges(desk, board, purse);
  const { plots } = board.me;
  return (
    <Dialog title="My pixels" onClose={() => desk.set({ dialog: null })}>
      {plots.length === 0 ? (
        <p>You have not bought anything yet. What you buy in this browser is listed here, so that you can find and repaint it.</p>
      ) : (
        <ul className="mine">
          {plots.map((plot) => (
            <li key={plot.id}>
              <button
                type="button"
                onClick={() => (plot.covered ? desk.say("The owner of this site has covered this drawing.") : desk.select(plot))}
              >
                <Thumbnail plot={plot} board={board} />
                <span>
                  <b>{nameOf(plot)}</b>
                  <small>
                    {count(plot.pixels, "pixel")} at {plot.x}, {plot.y}
                    {plot.covered && ", covered by the owner of this site"}
                  </small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p>
        You have {count(purse.coins, "coin")}, and one coin buys {PER_COIN} pixels. <a href={ARCADE}>Win more in the arcade</a>
      </p>
    </Dialog>
  );
}
