import type { ReactNode } from "react";

const draw = (children: ReactNode) => () => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const Pen = draw(<path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 013 0l.5.5a2.1 2.1 0 010 3L8.5 19 4 20zM14.5 6l3.5 3.5" />);
export const Eraser = draw(<path d="M8.5 19.5L3.8 14.8a1.8 1.8 0 010-2.6l8.4-8.4a1.8 1.8 0 012.6 0l5.4 5.4a1.8 1.8 0 010 2.6l-7.7 7.7h-4zM8 8l8 8M12 19.5h8" />);
export const Letter = draw(<path d="M5 7V4.5h14V7M12 4.5v15M9 19.5h6" />);
export const Photo = draw(<path d="M4 5h16v14H4zM4 16l4.5-4.5 4 4 2.5-2.5 5 5M15.5 9.5h.01" />);
export const Move = draw(<path d="M12 3v18M3 12h18M12 3L9.5 5.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5" />);
export const Dropper = draw(<path d="M13 7l4 4M4 20l.8-3.4 7.7-7.7 2.6 2.6-7.7 7.7L4 20zM12 6l1.5-1.5M14.8 7.8l2.7-2.7a1.9 1.9 0 012.7 2.7l-2.7 2.7" />);
export const Undo = draw(<path d="M8.5 5L4.5 9l4 4M4.5 9H14a5.2 5.2 0 010 10.5h-3.5" />);
export const Redo = draw(<path d="M15.5 5l4 4-4 4M19.5 9H10a5.2 5.2 0 000 10.5h3.5" />);
export const Plus = draw(<path d="M12 5v14M5 12h14" />);
export const Minus = draw(<path d="M5 12h14" />);
export const Whole = draw(<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />);
export const Close = draw(<path d="M6 6l12 12M18 6L6 18" />);
export const Trash = draw(<path d="M5 7h14M10 4h4M7 7l.8 12.5h8.4L17 7M10.2 10.5v5.5M13.8 10.5v5.5" />);
