import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Test files run one after another. One test (tests/confusability-speed.test.ts)
    // measures wall-clock time, and it reads slow when other files run beside it.
    fileParallelism: false,
  },
});
