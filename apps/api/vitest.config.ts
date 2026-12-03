import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    env: { AI_PROVIDER: "mock" },
    include: ["src/**/*.test.ts"],
    coverage: { reporter: ["text", "html"] },
  },
});

