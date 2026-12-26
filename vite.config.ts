import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const server = "http://localhost:8787";

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // The demo has to work in any folder of any website
  base: mode === "demo" ? "./" : "/",
  // The folder public only has settings for Cloudflare
  publicDir: mode === "demo" ? false : "public",
  build: { outDir: mode === "demo" ? "dist-demo" : "dist" },
  // `npm run dev:app` shows changes to the page at once and asks the server of `npm run dev`
  server: { proxy: { "/api": { target: server, ws: true }, "/board.png": server } },
}));
