import { createEventFeed } from "~/components/game-table/event-feed";
import { PlayByPlay } from "~/components/game-table/play-by-play";
import { describeSpicyEvent, SpicyTable } from "./spicy-table";
import { TrophyArt } from "./spicy-card";
import type { SpicyTableView } from "~/game/spicy/table-view";

export function SpicyTableDisplay(props: { view: SpicyTableView }) {
    const feed = createEventFeed(() => props.view.log);
    return (
        <section
            data-testid="spicy-table-display"
            class="mx-auto grid max-w-[1700px] grid-cols-[minmax(0,1fr)_380px] items-start gap-6 p-6 font-karla text-ink"
        >
            <header class="col-span-2 flex h-14 items-center justify-between">
                <h1 class="border-2 border-ink bg-sun px-4 py-1 font-bebas text-4xl shadow-ink">
                    SPICY
                </h1>
                <div class="flex items-center gap-2 font-bebas text-2xl">
                    <TrophyArt />
                    {props.view.trophiesRemaining} LEFT
                </div>
            </header>
            <SpicyTable view={props.view} display />
            <PlayByPlay
                entries={props.view.log}
                revealedSeq={feed.revealedSeq()}
                rows={14}
                class="text-base"
                render={(event) =>
                    describeSpicyEvent(event, props.view.players)
                }
            />
        </section>
    );
}
