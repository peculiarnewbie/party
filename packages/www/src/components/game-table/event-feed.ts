import { createEffect, createSignal, onCleanup } from "solid-js";
import type { Accessor } from "solid-js";

export interface FeedEntry<TEvent> {
    seq: number;
    event: TEvent;
}

export interface EventFeed<TEvent> {
    current: Accessor<FeedEntry<TEvent> | null>;
    revealedSeq: Accessor<number>;
    arrivalIndex: (seq: number) => number | null;
    pending: Accessor<number>;
}

export interface EventFeedOptions<TEvent> {
    holdMs?: (event: TEvent) => number;
    announce?: (event: TEvent) => boolean;
    maxBacklog?: number;
    catchUpMs?: number;
}

const DEFAULT_HOLD_MS = 1300;

export function createEventFeed<TEvent>(
    log: Accessor<readonly FeedEntry<TEvent>[] | undefined>,
    options: EventFeedOptions<TEvent> = {},
): EventFeed<TEvent> {
    const [current, setCurrent] = createSignal<FeedEntry<TEvent> | null>(null);
    const [revealedSeq, setRevealedSeq] = createSignal(0);
    const [arrivals, setArrivals] = createSignal<ReadonlyMap<number, number>>(
        new Map(),
    );
    const [pending, setPending] = createSignal(0);
    let seenSeq: number | null = null;
    let queue: FeedEntry<TEvent>[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let holdUntil = 0;
    const catchUpMs = options.catchUpMs ?? 450;

    const hold = (event: TEvent) => {
        const base = options.holdMs?.(event) ?? DEFAULT_HOLD_MS;
        const backlog = queue.length;
        const limit = options.maxBacklog ?? 4;
        return backlog > limit ? Math.min(base, 350) : base;
    };

    const pump = () => {
        const next = queue.shift();
        setPending(queue.length);
        if (!next) {
            timer = undefined;
            return;
        }
        setRevealedSeq(next.seq);
        if (options.announce?.(next.event) ?? true) setCurrent(next);
        const duration = hold(next.event);
        holdUntil = Date.now() + duration;
        timer = setTimeout(pump, duration);
    };

    const reset = (entries: readonly FeedEntry<TEvent>[]) => {
        clearTimeout(timer);
        timer = undefined;
        queue = [];
        setPending(0);
        const latest = entries.at(-1) ?? null;
        seenSeq = latest?.seq ?? 0;
        setRevealedSeq(seenSeq);
        setArrivals(new Map());
        const announced = [...entries]
            .reverse()
            .find((entry) => options.announce?.(entry.event) ?? true);
        setCurrent(announced ?? null);
    };

    createEffect(
        () => log() ?? [],
        (entries) => {
            const latest = entries.at(-1)?.seq ?? 0;
            if (seenSeq === null || latest < seenSeq) {
                reset(entries);
                return;
            }
            const fresh = entries.filter((entry) => entry.seq > seenSeq!);
            if (fresh.length === 0) return;
            seenSeq = latest;
            const order = new Map<number, number>();
            fresh.forEach((entry, index) => order.set(entry.seq, index));
            setArrivals(order);
            queue.push(...fresh);
            setPending(queue.length);
            if (timer === undefined) {
                pump();
            } else if (holdUntil - Date.now() > catchUpMs) {
                clearTimeout(timer);
                holdUntil = Date.now() + catchUpMs;
                timer = setTimeout(pump, catchUpMs);
            }
        },
    );

    onCleanup(() => clearTimeout(timer));

    return {
        current,
        revealedSeq,
        arrivalIndex: (seq) => arrivals().get(seq) ?? null,
        pending,
    };
}
