import { createMemo, Show } from "solid-js";
import { createEventFeed } from "~/components/game-table/event-feed";
import { PlayByPlay } from "~/components/game-table/play-by-play";
import { Flip7Results } from "./flip-7-status";
import {
    describeFlip7Event,
    Flip7Table,
    flip7HoldMs,
    paceFlip7View,
} from "./flip-7-table";
import type { Flip7TableView } from "~/game/flip-7/table-view";

export function Flip7TableDisplay(props: { view: Flip7TableView }) {
    const feed = createEventFeed(() => props.view.log, {
        holdMs: flip7HoldMs,
        maxBacklog: 12,
    });
    const nameOf = (id: string) =>
        props.view.players.find((player) => player.id === id)?.name ?? "Player";
    const paced = createMemo(() =>
        paceFlip7View(props.view, feed.revealedSeq(), nameOf),
    );
    const finished = () =>
        paced().roundSettled &&
        (props.view.phase === "round_over" || props.view.phase === "game_over");
    return (
        <section
            data-testid="flip-7-table-display"
            data-phase={props.view.phase}
            class="mx-auto grid max-w-[1700px] grid-cols-[minmax(0,1fr)_400px] items-start gap-6 p-5 font-karla text-ink lg:p-8"
        >
            <header class="col-span-2 flex h-14 items-center justify-between gap-4 font-bebas tracking-wider">
                <h1 class="border-2 border-ink bg-sun px-4 py-1 text-4xl shadow-ink">
                    FLIP 7
                </h1>
                <p class="text-2xl">
                    ROUND {props.view.roundNumber} · FIRST TO{" "}
                    {props.view.targetScore}
                </p>
            </header>
            <Flip7Table
                view={props.view}
                paced={paced()}
                display
                seatTestIdPrefix="display-seat"
            />
            <div class="flex flex-col gap-4">
                <PlayByPlay
                    entries={props.view.log}
                    revealedSeq={feed.revealedSeq()}
                    rows={14}
                    class="text-base"
                    render={(event) =>
                        describeFlip7Event(event, props.view.players)
                    }
                />
                <Show when={finished()}>
                    <Flip7Results view={props.view} />
                </Show>
            </div>
        </section>
    );
}
