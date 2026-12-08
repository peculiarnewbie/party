import { createEffect, createSignal, onCleanup } from "solid-js";
import type { Accessor } from "solid-js";

export interface ActionLock {
    pending: Accessor<boolean>;
    run: (fn: () => void) => boolean;
    reset: () => void;
}

export function createActionLock(
    view: Accessor<unknown>,
    error?: Accessor<string | null>,
    timeoutMs = 4000,
): ActionLock {
    const [pending, setPending] = createSignal(false);
    let isPending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const clearTimer = () => {
        if (timer !== undefined) {
            clearTimeout(timer);
            timer = undefined;
        }
    };

    const setPendingState = (value: boolean) => {
        isPending = value;
        setPending(value);
    };

    const reset = () => {
        clearTimer();
        setPendingState(false);
    };

    onCleanup(clearTimer);

    createEffect(
        () => [view(), error?.() ?? null] as const,
        (current, previous) => {
            if (previous === undefined) return;
            const viewChanged = current[0] !== previous[0];
            const newError = current[1] !== null && current[1] !== previous[1];
            if (!viewChanged && !newError) return;
            clearTimer();
            setPendingState(false);
        },
    );

    const run = (fn: () => void) => {
        if (isPending) return false;
        setPendingState(true);
        clearTimer();
        timer = setTimeout(() => {
            timer = undefined;
            setPendingState(false);
        }, timeoutMs);
        try {
            fn();
        } catch (cause) {
            reset();
            throw cause;
        }
        return true;
    };

    return { pending, run, reset };
}
