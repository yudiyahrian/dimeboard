import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { HOME } from "./shared/board.ts";

const server = "http://localhost:8787";

export default defineConfig({
  plugins: [react()],
  build: { assetsDir: `${HOME.slice(1)}/assets` },
  // `npm run dev:app` shows changes to the page at once and asks the server of `npm run dev`
  server: { proxy: { [`${HOME}/api`]: { target: server, ws: true } } },
});
