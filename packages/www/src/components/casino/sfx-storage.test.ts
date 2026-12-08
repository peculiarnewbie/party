import { describe, expect, it, vi } from "vitest";

describe("sfx initial mute state", () => {
    it("defaults to unmuted when localStorage access throws at module load", async () => {
        const spy = vi.spyOn(localStorage, "getItem").mockImplementation(() => {
            throw new Error("SecurityError");
        });
        try {
            vi.resetModules();
            const mod = await import("./sfx");
            expect(mod.muted()).toBe(false);
        } finally {
            spy.mockRestore();
            vi.resetModules();
        }
    });
});
