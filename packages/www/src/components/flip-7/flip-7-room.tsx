import { createMemo, For, Match, Show, Switch } from "solid-js";
import { TableButton } from "~/components/casino/table-button";
import { createEventFeed } from "~/components/game-table/event-feed";
import { GameStage, PlayerTag } from "~/components/game-table/game-stage";
import { GameToast } from "~/components/game-table/game-toast";
import { PlayByPlay } from "~/components/game-table/play-by-play";
import { Flip7ActionArt, FLIP_7_ACTION_LABELS } from "./flip-7-card";
import { Flip7Results } from "./flip-7-status";
import {
    bustRisk,
    describeFlip7Event,
    Flip7Table,
    flip7HoldMs,
    paceFlip7View,
} from "./flip-7-table";
import type { PartyLayout } from "~/components/party-layout-controls";
import type {
    Flip7ClientOutgoing,
    Flip7Connection,
} from "~/game/flip-7/connection";
import { createActionLock } from "~/game/use-action-lock";

interface Flip7RoomProps {
    roomId: string;
    initialLayout?: PartyLayout;
    playerId: string | null;
    isHost: boolean;
    connection: Flip7Connection;
    onEndGame: () => void;
    onReturnToLobby: () => void;
}

export function Flip7Room(props: Flip7RoomProps) {
    const layout = () => props.initialLayout ?? "table";
    const controller = () => layout() === "controller";
    const view = () => props.connection.view();
    const actionLock = createActionLock(view, () => props.connection.error());
    const send = (message: Flip7ClientOutgoing) => {
        if (!props.playerId) return;
        actionLock.run(() => props.connection.send(message));
    };
    const feed = createEventFeed(() => view()?.log, {
        holdMs: flip7HoldMs,
        maxBacklog: 12,
    });
    const nameOf = (id: string) =>
        view()?.players.find((player) => player.id === id)?.name ?? "Player";
    const heroName = (id: string) =>
        id === view()?.myId ? "You" : nameOf(id);
    const paced = createMemo(() => {
        const current = view();
        return current
            ? paceFlip7View(current, feed.revealedSeq(), heroName)
            : null;
    });
    const me = () =>
        paced()?.players.find((player) => player.id === view()?.myId) ?? null;
    const settledPhase = () => {
        const current = view();
        const pace = paced();
        if (!current || !pace) return null;
        if (
            (current.phase === "round_over" || current.phase === "game_over") &&
            !pace.roundSettled
        )
            return "turn";
        return current.phase;
    };
    const ready = () => paced()?.caughtUp ?? false;
    const myTurn = () =>
        ready() &&
        ((view()?.canHit ?? false) ||
            (view()?.canStay ?? false) ||
            (view()?.requiresMyTargetChoice ?? false));

    return (
        <GameStage
            testId="flip-7-room"
            title="FLIP 7"
            layout={layout()}
            meta={
                <Show when={view()}>
                    {(current) => (
                        <>
                            ROUND {current().roundNumber} · TARGET{" "}
                            {current().targetScore}
                        </>
                    )}
                </Show>
            }
            actions={
                <Show when={props.isHost && view()?.phase !== "game_over"}>
                    <TableButton
                        size="compact"
                        tone="paper"
                        class="px-3"
                        onClick={props.onEndGame}
                    >
                        END GAME
                    </TableButton>
                </Show>
            }
            toast={
                <GameToast
                    message={props.connection.error()}
                    onDismiss={props.connection.clearError}
                />
            }
            table={
                <Show
                    when={view() && paced() ? { current: view()!, pace: paced()! } : null}
                    fallback={
                        <p role="status" class="p-4 font-bebas text-xl">
                            Connecting to the game…
                        </p>
                    }
                >
                    {(state) => (
                        <Flip7Table
                            view={state().current}
                            paced={state().pace}
                            heroId={state().current.myId}
                            mode={controller() ? "controller" : "table"}
                            targeting={
                                state().current.requiresMyTargetChoice &&
                                state().current.targetChoice &&
                                ready()
                                    ? {
                                          validIds: state().current.validTargetIds,
                                          card: state().current.targetChoice!.card,
                                          disabled: actionLock.pending(),
                                          onPick: (targetId) =>
                                              send({
                                                  type: "flip_7:choose_target",
                                                  data: { targetId },
                                              }),
                                      }
                                    : null
                            }
                        />
                    )}
                </Show>
            }
            feed={
                <Show when={view()}>
                    {(current) => (
                        <PlayByPlay
                            testId="flip-7-feed"
                            entries={current().log}
                            revealedSeq={feed.revealedSeq()}
                            rows={7}
                            class="max-lg:!h-[calc(3*1.75rem+1.75rem+4px)]"
                            render={(event) =>
                                describeFlip7Event(
                                    event,
                                    current().players,
                                    current().myId,
                                )
                            }
                        />
                    )}
                </Show>
            }
            dock={
                <Show when={view()}>
                    {(current) => (
                        <section
                            aria-label="Your controls"
                            class={`flex min-h-[184px] flex-col gap-2 border-[3px] border-ink p-3 transition-colors ${myTurn() ? "bg-cream shadow-[6px_6px_0_#c0261a]" : "bg-kraft shadow-ink"}`}
                        >
                            <Switch>
                                <Match when={settledPhase() === "game_over"}>
                                    <h2 class="font-bebas text-2xl leading-none tracking-wide">
                                        FINAL SCORES
                                    </h2>
                                    <Flip7Results view={current()} />
                                    <Show
                                        when={props.isHost}
                                        fallback={
                                            <p class="text-sm">
                                                Waiting for the host to return
                                                to the lobby.
                                            </p>
                                        }
                                    >
                                        <TableButton
                                            tone="navy"
                                            class="w-full"
                                            onClick={props.onReturnToLobby}
                                        >
                                            RETURN TO LOBBY
                                        </TableButton>
                                    </Show>
                                </Match>
                                <Match when={settledPhase() === "round_over"}>
                                    <h2 class="font-bebas text-2xl leading-none tracking-wide">
                                        ROUND {current().roundNumber} SCORES
                                    </h2>
                                    <Flip7Results view={current()} />
                                    <Show
                                        when={props.isHost}
                                        fallback={
                                            <p class="text-sm">
                                                Waiting for the host to deal
                                                the next round.
                                            </p>
                                        }
                                    >
                                        <TableButton
                                            tone="navy"
                                            class="w-full"
                                            disabled={actionLock.pending()}
                                            onClick={() =>
                                                send({
                                                    type: "flip_7:next_round",
                                                    data: {},
                                                })
                                            }
                                        >
                                            NEXT ROUND
                                        </TableButton>
                                    </Show>
                                </Match>
                                <Match
                                    when={
                                        current().requiresMyTargetChoice &&
                                        current().targetChoice &&
                                        ready()
                                    }
                                >
                                    <div class="flex flex-1 items-center gap-3">
                                        <Flip7ActionArt
                                            action={current().targetChoice!.card}
                                            class="h-16 w-16 shrink-0"
                                        />
                                        <div class="min-w-0">
                                            <p class="font-bebas text-2xl leading-none tracking-wide">
                                                YOU GOT{" "}
                                                {FLIP_7_ACTION_LABELS[current().targetChoice!.card]}
                                            </p>
                                            <p class="mt-1 text-sm leading-snug">
                                                {current().targetChoice!.card === "freeze"
                                                    ? "Tap a player: they bank their points and sit out the round."
                                                    : current().targetChoice!.card === "flip_three"
                                                      ? "Tap a player: they must take three cards in a row."
                                                      : "Tap a player to give your extra Second Chance to."}
                                            </p>
                                        </div>
                                    </div>
                                    <p class="border-t-2 border-dashed border-ink/30 pt-2 font-bebas text-sm tracking-[.18em] text-tomato">
                                        ↑ TAP A HIGHLIGHTED PLAYER
                                    </p>
                                </Match>
                                <Match
                                    when={
                                        settledPhase() === "turn" &&
                                        (current().canHit || current().canStay)
                                    }
                                >
                                    <div class="flex items-baseline justify-between gap-2">
                                        <p class="font-bebas text-2xl leading-none tracking-wide">
                                            YOUR TURN
                                        </p>
                                        <p class="font-bebas text-lg leading-none tracking-wide">
                                            STAY BANKS{" "}
                                            <span class="text-teal">
                                                {me()?.roundScore ?? 0}
                                            </span>
                                        </p>
                                    </div>
                                    <p class="flex h-6 items-center gap-1 overflow-hidden text-sm">
                                        <Show
                                            when={bustRisk(me()?.cards ?? []).length}
                                            fallback={
                                                <span>
                                                    No numbers yet: a hit can't
                                                    bust you.
                                                </span>
                                            }
                                        >
                                            <span class="shrink-0">Busts on:</span>
                                            <For each={bustRisk(me()?.cards ?? [])}>
                                                {(value) => (
                                                    <span class="flex h-5 min-w-5 items-center justify-center border border-ink bg-tomato px-0.5 font-bebas text-sm leading-none text-cream">
                                                        {value}
                                                    </span>
                                                )}
                                            </For>
                                            <Show when={me()?.hasSecondChance}>
                                                <span class="shrink-0 text-teal">
                                                    · Second Chance saves one
                                                </span>
                                            </Show>
                                        </Show>
                                    </p>
                                    <div class="mt-auto grid grid-cols-2 gap-3">
                                        <TableButton
                                            tone="navy"
                                            disabled={
                                                !current().canHit ||
                                                actionLock.pending() ||
                                                !ready()
                                            }
                                            onClick={() =>
                                                send({
                                                    type: "flip_7:hit",
                                                    data: {},
                                                })
                                            }
                                        >
                                            HIT
                                        </TableButton>
                                        <TableButton
                                            tone="sun"
                                            disabled={
                                                !current().canStay ||
                                                actionLock.pending() ||
                                                !ready()
                                            }
                                            onClick={() =>
                                                send({
                                                    type: "flip_7:stay",
                                                    data: {},
                                                })
                                            }
                                        >
                                            STAY
                                        </TableButton>
                                    </div>
                                </Match>
                                <Match when={true}>
                                    <div class="flex flex-1 flex-col justify-center gap-1 border-2 border-dashed border-ink/50 px-3">
                                        <p class="flex items-center gap-1.5 font-bebas text-xl leading-none tracking-wide">
                                            <Show
                                                when={paced()?.activeId}
                                                fallback={<>DEALING…</>}
                                            >
                                                {(id) => (
                                                    <>
                                                        <Show
                                                            when={id() !== current().myId}
                                                            fallback={<>YOUR CARDS ARE COMING…</>}
                                                        >
                                                            WAITING FOR
                                                            <PlayerTag
                                                                id={id()}
                                                                name={nameOf(id())}
                                                                index={current().players.findIndex(
                                                                    (player) =>
                                                                        player.id === id(),
                                                                )}
                                                            />
                                                        </Show>
                                                    </>
                                                )}
                                            </Show>
                                        </p>
                                        <p class="text-sm text-ink/70">
                                            {current().phase === "awaiting_target" &&
                                            current().targetChoice
                                                ? `Choosing who gets ${FLIP_7_ACTION_LABELS[current().targetChoice!.card]}.`
                                                : me()?.status === "active"
                                                  ? "Each turn: HIT to take a card from the deck, or STAY to bank your points."
                                                  : me()?.status === "busted"
                                                    ? "You busted this round. Watch the others push their luck."
                                                    : "Your points are banked. Watch the others push their luck."}
                                        </p>
                                    </div>
                                </Match>
                            </Switch>
                            <Show when={!controller()}>
                                <details class="border-t-2 border-ink/20 pt-1 text-sm">
                                    <summary class="flex h-8 cursor-pointer items-center font-bebas tracking-wider">
                                        SCORING & CARDS
                                    </summary>
                                    <div class="space-y-2 pb-1">
                                        <p>
                                            Seven different numbers earns +15
                                            and ends the round. A duplicate
                                            number busts you to zero.
                                        </p>
                                        <p>
                                            Numbers add up, ×2 doubles them,
                                            then bonuses are added. Stay to bank
                                            your points.
                                        </p>
                                        <p>
                                            Freeze banks a player's cards. Flip
                                            Three makes them take three cards.
                                            Second Chance saves one duplicate.
                                        </p>
                                    </div>
                                </details>
                            </Show>
                        </section>
                    )}
                </Show>
            }
        />
    );
}
