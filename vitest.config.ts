import { defineConfig } from "vitest/config";

// Two suites. The unit suite needs no Docker daemon and runs before a push;
// the docker suite starts real containers, one file at a time, with timeouts long
// enough for pulls and starts, which happen in beforeAll.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["tests/unit/**/*.test.ts"]
        }
      },
      {
        test: {
          name: "docker",
          include: ["tests/docker/**/*.test.ts"],
          exclude: ["tests/docker/.tmp/**"],
          fileParallelism: false,
          testTimeout: 300_000,
          hookTimeout: 300_000
        }
      }
    ]
  }
});
