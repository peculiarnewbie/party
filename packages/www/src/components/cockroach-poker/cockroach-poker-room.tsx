import { createEffect, createSignal, For, Match, Show, Switch } from "solid-js";
import type { JSX } from "@solidjs/web";
import { TableButton } from "~/components/casino/table-button";
import { GameStage, PlayerTag } from "~/components/game-table/game-stage";
import { GameToast } from "~/components/game-table/game-toast";
import { PlayByPlay } from "~/components/game-table/play-by-play";
import { createEventFeed } from "~/components/game-table/event-feed";
import {
    CockroachPokerTable,
    describeCockroachEvent,
} from "./cockroach-poker-table";
import { CREATURE_LABELS, groupCreatures } from "./creatures";
import { CreatureArt } from "./creature-card";
import { CREATURE_TYPES } from "~/game/cockroach-poker/schemas";
import type {
    CockroachPokerPlayerView,
    CreatureType,
} from "~/game/cockroach-poker/schemas";
import type {
    CockroachPokerConnection,
    CockroachPokerClientOutgoing,
} from "~/game/cockroach-poker/connection";
import type { CockroachPokerTableView } from "~/game/cockroach-poker/table-view";
import type { PartyLayout } from "~/components/party-layout-controls";
import { createActionLock } from "~/game/use-action-lock";

interface CockroachPokerRoomProps {
    roomId: string;
    playerId: string | null;
    isHost: boolean;
    initialLayout?: PartyLayout;
    connection: CockroachPokerConnection;
    onEndGame: () => void;
    onReturnToLobby: () => void;
}

export function tableViewFromPlayer(
    current: CockroachPokerPlayerView,
): CockroachPokerTableView {
    const chain = current.offerChain;
    return {
        phase: current.phase,
        activePlayerId: current.activePlayerId,
        players: current.players,
        loserId: current.loserId,
        loseReason: current.loseReason,
        lastResult: current.lastResult,
        log: current.log,
        offerChain: chain
            ? {
                  currentOffererId: chain.currentOffererId,
                  currentReceiverId: chain.currentReceiverId,
                  currentClaim: chain.currentClaim,
                  seenByPlayerIds: chain.seenByPlayerIds,
                  receiverPeeked: chain.seenByPlayerIds.includes(
                      chain.currentReceiverId,
                  ),
              }
            : null,
    };
}

export function CockroachPokerRoom(props: CockroachPokerRoomProps) {
    const view = () => props.connection.view();
    const [selectedCard, setSelectedCard] = createSignal<CreatureType | null>(
        null,
    );
    const [selectedTarget, setSelectedTarget] = createSignal<string | null>(
        null,
    );
    const [selectedClaim, setSelectedClaim] = createSignal<CreatureType | null>(
        null,
    );
    const peeked = () => view()?.offerChain?.peekedCard ?? null;
    const feed = createEventFeed(() => view()?.log, {
        holdMs: (event) =>
            event.type === "call_resolved"
                ? 2600
                : event.type === "card_peeked"
                  ? 900
                  : 1400,
    });
    createEffect(
        () => {
            const current = view();
            return JSON.stringify([
                current?.myId,
                current?.phase,
                current?.activePlayerId,
                current?.offerChain?.currentOffererId,
                current?.offerChain?.currentReceiverId,
                current?.myHand,
            ]);
        },
        () => {
            setSelectedCard(null);
            setSelectedTarget(null);
            setSelectedClaim(null);
        },
    );
    const actionLock = createActionLock(view, () => props.connection.error());
    const send = (message: CockroachPokerClientOutgoing) => {
        actionLock.run(() => props.connection.send(message));
    };
    const choosing = () => {
        const current = view();
        if (!current?.isMyTurn || current.phase === "game_over") return false;
        return current.phase === "offering" || !!peeked();
    };
    const validTargets = () => {
        const current = view();
        if (!current || !choosing()) return [];
        return current.phase === "offering"
            ? current.validOfferTargets
            : current.validPassTargets;
    };
    createEffect(
        () => {
            const target = selectedTarget();
            return target && !validTargets().includes(target) ? target : null;
        },
        (stale) => {
            if (stale) setSelectedTarget(null);
        },
    );
    const canSubmit = () =>
        !!selectedTarget() &&
        validTargets().includes(selectedTarget()!) &&
        !!selectedClaim() &&
        (view()?.phase === "offering" ? !!selectedCard() : !!peeked());
    const submit = () => {
        const current = view();
        const target = selectedTarget();
        const claim = selectedClaim();
        if (!current || !target || !claim || !canSubmit()) return;
        if (current.phase === "offering") {
            const card = selectedCard();
            if (!card) return;
            const cardIndex = current.myHand.indexOf(card);
            if (cardIndex < 0) return;
            send({
                type: "cockroach_poker:offer_card",
                data: { targetId: target, cardIndex, claim },
            });
        } else if (peeked()) {
            send({
                type: "cockroach_poker:peek_and_pass",
                data: { targetId: target, newClaim: claim },
            });
        }
    };
    const nameOf = (id: string) =>
        view()?.players.find((player) => player.id === id)?.name ?? "Player";
    const phaseLabel = () => {
        const current = view();
        if (!current) return "";
        if (current.phase === "game_over") return "RESULTS";
        return current.phase === "offering" ? "OFFERING" : "RESPONDING";
    };
    return (
        <GameStage
            testId="cockroach-poker-room"
            title="COCKROACH POKER"
            layout={props.initialLayout}
            meta={phaseLabel()}
            actions={
                <Show when={props.isHost && view()?.phase !== "game_over"}>
                    <TableButton
                        onClick={props.onEndGame}
                        tone="paper"
                        size="compact"
                        class="px-3"
                    >
                        END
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
                    when={view()}
                    fallback={
                        <p role="status" class="p-4 font-bebas text-xl">
                            Connecting to the game…
                        </p>
                    }
                >
                    {(current) => (
                        <CockroachPokerTable
                            view={tableViewFromPlayer(current())}
                            heroId={current().myId}
                            targeting={
                                choosing()
                                    ? {
                                          validIds: validTargets(),
                                          selectedId: selectedTarget(),
                                          onSelect: setSelectedTarget,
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
                            testId="cockroach-poker-feed"
                            entries={current().log}
                            revealedSeq={feed.revealedSeq()}
                            rows={6}
                            class="max-lg:!h-[calc(2*1.75rem+1.75rem+4px)]"
                            render={(event) =>
                                describeCockroachEvent(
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
                            class={`flex min-h-[236px] flex-col gap-2.5 border-[3px] border-ink p-3 shadow-ink transition-colors ${current().isMyTurn && current().phase !== "game_over" ? "bg-cream shadow-[6px_6px_0_#c0261a]" : "bg-kraft"}`}
                        >
                            <Switch>
                                <Match when={current().phase === "game_over"}>
                                    <p class="font-bebas text-3xl tracking-wide">
                                        {current().loserId
                                            ? current().loserId === current().myId
                                                ? "YOU LOSE"
                                                : "YOU WIN"
                                            : "GAME ENDED"}
                                    </p>
                                    <Show when={current().loserId}>
                                        {(id) => (
                                            <p class="text-sm">
                                                {nameOf(id())} collected{" "}
                                                {current().loseReason ===
                                                "four_of_a_kind"
                                                    ? "four of one creature"
                                                    : "too many bugs and ran out of cards"}
                                                .
                                            </p>
                                        )}
                                    </Show>
                                    <div class="mt-auto">
                                        <Show
                                            when={props.isHost}
                                            fallback={
                                                <p class="text-sm">
                                                    Waiting for the host to
                                                    return to the lobby.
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
                                    </div>
                                </Match>
                                <Match
                                    when={
                                        current().isMyTurn &&
                                        current().phase === "offering"
                                    }
                                >
                                    <DockLabel
                                        step="1"
                                        text="Pick a card to offer"
                                        value={
                                            selectedCard()
                                                ? CREATURE_LABELS[selectedCard()!]
                                                : null
                                        }
                                    />
                                    <HandRow
                                        hand={current().myHand}
                                        selected={selectedCard()}
                                        onSelect={setSelectedCard}
                                    />
                                    <DockLabel
                                        step="2"
                                        text="Say it's a…"
                                        value={
                                            selectedClaim()
                                                ? CREATURE_LABELS[selectedClaim()!]
                                                : null
                                        }
                                    />
                                    <ClaimRow
                                        selected={selectedClaim()}
                                        onSelect={setSelectedClaim}
                                    />
                                    <SubmitRow
                                        target={selectedTarget()}
                                        nameOf={nameOf}
                                        hint="3 · Tap a seat above"
                                        label="OFFER CARD"
                                        disabled={
                                            !canSubmit() || actionLock.pending()
                                        }
                                        onSubmit={submit}
                                    />
                                </Match>
                                <Match when={current().isMyTurn && peeked()}>
                                    {(card) => (
                                        <>
                                            <div class="flex items-center gap-3">
                                                <div
                                                    data-testid="cockroach-poker-private-peek"
                                                    class="flex shrink-0 animate-flip-in flex-col items-center border-2 border-ink bg-card px-2 py-1 shadow-ink-sm"
                                                >
                                                    <CreatureArt
                                                        creature={card()}
                                                        class="h-10 w-10"
                                                    />
                                                    <span class="font-bebas text-base leading-none">
                                                        {CREATURE_LABELS[card()]}
                                                    </span>
                                                </div>
                                                <p class="text-sm leading-snug">
                                                    <strong>
                                                        Only you can see this.
                                                    </strong>{" "}
                                                    Pass it to someone who
                                                    hasn't seen it, with a new
                                                    claim.
                                                </p>
                                            </div>
                                            <DockLabel
                                                step="1"
                                                text="Say it's a…"
                                                value={
                                                    selectedClaim()
                                                        ? CREATURE_LABELS[
                                                              selectedClaim()!
                                                          ]
                                                        : null
                                                }
                                            />
                                            <ClaimRow
                                                selected={selectedClaim()}
                                                onSelect={setSelectedClaim}
                                            />
                                            <SubmitRow
                                                target={selectedTarget()}
                                                nameOf={nameOf}
                                                hint="2 · Tap a glowing seat"
                                                label="PASS CARD"
                                                disabled={
                                                    !canSubmit() ||
                                                    actionLock.pending()
                                                }
                                                onSubmit={submit}
                                            />
                                        </>
                                    )}
                                </Match>
                                <Match
                                    when={
                                        current().isMyTurn &&
                                        current().offerChain
                                    }
                                >
                                    {(chain) => (
                                        <>
                                            <div class="flex items-center gap-3">
                                                <span class="flex shrink-0 flex-col items-center border-2 border-ink bg-card px-2 py-1 shadow-ink-sm">
                                                    <CreatureArt
                                                        creature={
                                                            chain().currentClaim
                                                        }
                                                        class="h-10 w-10"
                                                    />
                                                    <span class="font-bebas text-base leading-none">
                                                        {
                                                            CREATURE_LABELS[
                                                                chain()
                                                                    .currentClaim
                                                            ]
                                                        }
                                                    </span>
                                                </span>
                                                <div>
                                                    <h2 class="font-bebas text-2xl leading-none tracking-wide">
                                                        Call the claim
                                                    </h2>
                                                    <p class="text-sm leading-snug">
                                                        {nameOf(
                                                            chain()
                                                                .currentOffererId,
                                                        )}{" "}
                                                        says it's a{" "}
                                                        <strong>
                                                            {
                                                                CREATURE_LABELS[
                                                                    chain()
                                                                        .currentClaim
                                                                ]
                                                            }
                                                        </strong>
                                                        . Right call: they take
                                                        it. Wrong: you do.
                                                    </p>
                                                </div>
                                            </div>
                                            <div class="grid grid-cols-2 gap-3">
                                                <TableButton
                                                    tone="teal"
                                                    disabled={actionLock.pending()}
                                                    onClick={() =>
                                                        send({
                                                            type: "cockroach_poker:call_true",
                                                            data: {},
                                                        })
                                                    }
                                                >
                                                    TRUE
                                                </TableButton>
                                                <TableButton
                                                    tone="tomato"
                                                    disabled={actionLock.pending()}
                                                    onClick={() =>
                                                        send({
                                                            type: "cockroach_poker:call_false",
                                                            data: {},
                                                        })
                                                    }
                                                >
                                                    FALSE
                                                </TableButton>
                                            </div>
                                            <Show
                                                when={!chain().mustAccept}
                                                fallback={
                                                    <p class="mt-auto border-2 border-dashed border-ink px-2 py-2 text-center font-bebas text-base tracking-wide">
                                                        EVERYONE HAS SEEN IT ·
                                                        YOU MUST CALL
                                                    </p>
                                                }
                                            >
                                                <TableButton
                                                    tone="cream"
                                                    disabled={actionLock.pending()}
                                                    class="mt-auto w-full"
                                                    onClick={() =>
                                                        send({
                                                            type: "cockroach_poker:peek_card",
                                                            data: {},
                                                        })
                                                    }
                                                >
                                                    PEEK & PASS
                                                </TableButton>
                                            </Show>
                                        </>
                                    )}
                                </Match>
                                <Match when={true}>
                                    <p class="flex items-center gap-1.5 font-bebas text-xl leading-none tracking-wide">
                                        WAITING FOR
                                        <PlayerTag
                                            id={current().activePlayerId}
                                            name={nameOf(
                                                current().activePlayerId,
                                            )}
                                            index={current().players.findIndex(
                                                (player) =>
                                                    player.id ===
                                                    current().activePlayerId,
                                            )}
                                        />
                                    </p>
                                    <Show when={peeked()}>
                                        {(card) => (
                                            <p class="flex items-center gap-2 text-sm">
                                                <CreatureArt
                                                    creature={card()}
                                                    class="h-7 w-7"
                                                />
                                                You know the card in play is
                                                a{" "}
                                                <strong>
                                                    {CREATURE_LABELS[card()]}
                                                </strong>
                                                .
                                            </p>
                                        )}
                                    </Show>
                                    <DockLabel text="Your hand" value={null} />
                                    <HandRow hand={current().myHand} />
                                </Match>
                            </Switch>
                        </section>
                    )}
                </Show>
            }
        />
    );
}

function DockLabel(props: { step?: string; text: string; value: string | null }) {
    return (
        <p class="flex h-5 items-baseline justify-between font-bebas text-lg leading-none tracking-wide">
            <span>
                <Show when={props.step}>{props.step} · </Show>
                {props.text}
            </span>
            <span class="text-tomato">{props.value}</span>
        </p>
    );
}

function HandRow(props: {
    hand: readonly CreatureType[];
    selected?: CreatureType | null;
    onSelect?: (creature: CreatureType) => void;
}) {
    return (
        <div
            data-testid={props.onSelect ? "cockroach-poker-hand" : undefined}
            class="grid h-12 grid-cols-8 gap-1"
        >
            <For
                each={groupCreatures(props.hand)}
                keyed={(group) => group.creature}
                fallback={
                    <span class="col-span-8 self-center text-sm">
                        No cards left.
                    </span>
                }
            >
                {(group) => (
                    <CreatureChoice
                        creature={group().creature}
                        count={group().count}
                        selected={props.selected === group().creature}
                        onClick={
                            props.onSelect
                                ? () => props.onSelect!(group().creature)
                                : undefined
                        }
                    />
                )}
            </For>
        </div>
    );
}

function ClaimRow(props: {
    selected: CreatureType | null;
    onSelect: (creature: CreatureType) => void;
}) {
    return (
        <div data-testid="cockroach-poker-claim" class="grid h-12 grid-cols-8 gap-1">
            <For each={CREATURE_TYPES}>
                {(creature) => (
                    <CreatureChoice
                        creature={creature}
                        selected={props.selected === creature}
                        onClick={() => props.onSelect(creature)}
                    />
                )}
            </For>
        </div>
    );
}

function CreatureChoice(props: {
    creature: CreatureType;
    count?: number;
    selected: boolean;
    onClick?: () => void;
}) {
    const inner = (): JSX.Element => (
        <>
            <CreatureArt creature={props.creature} class="h-8 w-8" />
            <Show when={props.count !== undefined}>
                <span class="absolute -right-1 -top-1 min-w-[1.2em] rounded-full border border-ink bg-sun px-0.5 text-center font-bebas text-xs leading-tight">
                    {props.count}
                </span>
            </Show>
        </>
    );
    const base =
        "relative flex items-center justify-center border-2 border-ink shadow-ink-sm";
    return (
        <Show
            when={props.onClick}
            fallback={
                <span
                    aria-label={`${CREATURE_LABELS[props.creature]} ×${props.count ?? 1}`}
                    class={`${base} bg-card`}
                >
                    {inner()}
                </span>
            }
        >
            <button
                type="button"
                aria-label={CREATURE_LABELS[props.creature]}
                aria-pressed={props.selected ? "true" : "false"}
                onClick={() => props.onClick?.()}
                class={`${base} transition-transform focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy ${props.selected ? "-translate-y-0.5 bg-sun" : "bg-card"}`}
            >
                {inner()}
            </button>
        </Show>
    );
}

function SubmitRow(props: {
    target: string | null;
    nameOf: (id: string) => string;
    hint: string;
    label: string;
    disabled: boolean;
    onSubmit: () => void;
}) {
    return (
        <div class="mt-auto grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
            <p
                class={`flex h-12 items-center truncate border-2 px-2 font-bebas text-lg leading-none tracking-wide ${props.target ? "border-ink bg-navy text-cream" : "border-dashed border-ink/60 text-ink/70"}`}
            >
                {props.target ? `TO ${props.nameOf(props.target).toUpperCase()}` : props.hint}
            </p>
            <TableButton
                tone="navy"
                disabled={props.disabled}
                onClick={props.onSubmit}
                class="px-4"
            >
                {props.label}
            </TableButton>
        </div>
    );
}
