import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "app", include: ["tests/app/**/*.test.ts"] } },
      {
        plugins: [
          // The server is tested in the same runtime that it later runs in
          cloudflareTest({
            wrangler: { configPath: "./wrangler.jsonc" },
            miniflare: {
              bindings: {
                PAY_TO: "0x1111111111111111111111111111111111111111",
                ADMIN_KEY: "only for these tests, not a secret",
                FACILITATOR_URL: "https://payments.test",
                RPC_URL: "https://network.test",
              },
              // A small page, so that the tests do not depend on a build
              assets: { directory: "./tests/server/page", binding: "ASSETS" },
            },
          }),
        ],
        test: { name: "server", include: ["tests/server/**/*.test.ts"] },
      },
    ],
  },
});
