import { useEffect, useState } from "react";
import { COIN, count, PRICE } from "../../shared/board";
import { Problem } from "../state/api";
import type { Desk } from "../state/desk";
import { useChanges } from "../state/emitter";
import type { Wallet } from "../tools/wallet";
import { ARCADE } from "../where";
import { nameOf } from "./format";
import { Dialog, Thumbnail } from "./parts";

export function Mine({ desk }: { desk: Desk }) {
  const { board, purse } = desk;
  useChanges(desk, board, purse);
  const { plots, usdc } = board.me;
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
        You have {count(purse.coins, "coin")}, and one coin buys {COIN / PRICE} pixels. <a href={ARCADE}>Win more in the arcade</a>
      </p>
      {usdc && <AddWallet desk={desk} />}
    </Dialog>
  );
}

function AddWallet({ desk }: { desk: Desk }) {
  const { wallets, board } = desk;
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  useEffect(() => void desk.lookForWallets(), [desk]);

  async function add(wallet: Wallet) {
    setBusy(true);
    setResult(null);
    const before = board.me.plots.length;
    try {
      await desk.addWallet(wallet);
      const found = board.me.plots.length - before;
      setResult(found ? `Found ${count(found, "more drawing")}.` : "This wallet has not paid for any other drawing.");
    } catch (error) {
      setResult(error instanceof Problem ? error.message : "Something went wrong. Try again in a moment.");
    }
    setBusy(false);
  }

  return (
    <>
      <h3>Bought with a wallet in another browser?</h3>
      <p>Sign a short text with the same wallet, and you can repaint these drawings here too. It moves no money.</p>
      {wallets?.length === 0 && <p className="hint">There is no crypto wallet in this browser.</p>}
      <div className="buttons">
        {wallets?.map((wallet) => (
          <button key={wallet.id} type="button" disabled={busy} onClick={() => void add(wallet)}>
            {busy ? `Confirm in ${wallet.name}` : `Sign with ${wallet.name}`}
          </button>
        ))}
      </div>
      {result && <p role="status">{result}</p>}
    </>
  );
}
