import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// Two pages: the cabinet demo (index.html) and the drug list audit (audit.html).
// vitest.config.ts takes priority for tests, so this file does not change them.
export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        audit: fileURLToPath(new URL("./audit.html", import.meta.url)),
      },
    },
  },
});
