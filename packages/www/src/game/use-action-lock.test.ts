import { createRoot, createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createActionLock } from "./use-action-lock";

let disposeRoot: (() => void) | null = null;

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    disposeRoot?.();
    disposeRoot = null;
    vi.useRealTimers();
});

function mount(timeoutMs?: number) {
    let lock!: ReturnType<typeof createActionLock>;
    let setView!: ReturnType<typeof createSignal<unknown>>[1];
    let setError!: ReturnType<typeof createSignal<string | null>>[1];
    createRoot((dispose) => {
        disposeRoot = dispose;
        const [view, setViewSignal] = createSignal<unknown>({ round: 1 });
        const [error, setErrorSignal] = createSignal<string | null>(null);
        setView = setViewSignal;
        setError = setErrorSignal;
        lock = timeoutMs === undefined
            ? createActionLock(view, error)
            : createActionLock(view, error, timeoutMs);
    });
    flush();
    return { lock, setView, setError };
}

describe("createActionLock", () => {
    it("runs the first action and drops duplicates while pending", () => {
        const { lock } = mount();
        const fn = vi.fn();

        expect(lock.pending()).toBe(false);
        expect(lock.run(fn)).toBe(true);
        expect(fn).toHaveBeenCalledTimes(1);
        flush();
        expect(lock.pending()).toBe(true);

        expect(lock.run(fn)).toBe(false);
        expect(fn).toHaveBeenCalledTimes(1);
    });

    it("unlocks when a new view arrives", () => {
        const { lock, setView } = mount();
        lock.run(() => {});
        flush();
        expect(lock.pending()).toBe(true);

        setView({ round: 2 });
        flush();

        expect(lock.pending()).toBe(false);
        expect(lock.run(() => {})).toBe(true);
    });

    it("unlocks when a new error arrives", () => {
        const { lock, setError } = mount();
        lock.run(() => {});
        flush();
        expect(lock.pending()).toBe(true);

        setError("The turn has changed. Choose again.");
        flush();

        expect(lock.pending()).toBe(false);
    });

    it("unlocks after the safety timeout", () => {
        const { lock } = mount(1000);
        lock.run(() => {});
        flush();
        expect(lock.pending()).toBe(true);

        vi.advanceTimersByTime(1000);
        flush();

        expect(lock.pending()).toBe(false);
        expect(lock.run(() => {})).toBe(true);
    });

    it("reset clears pending and cancels the safety timer", () => {
        const { lock } = mount(1000);
        lock.run(() => {});
        flush();
        lock.reset();
        flush();
        expect(lock.pending()).toBe(false);

        vi.advanceTimersByTime(1000);
        flush();
        expect(lock.pending()).toBe(false);
    });

    it("does not unlock on the initial mount", () => {
        const { lock } = mount();
        expect(lock.run(() => {})).toBe(true);
        flush();
        expect(lock.pending()).toBe(true);
    });
});
