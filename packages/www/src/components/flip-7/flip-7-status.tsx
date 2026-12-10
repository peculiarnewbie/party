import { For, Show } from "solid-js";
import { PlayerAvatar } from "~/components/casino/player-avatar";
import type { Flip7TableView } from "~/game/flip-7/table-view";

export function Flip7Results(props: { view: Flip7TableView }) {
    const ranking = () =>
        [...props.view.players].sort((a, b) => b.totalScore - a.totalScore);
    return (
        <div class="border-3 border-ink bg-cream p-3 shadow-ink">
            <div class="mb-2 flex justify-between font-bebas text-sm tracking-wider text-muted">
                <span>LEADERBOARD</span>
                <span>ROUND / TOTAL</span>
            </div>
            <For each={ranking()} keyed={false}>
                {(player, index) => (
                    <div class="flex items-center gap-3 border-t-2 border-ink/15 py-2">
                        <span class="w-4 font-bebas text-xl">{index + 1}</span>
                        <PlayerAvatar
                            id={player().id}
                            name={player().name}
                            class="h-9 w-9 text-xl"
                        />
                        <span class="min-w-0 flex-1 break-words font-bebas text-xl">
                            {player().name}
                        </span>
                        <span class="font-bebas text-xl text-teal">
                            +
                            {props.view.lastRoundResult?.scores.find(
                                (score) => score.playerId === player().id,
                            )?.score ?? 0}
                        </span>
                        <strong class="min-w-12 shrink-0 text-right font-bebas text-2xl">
                            {player().totalScore}
                        </strong>
                    </div>
                )}
            </For>
        </div>
    );
}
