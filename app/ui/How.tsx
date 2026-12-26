import { COINS_A_DAY, MOST, PER_COIN } from "../../shared/board";
import type { Desk } from "../state/desk";
import { ARCADE } from "../where";
import { Dialog } from "./parts";

export function How({ desk }: { desk: Desk }) {
  return (
    <Dialog title="How it works" onClose={() => desk.set({ dialog: null })}>
      <h3>Draw</h3>
      <p>Pick a color and paint the free holes, write a text, or add a picture from your device. Until you buy it, only you can see it. One drawing can have {MOST.toLocaleString("en-US")} pixels at most.</p>
      <h3>Buy</h3>
      <p>
        One coin buys {PER_COIN} pixels. You win coins in <a href={ARCADE}>the arcade</a>, and you can spend {COINS_A_DAY} of them a day.
      </p>
      <h3>Repaint</h3>
      <p>
        Your pixels stay yours, and you can give them other colors as often as you like, for free. This browser remembers that they are yours, so they are lost to you if you delete its data.
      </p>

      <h3>Moving around</h3>
      <table>
        <tbody>
          <Row keys="Scroll or pinch">Zoom</Row>
          <Row keys="Drag">
            Move the board. While you draw, use two fingers<span className="with-keys">, the right mouse button, or hold Space</span>.
          </Row>
          <Row withKeys keys="Arrow keys, Enter">Walk from hole to hole, and paint or open one</Row>
          <Row withKeys keys="P, E, C, M">Pen, eraser, pick a color, move the drawing</Row>
          <Row withKeys keys="Ctrl+Z, Ctrl+Y">Undo and redo</Row>
          <Row withKeys keys="0">Show the whole board</Row>
        </tbody>
      </table>
    </Dialog>
  );
}

const Row = ({ keys, withKeys, children }: { keys: string; withKeys?: boolean; children: React.ReactNode }) => (
  <tr className={withKeys ? "with-keys" : undefined}>
    <th scope="row">{keys}</th>
    <td>{children}</td>
  </tr>
);
