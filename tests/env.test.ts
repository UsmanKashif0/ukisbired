import { describe, expect, it, vi } from "vitest";

describe("env()", () => {
  it("gives a clear error when DATABASE_URL is missing", async () => {
    vi.resetModules();
    vi.stubEnv("DATABASE_URL", "");
    const { env } = await import("@/lib/env");
    expect(() => env()).toThrow(/DATABASE_URL is missing/);
    vi.unstubAllEnvs();
  });
});
