import { createEffect, createSignal, untrack, For, Match, Show, Switch } from "solid-js";
import { TableButton } from "~/components/casino/table-button";
import { GameStage, PlayerTag } from "~/components/game-table/game-stage";
import { GameToast } from "~/components/game-table/game-toast";
import { PlayByPlay } from "~/components/game-table/play-by-play";
import { createEventFeed } from "~/components/game-table/event-feed";
import { describeSpicyEvent, nextClaimHint, SpicyTable } from "./spicy-table";
import { SpiceArt, SPICE_LABELS, spicyCardLabel, TrophyArt } from "./spicy-card";
import { spicyTableViewFromPlayer } from "~/game/spicy/table-view";
import type { SpiceType, SpicyCard } from "~/game/spicy";
import type {
    SpicyConnection,
    SpicyClientOutgoing,
} from "~/game/spicy/connection";
import type { PartyLayout } from "~/components/party-layout-controls";
import { createActionLock } from "~/game/use-action-lock";

interface SpicyRoomProps {
    roomId: string;
    playerId: string | null;
    isHost: boolean;
    initialLayout?: PartyLayout;
    connection: SpicyConnection;
    onEndGame: () => void;
    onReturnToLobby: () => void;
}

export function SpicyRoom(props: SpicyRoomProps) {
    const view = () => props.connection.view();
    const [selectedId, setSelectedId] = createSignal<string | null>(null);
    const [number, setNumber] = createSignal(1);
    const [spice, setSpice] = createSignal<SpiceType>("chili");
    const selected = () =>
        view()?.myHand.find((card) => card.id === selectedId());
    const feed = createEventFeed(() => view()?.log, {
        holdMs: (event) =>
            event.type === "challenge_resolved"
                ? 2400
                : event.type === "trophy_awarded"
                  ? 2400
                  : 1100,
    });
    createEffect(
        () => view(),
        (current) =>
            untrack(() => {
                if (!current) return;
                if (!current.myHand.some((card) => card.id === selectedId()))
                    setSelectedId(current.myHand[0]?.id ?? null);
                if (!current.allowedDeclarationNumbers.includes(number()))
                    setNumber(current.allowedDeclarationNumbers[0] ?? 1);
                if (!current.allowedDeclarationSpices.includes(spice()))
                    setSpice(current.allowedDeclarationSpices[0] ?? "chili");
            }),
    );
    const actionLock = createActionLock(view, () => props.connection.error());
    const send = (message: SpicyClientOutgoing) => {
        actionLock.run(() => props.connection.send(message));
    };
    const play = () => {
        const card = selected();
        if (!card || !view()?.canPlayCard) return;
        send({
            type: "spicy:play_card",
            data: {
                cardId: card.id,
                declaredNumber: number(),
                declaredSpice: spice(),
            },
        });
    };
    const nameOf = (id: string) =>
        view()?.players.find((player) => player.id === id)?.name ?? "Player";
    const pickCard = (card: SpicyCard) => {
        setSelectedId(card.id);
        const current = view();
        if (!current || card.kind !== "standard") return;
        if (current.allowedDeclarationNumbers.includes(card.number))
            setNumber(card.number);
        if (current.allowedDeclarationSpices.includes(card.spice))
            setSpice(card.spice);
    };
    const honest = () => {
        const card = selected();
        if (!card) return true;
        const numberOk =
            card.kind === "wild_number" ||
            (card.kind === "standard" && card.number === number());
        const spiceOk =
            card.kind === "wild_spice" ||
            (card.kind === "standard" && card.spice === spice());
        return numberOk && spiceOk;
    };
    return (
        <GameStage
            testId="spicy-room"
            title="SPICY"
            layout={props.initialLayout}
            meta={`ROOM ${props.roomId.toUpperCase()} · ${view()?.trophiesRemaining ?? "—"} TROPHIES LEFT`}
            actions={
                <Show when={props.isHost && view()?.phase !== "game_over"}>
                    <TableButton
                        onClick={props.onEndGame}
                        tone="paper"
                        size="compact"
                        class="px-3"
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
                    when={view()}
                    fallback={
                        <p role="status" class="p-4 font-bebas text-xl">
                            Connecting to the game…
                        </p>
                    }
                >
                    {(current) => (
                        <SpicyTable
                            view={spicyTableViewFromPlayer(current())}
                            heroId={current().myId}
                        />
                    )}
                </Show>
            }
            feed={
                <Show when={view()}>
                    {(current) => (
                        <PlayByPlay
                            testId="spicy-feed"
                            entries={current().log}
                            revealedSeq={feed.revealedSeq()}
                            rows={6}
                            class="max-lg:!h-[calc(2*1.75rem+1.75rem+4px)]"
                            render={(event) =>
                                describeSpicyEvent(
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
                            class={`flex min-h-[262px] flex-col gap-2 border-[3px] border-ink p-3 shadow-ink transition-colors ${current().isMyTurn || current().canConfirmLastCard ? "bg-cream shadow-[6px_6px_0_#c0261a]" : "bg-kraft"}`}
                        >
                            <Show
                                when={current().phase !== "game_over"}
                                fallback={
                                    <>
                                        <h2 class="font-bebas text-2xl leading-none tracking-wide">
                                            FINAL SCORES
                                        </h2>
                                        <ol class="space-y-1">
                                            <For
                                                each={[...(current().finalScores ?? [])].sort(
                                                    (a, b) => b.points - a.points,
                                                )}
                                            >
                                                {(score) => (
                                                    <li class="flex items-center justify-between gap-2 border-b border-line pb-1 text-sm">
                                                        <span class="flex min-w-0 items-center gap-1">
                                                            <Show
                                                                when={current().winners?.includes(
                                                                    score.playerId,
                                                                )}
                                                            >
                                                                <TrophyArt class="h-4 w-4" />
                                                            </Show>
                                                            <PlayerTag
                                                                id={score.playerId}
                                                                name={nameOf(score.playerId)}
                                                                index={current().players.findIndex(
                                                                    (player) =>
                                                                        player.id ===
                                                                        score.playerId,
                                                                )}
                                                                you={score.playerId === current().myId}
                                                            />
                                                        </span>
                                                        <span class="font-bebas text-lg leading-none">
                                                            {score.points} PTS
                                                        </span>
                                                    </li>
                                                )}
                                            </For>
                                        </ol>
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
                                                    class="w-full"
                                                    tone="navy"
                                                    onClick={props.onReturnToLobby}
                                                >
                                                    RETURN TO LOBBY
                                                </TableButton>
                                            </Show>
                                        </div>
                                    </>
                                }
                            >
                                <p class="flex h-5 items-baseline justify-between font-bebas text-lg leading-none tracking-wide">
                                    <span>YOUR HAND · {current().myHand.length}</span>
                                    <Show when={current().canPlayCard && selected()}>
                                        <span
                                            class={honest() ? "text-teal" : "text-tomato"}
                                        >
                                            {honest() ? "HONEST" : "BLUFF"}
                                        </span>
                                    </Show>
                                </p>
                                <div class="flex h-[68px] gap-1.5 overflow-x-auto overflow-y-hidden pb-1">
                                    <For each={current().myHand} keyed={(card) => card.id}>
                                        {(card) => (
                                            <button
                                                type="button"
                                                aria-label={`Select ${spicyCardLabel(card())}`}
                                                aria-pressed={
                                                    selectedId() === card().id
                                                        ? "true"
                                                        : "false"
                                                }
                                                disabled={!current().canPlayCard}
                                                onClick={() => pickCard(card())}
                                                class={`relative flex h-[62px] w-11 shrink-0 flex-col items-center justify-between border-2 border-ink bg-card px-0.5 py-0.5 text-ink shadow-ink-sm transition-transform disabled:cursor-default focus-visible:outline-2 focus-visible:outline-navy ${selectedId() === card().id && current().canPlayCard ? "-translate-y-1 bg-sun" : ""}`}
                                            >
                                                <span class="self-start font-bebas text-base leading-none">
                                                    {card().kind === "standard"
                                                        ? (card() as Extract<SpicyCard, { kind: "standard" }>).number
                                                        : "★"}
                                                </span>
                                                <SpiceArt
                                                    spice={
                                                        card().kind === "standard"
                                                            ? (card() as Extract<SpicyCard, { kind: "standard" }>).spice
                                                            : (card().kind as "wild_number" | "wild_spice")
                                                    }
                                                    class="h-7 w-7"
                                                />
                                                <span class="font-bebas text-[9px] leading-none">
                                                    {card().kind === "wild_number"
                                                        ? "ANY #"
                                                        : card().kind === "wild_spice"
                                                          ? "ANY SPICE"
                                                          : SPICE_LABELS[
                                                                (card() as Extract<SpicyCard, { kind: "standard" }>).spice
                                                            ].toUpperCase()}
                                                </span>
                                            </button>
                                        )}
                                    </For>
                                </div>
                                <Switch>
                                    <Match when={current().canPlayCard}>
                                        <div class="flex h-9 items-center gap-1 overflow-x-auto">
                                            <span class="shrink-0 font-bebas text-base leading-none tracking-wide">
                                                SAY
                                            </span>
                                            <For each={current().allowedDeclarationNumbers}>
                                                {(value) => (
                                                    <button
                                                        type="button"
                                                        aria-label={`Claim number ${value}`}
                                                        aria-pressed={
                                                            number() === value ? "true" : "false"
                                                        }
                                                        onClick={() => setNumber(value)}
                                                        class={`h-9 min-w-8 shrink-0 border-2 border-ink font-bebas text-xl leading-none shadow-ink-sm focus-visible:outline-2 focus-visible:outline-navy ${number() === value ? "bg-navy text-cream" : "bg-cream"}`}
                                                    >
                                                        {value}
                                                    </button>
                                                )}
                                            </For>
                                            <span class="mx-1 h-6 w-px shrink-0 bg-ink/40" />
                                            <For each={current().allowedDeclarationSpices}>
                                                {(value) => (
                                                    <button
                                                        type="button"
                                                        aria-label={`Claim ${SPICE_LABELS[value]}`}
                                                        aria-pressed={
                                                            spice() === value ? "true" : "false"
                                                        }
                                                        onClick={() => setSpice(value)}
                                                        class={`flex h-9 w-9 shrink-0 items-center justify-center border-2 border-ink shadow-ink-sm focus-visible:outline-2 focus-visible:outline-navy ${spice() === value ? "bg-sun" : "bg-cream"}`}
                                                    >
                                                        <SpiceArt spice={value} class="h-7 w-7" />
                                                    </button>
                                                )}
                                            </For>
                                        </div>
                                        <div class="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-2">
                                            <TableButton
                                                disabled={
                                                    !selected() ||
                                                    actionLock.pending() ||
                                                    !current().allowedDeclarationNumbers.includes(number()) ||
                                                    !current().allowedDeclarationSpices.includes(spice())
                                                }
                                                tone="navy"
                                                onClick={play}
                                            >
                                                PLAY FACE DOWN
                                            </TableButton>
                                            <TableButton
                                                disabled={!current().canPass || actionLock.pending()}
                                                onClick={() =>
                                                    send({ type: "spicy:pass", data: {} })
                                                }
                                            >
                                                PASS + DRAW
                                            </TableButton>
                                        </div>
                                    </Match>
                                    <Match when={current().canConfirmLastCard}>
                                        <p class="text-sm leading-snug">
                                            <strong>
                                                {nameOf(current().pendingLastCardPlayerId ?? "")}
                                            </strong>{" "}
                                            played their last card. Accept it, or call the bluff below.
                                        </p>
                                        <TableButton
                                            tone="teal"
                                            disabled={actionLock.pending()}
                                            onClick={() =>
                                                send({ type: "spicy:confirm_last_card", data: {} })
                                            }
                                        >
                                            ACCEPT LAST CARD
                                        </TableButton>
                                    </Match>
                                    <Match when={true}>
                                        <div class="flex h-[88px] flex-col justify-center gap-1 border-2 border-dashed border-ink/50 px-2">
                                            <p class="flex items-center gap-1.5 font-bebas text-lg leading-none tracking-wide">
                                                <Show
                                                    when={current().phase === "last_card_window"}
                                                    fallback={
                                                        <>
                                                            WAITING FOR
                                                            <PlayerTag
                                                                id={current().currentPlayerId}
                                                                name={nameOf(current().currentPlayerId)}
                                                                index={current().players.findIndex(
                                                                    (player) =>
                                                                        player.id ===
                                                                        current().currentPlayerId,
                                                                )}
                                                            />
                                                        </>
                                                    }
                                                >
                                                    WAITING ON THE LAST CARD
                                                </Show>
                                            </p>
                                            <p class="text-sm text-ink/70">
                                                {nextClaimHint(current().stackTop)}
                                            </p>
                                        </div>
                                    </Match>
                                </Switch>
                                <div class="mt-auto grid h-12 grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2">
                                    <span class="flex w-[4.75rem] flex-col font-bebas text-base leading-none tracking-wide">
                                        <span>CALL</span>
                                        <span class="truncate text-tomato">
                                            {current().stackTop
                                                ? nameOf(current().stackTop!.ownerId)
                                                : "BLUFF"}
                                        </span>
                                    </span>
                                    <TableButton
                                        label="Challenge number"
                                        tone="tomato"
                                        size="compact"
                                        class="h-12"
                                        disabled={!current().canChallenge || actionLock.pending()}
                                        onClick={() =>
                                            send({ type: "spicy:challenge", data: { trait: "number" } })
                                        }
                                    >
                                        NUMBER {current().stackTop?.declaredNumber ?? ""}
                                    </TableButton>
                                    <TableButton
                                        label="Challenge spice"
                                        tone="tomato"
                                        size="compact"
                                        class="flex h-12 items-center justify-center gap-1"
                                        disabled={!current().canChallenge || actionLock.pending()}
                                        onClick={() =>
                                            send({ type: "spicy:challenge", data: { trait: "spice" } })
                                        }
                                    >
                                        SPICE
                                        <Show when={current().stackTop}>
                                            {(top) => (
                                                <SpiceArt
                                                    spice={top().declaredSpice}
                                                    class="h-6 w-6"
                                                />
                                            )}
                                        </Show>
                                    </TableButton>
                                </div>
                            </Show>
                        </section>
                    )}
                </Show>
            }
        />
    );
}
