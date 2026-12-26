import { COIN, COINS_A_DAY, MOST, PRICE } from "../../shared/board";
import { FAUCET, NETWORK_NAME } from "../../shared/network";
import type { Desk } from "../state/desk";
import { ARCADE, SERVER } from "../where";
import { Dialog } from "./parts";

export function How({ desk }: { desk: Desk }) {
  return (
    <Dialog title="How it works" onClose={() => desk.set({ dialog: null })}>
      <h3>Draw</h3>
      <p>Pick a color and paint the free holes, write a text, or add a picture from your device. Until you buy it, only you can see it. One drawing can have {MOST.toLocaleString("en-US")} pixels at most.</p>
      <h3>Buy</h3>
      <p>
        A new pixel costs 10 cents. You pay with coins that you win in <a href={ARCADE}>the arcade</a>. A coin is worth a dollar, so it buys {COIN / PRICE} pixels. You can spend{" "}
        {COINS_A_DAY} coins a day.
      </p>
      <h3>Repaint</h3>
      <p>
        Your pixels stay yours, and you can give them other colors as often as you like, for free. This browser remembers that they are yours, so they are lost to you if you delete its data.
        {desk.board.me.usdc && " What you paid for with a wallet can be repainted from any browser, under “My pixels”."}
      </p>

      {desk.board.me.usdc && (
        <>
          <h3>Test USDC</h3>
          <p>You can also pay from a crypto wallet. USDC is a digital dollar, and test USDC works in the same way, but it is free and worth nothing. To try it:</p>
          <ol>
            <li>Install a wallet for your browser, such as MetaMask or Coinbase Wallet.</li>
            <li>
              Copy your address there and ask for test USDC at{" "}
              <a href={FAUCET} target="_blank" rel="noopener noreferrer">
                faucet.circle.com
              </a>
              . Choose {NETWORK_NAME} as the network.
            </li>
            <li>Come back, draw, and choose test USDC on your receipt. You sign once, and there is no fee.</li>
          </ol>
        </>
      )}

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

      {desk.board.me.usdc && (
        <>
          <h3>For programs</h3>
          <p>
            Programs can buy pixels too. The board speaks x402, an open standard for paying over the web, so there is no account and no key to ask for. <a href={`${SERVER}/api`}>See what to send</a>.
          </p>
        </>
      )}
    </Dialog>
  );
}

const Row = ({ keys, withKeys, children }: { keys: string; withKeys?: boolean; children: React.ReactNode }) => (
  <tr className={withKeys ? "with-keys" : undefined}>
    <th scope="row">{keys}</th>
    <td>{children}</td>
  </tr>
);
