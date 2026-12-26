import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { COVERED, FREE, type Plot, placeAt, SIZE } from "../../shared/board";
import { PALETTE } from "../../shared/palette";
import type { Covers } from "../board/stage";
import type { BoardModel } from "../state/model";
import { Close } from "./Icons";

/** White paper with a torn edge. Everything about buying is written on it. */
export function Paper({ children, label, className = "", covers }: { children: ReactNode; label: string; className?: string; covers: Covers }) {
  return (
    <section className={`paper ${className}`} aria-label={label} data-covers={covers}>
      <div className="paper-content">{children}</div>
    </section>
  );
}

export function CloseButton({ onClick, label = "Close" }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" className="close" onClick={onClick} aria-label={label} title={label}>
      <Close />
    </button>
  );
}

/** A window above everything else. The browser keeps the keyboard inside of it. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => event.target === ref.current && onClose()}
    >
      <div className="sheet">
        <CloseButton onClick={onClose} />
        <h2>{title}</h2>
        {children}
      </div>
    </dialog>
  );
}

const LARGEST = 96;

/** A small picture of a part of the board. */
export function Thumbnail({ plot, board }: { plot: Plot; board: BoardModel }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const step = Math.max(1, Math.max(plot.width, plot.height) / LARGEST);
  const width = Math.max(1, Math.floor(plot.width / step));
  const height = Math.max(1, Math.floor(plot.height / step));
  const version = board.getVersion();
  useEffect(() => {
    const context = ref.current!.getContext("2d")!;
    context.clearRect(0, 0, width, height);
    for (let v = 0; v < height; v++) {
      for (let u = 0; u < width; u++) {
        const x = plot.x + Math.floor(u * step);
        const y = plot.y + Math.floor(v * step);
        const color = x < SIZE && y < SIZE ? board.colors[placeAt(x, y)] : FREE;
        if (color === FREE) continue;
        context.fillStyle = color === COVERED ? "#46639a" : PALETTE[color];
        context.fillRect(u, v, 1, 1);
      }
    }
  }, [plot, board, version, width, height, step]);
  return <canvas ref={ref} className="thumbnail" width={width} height={height} aria-hidden="true" />;
}
