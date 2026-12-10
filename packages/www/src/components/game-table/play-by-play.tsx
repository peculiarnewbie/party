import { createMemo, For } from "solid-js";
import type { JSX } from "@solidjs/web";
import type { FeedEntry } from "./event-feed";

export function PlayByPlay<TEvent>(props: {
    entries: readonly FeedEntry<TEvent>[];
    revealedSeq: number;
    rows: number;
    include?: (event: TEvent) => boolean;
    render: (event: TEvent, seq: number) => JSX.Element;
    title?: string;
    empty?: string;
    class?: string;
    testId?: string;
}) {
    const visible = createMemo(() => {
        const rows: FeedEntry<TEvent>[] = [];
        for (let index = props.entries.length - 1; index >= 0; index--) {
            const entry = props.entries[index]!;
            if (entry.seq > props.revealedSeq) continue;
            if (props.include && !props.include(entry.event)) continue;
            rows.push(entry);
            if (rows.length >= props.rows) break;
        }
        return rows;
    });
    const newest = () => visible()[0]?.seq ?? null;
    return (
        <section
            aria-label={props.title ?? "Play by play"}
            data-testid={props.testId}
            class={`flex flex-col overflow-hidden border-2 border-ink bg-cream shadow-ink ${props.class ?? ""}`}
            style={{ height: `calc(${props.rows} * 1.75rem + 1.75rem + 4px)` }}
        >
            <h2 class="flex h-7 shrink-0 items-center border-b-2 border-ink bg-kraft px-2 font-bebas text-sm leading-none tracking-[.2em] text-muted">
                {props.title ?? "PLAY BY PLAY"}
            </h2>
            <ol aria-live="polite" class="min-h-0 flex-1">
                <For
                    each={visible()}
                    keyed={(row) => row.seq}
                    fallback={
                        <li class="flex h-7 items-center px-2 text-sm italic text-ink/60">
                            {props.empty ?? "Moves will show up here."}
                        </li>
                    }
                >
                    {(row) => (
                        <li
                            class={`flex h-7 items-center gap-1.5 overflow-hidden whitespace-nowrap border-b border-line/60 px-2 text-sm leading-none ${row().seq === newest() ? "animate-rise-in bg-sun/40 font-semibold text-ink" : "text-ink/70"}`}
                        >
                            {props.render(row().event, row().seq)}
                        </li>
                    )}
                </For>
            </ol>
        </section>
    );
}
