import { createSignal, flush } from "solid-js";
import { render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnimatedNumber } from "./animated-number";

describe("AnimatedNumber", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    it("snaps to the target for zero or negative duration instead of NaN", () => {
        const [value, setValue] = createSignal(10);
        const { container } = render(() => (
            <AnimatedNumber value={value()} duration={0} />
        ));
        setValue(42);
        flush();
        expect(container.textContent).toBe("42");

        setValue(-7);
        flush();
        expect(container.textContent).toBe("-7");
    });

    it("clamps progress so an early frame never overshoots", () => {
        const callbacks: FrameRequestCallback[] = [];
        vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
            callbacks.push(cb);
            return callbacks.length;
        });
        vi.stubGlobal("cancelAnimationFrame", () => {});
        vi.spyOn(performance, "now").mockReturnValue(1000);

        const [value, setValue] = createSignal(0);
        const { container } = render(() => (
            <AnimatedNumber value={value()} duration={700} />
        ));
        flush();
        setValue(100);
        flush();
        const step = callbacks.at(-1);
        expect(step).toBeDefined();

        step!(950);
        flush();
        expect(container.textContent).toBe("0");

        step!(1700);
        flush();
        expect(container.textContent).toBe("100");
    });
});
