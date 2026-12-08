import { defineConfig } from "vitest/config";

export default defineConfig({
    resolve: {
        tsconfigPaths: true,
    },
    test: {
        environment: "node",
        benchmark: {
            include: ["src/worker/protocol.bench.ts"],
        },
    },
});
