import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    env: { AI_PROVIDER: "mock", GHN_WEBHOOK_SECRET: "test-webhook-secret-123456", GHN_SHOP_ID: "12345" },
    include: ["src/**/*.test.ts"],
    coverage: { reporter: ["text", "html"] },
  },
});

