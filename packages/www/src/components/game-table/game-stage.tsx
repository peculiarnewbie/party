import { onSettled, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import { avatarColors } from "~/components/casino/player-avatar";

export function GameStage(props: {
    testId: string;
    title: string;
    meta?: JSX.Element;
    actions?: JSX.Element;
    table: JSX.Element;
    feed?: JSX.Element;
    dock?: JSX.Element;
    toast?: JSX.Element;
    layout?: string;
}) {
    onSettled(() => {
        if (typeof window !== "undefined") window.scrollTo({ top: 0 });
    });
    return (
        <div class="paper min-h-[calc(100dvh-52px)]">
            <main
                data-testid={props.testId}
                data-layout={props.layout}
                class="mx-auto grid max-w-6xl grid-cols-1 gap-3 p-2 font-karla text-ink sm:p-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start"
            >
                <header class="flex h-11 items-center justify-between gap-3 lg:col-span-2">
                    <div class="flex min-w-0 items-baseline gap-3">
                        <h1 class="shrink-0 font-bebas text-3xl leading-none tracking-wide sm:text-4xl">
                            {props.title}
                        </h1>
                        <div class="min-w-0 truncate font-bebas text-sm tracking-widest text-muted sm:text-base">
                            {props.meta}
                        </div>
                    </div>
                    <div class="flex shrink-0 items-center gap-2">
                        {props.actions}
                    </div>
                </header>
                <div class="min-w-0 lg:row-span-2">{props.table}</div>
                <div class="flex min-w-0 flex-col gap-3">
                    <div class="max-lg:order-last">{props.feed}</div>
                    {props.dock}
                </div>
                {props.toast}
            </main>
        </div>
    );
}

export function PlayerTag(props: {
    id: string;
    name: string;
    index: number;
    you?: boolean;
}) {
    const colors = () => avatarColors(props.id, props.index);
    return (
        <span class="inline-flex max-w-[9rem] shrink-0 items-center gap-1">
            <span
                aria-hidden="true"
                class="inline-block h-3 w-3 shrink-0 rounded-full border border-ink"
                style={{ background: colors()[0] }}
            />
            <strong class="truncate">{props.you ? "You" : props.name}</strong>
        </span>
    );
}

export function SeatStamp(props: {
    stampKey: string | number | null;
    label: string;
    tone?: "sun" | "tomato" | "teal" | "navy" | "cream" | "ink";
    tilt?: number;
    class?: string;
}) {
    const tone = () =>
        ({
            sun: "bg-sun text-ink",
            tomato: "bg-tomato text-cream",
            teal: "bg-teal text-cream",
            navy: "bg-navy text-cream",
            cream: "bg-cream text-ink",
            ink: "bg-ink text-cream",
        })[props.tone ?? "sun"];
    return (
        <Show
            when={props.stampKey !== null ? String(props.stampKey) : null}
            keyed
        >
            {(key) => (
                <span
                    data-stamp={key}
                    class={`pointer-events-none absolute left-1/2 z-10 -translate-x-1/2 animate-stamp-in whitespace-nowrap border-2 border-ink px-1.5 pt-0.5 font-bebas text-[max(11px,calc(var(--u)*1.9))] leading-tight tracking-wide shadow-ink-sm ${tone()} ${props.class ?? "-top-3"}`}
                    style={{ "--stamp-rot": `${props.tilt ?? -4}deg` }}
                >
                    {props.label}
                </span>
            )}
        </Show>
    );
}

export function TurnTimerDots() {
    return (
        <span aria-hidden="true" class="inline-flex gap-0.5">
            <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />
            <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-current [animation-delay:200ms]" />
            <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-current [animation-delay:400ms]" />
        </span>
    );
}
