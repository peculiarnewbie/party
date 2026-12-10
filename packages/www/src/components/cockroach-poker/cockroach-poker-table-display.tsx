import { createEventFeed } from "~/components/game-table/event-feed";
import { PlayByPlay } from "~/components/game-table/play-by-play";
import {
    CockroachPokerTable,
    describeCockroachEvent,
} from "./cockroach-poker-table";
import type { CockroachPokerTableView } from "~/game/cockroach-poker/table-view";

export function CockroachPokerTableDisplay(props: {
    view: CockroachPokerTableView;
}) {
    const feed = createEventFeed(() => props.view.log);
    return (
        <section
            data-testid="cockroach-poker-table-display"
            class="mx-auto grid max-w-[1700px] grid-cols-[minmax(0,1fr)_380px] items-start gap-6 p-5 font-karla text-ink lg:p-8"
        >
            <header class="col-span-2 flex h-14 items-center justify-between gap-4 font-bebas tracking-wider">
                <h1 class="border-2 border-ink bg-sun px-4 py-1 text-4xl shadow-ink">
                    Cockroach Poker
                </h1>
                <p class="text-2xl">Four of one creature loses</p>
            </header>
            <CockroachPokerTable view={props.view} display />
            <PlayByPlay
                entries={props.view.log}
                revealedSeq={feed.revealedSeq()}
                rows={14}
                class="text-base"
                render={(event) =>
                    describeCockroachEvent(event, props.view.players)
                }
            />
        </section>
    );
}
