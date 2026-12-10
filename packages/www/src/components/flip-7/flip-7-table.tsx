import { createMemo, For, Match, Show, Switch } from "solid-js";
import type { JSX } from "@solidjs/web";
import { AnimatedNumber } from "~/components/casino/animated-number";
import { PlayerAvatar } from "~/components/casino/player-avatar";
import {
    PlayerTag,
    SeatStamp,
    TurnTimerDots,
} from "~/components/game-table/game-stage";
import {
    Flip7ActionArt,
    Flip7CardFace,
    FLIP_7_ACTION_LABELS,
    FLIP_7_ACTION_NAMES,
} from "./flip-7-card";
import type {
    Flip7ActionCardType,
    Flip7Card,
    Flip7CardView,
    Flip7LogEvent,
    Flip7PlayerInfo,
} from "~/game/flip-7/schemas";
import type { Flip7TableView } from "~/game/flip-7/table-view";

type LogEntry = Flip7TableView["log"][number];

type Tone = "sun" | "tomato" | "teal" | "navy" | "cream" | "ink";

type Stamp = { key: string; label: string; tone: Tone };

export interface Flip7Targeting {
    validIds: readonly string[];
    card: Flip7ActionCardType;
    onPick: (id: string) => void;
    disabled?: boolean;
}

export interface PacedFlip7 {
    players: Flip7PlayerInfo[];
    deckCount: number;
    caughtUp: boolean;
    roundSettled: boolean;
    activeId: string | null;
    spotlight: LogEntry | null;
    stamps: Map<string, Stamp>;
}

export const FLIP_7_HOLD_MS: Record<Flip7LogEvent["type"], number> = {
    round_started: 800,
    card_drawn: 750,
    busted: 1700,
    second_chance_used: 1500,
    target_required: 1000,
    action_played: 1600,
    second_chance_discarded: 1000,
    stayed: 1000,
    flip7: 2400,
    deck_reshuffled: 1200,
    round_over: 2200,
    game_over: 2000,
};

export function flip7HoldMs(event: Flip7LogEvent): number {
    return FLIP_7_HOLD_MS[event.type];
}

export function flip7CardView(card: Flip7Card): {
    view: Flip7CardView;
    action?: Flip7ActionCardType;
} {
    switch (card.type) {
        case "number":
            return {
                view: {
                    kind: "number",
                    label: `${card.value}`,
                    value: card.value,
                },
            };
        case "bonus":
            return {
                view: {
                    kind: "bonus",
                    label: `+${card.value}`,
                    value: card.value,
                },
            };
        case "multiplier":
            return { view: { kind: "multiplier", label: "x2", value: 2 } };
        case "action":
            return {
                view: { kind: "action", label: "", value: null },
                action: card.action,
            };
    }
}

export function flip7CardName(card: Flip7Card): string {
    switch (card.type) {
        case "number":
            return `${card.value}`;
        case "bonus":
            return `+${card.value}`;
        case "multiplier":
            return "×2";
        case "action":
            return FLIP_7_ACTION_NAMES[card.action];
    }
}

function scoreCards(cards: readonly Flip7CardView[], status: string): number {
    if (status === "busted") return 0;
    let numbers = 0;
    let bonus = 0;
    let doubled = false;
    for (const card of cards) {
        if (card.kind === "number") numbers += card.value ?? 0;
        else if (card.kind === "bonus") bonus += card.value ?? 0;
        else if (card.kind === "multiplier") doubled = true;
    }
    return (doubled ? numbers * 2 : numbers) + bonus;
}

function uniqueNumbers(cards: readonly Flip7CardView[]): number {
    return new Set(
        cards
            .filter((card) => card.kind === "number")
            .map((card) => card.value),
    ).size;
}

function actorOf(event: Flip7LogEvent): string | null {
    switch (event.type) {
        case "card_drawn":
        case "busted":
        case "second_chance_used":
        case "second_chance_discarded":
        case "stayed":
        case "flip7":
            return event.playerId;
        case "target_required":
        case "action_played":
            return event.chooserPlayerId;
        default:
            return null;
    }
}

export function paceFlip7View(
    view: Flip7TableView,
    revealedSeq: number,
    nameOf: (id: string) => string,
): PacedFlip7 {
    const hiddenCards = new Map<string, number>();
    const heldStatus = new Set<string>();
    let hiddenDraws = 0;
    let hiddenCount = 0;
    let roundOverHidden = false;
    const bump = (id: string) =>
        hiddenCards.set(id, (hiddenCards.get(id) ?? 0) + 1);
    for (const entry of view.log) {
        if (entry.seq <= revealedSeq) continue;
        hiddenCount += 1;
        const event = entry.event;
        switch (event.type) {
            case "card_drawn":
                hiddenDraws += 1;
                if (event.kept) bump(event.playerId);
                break;
            case "action_played":
                if (event.card === "second_chance") bump(event.targetId);
                if (event.card === "freeze") heldStatus.add(event.targetId);
                break;
            case "busted":
            case "stayed":
            case "flip7":
                heldStatus.add(event.playerId);
                break;
            case "round_over":
                roundOverHidden = true;
                break;
        }
    }
    const finalScores =
        !roundOverHidden &&
        (view.phase === "round_over" || view.phase === "game_over")
            ? view.lastRoundResult?.scores
            : undefined;
    const players = view.players.map((player) => {
        const hide = hiddenCards.get(player.id) ?? 0;
        if (hide === 0 && !heldStatus.has(player.id) && !roundOverHidden) {
            const final = finalScores?.find(
                (score) => score.playerId === player.id,
            );
            return final && final.score !== player.roundScore
                ? { ...player, roundScore: final.score }
                : player;
        }
        const cards =
            hide > 0
                ? player.cards.slice(0, Math.max(0, player.cards.length - hide))
                : player.cards;
        const status = heldStatus.has(player.id) ? "active" : player.status;
        const banked = roundOverHidden
            ? (view.lastRoundResult?.scores.find(
                  (score) => score.playerId === player.id,
              )?.score ?? 0)
            : 0;
        return {
            ...player,
            cards,
            status,
            roundScore: scoreCards(cards, status),
            uniqueNumberCount: uniqueNumbers(cards),
            hasSecondChance: cards.some((card) => card.kind === "action"),
            totalScore: player.totalScore - banked,
        } satisfies Flip7PlayerInfo;
    });

    let spotlight: LogEntry | null = null;
    let roundStart = -1;
    const visible: LogEntry[] = [];
    for (const entry of view.log) {
        if (entry.seq > revealedSeq) break;
        visible.push(entry);
        if (entry.event.type === "round_started")
            roundStart = visible.length - 1;
        if (entry.event.type !== "game_over") spotlight = entry;
    }

    const stamps = new Map<string, Stamp>();
    for (const entry of visible.slice(Math.max(0, roundStart))) {
        const event = entry.event;
        const key = String(entry.seq);
        switch (event.type) {
            case "busted":
                stamps.set(event.playerId, {
                    key,
                    label: "BUST!",
                    tone: "tomato",
                });
                break;
            case "second_chance_used":
                stamps.set(event.playerId, {
                    key,
                    label: `SAVED FROM ${event.value}`,
                    tone: "teal",
                });
                break;
            case "target_required":
                stamps.set(event.chooserPlayerId, {
                    key,
                    label: `CHOOSING · ${FLIP_7_ACTION_LABELS[event.card]}`,
                    tone: "sun",
                });
                break;
            case "action_played":
                if (event.chooserPlayerId !== event.targetId)
                    stamps.set(event.chooserPlayerId, {
                        key: `${key}-from`,
                        label: `${FLIP_7_ACTION_LABELS[event.card]} → ${nameOf(event.targetId).toUpperCase()}`,
                        tone: "cream",
                    });
                stamps.set(event.targetId, {
                    key: `${key}-to`,
                    label:
                        event.card === "freeze"
                            ? "FROZEN"
                            : event.card === "flip_three"
                              ? "FLIP THREE!"
                              : "+ SECOND CHANCE",
                    tone:
                        event.card === "freeze"
                            ? "navy"
                            : event.card === "flip_three"
                              ? "sun"
                              : "teal",
                });
                break;
            case "stayed":
                stamps.set(event.playerId, {
                    key,
                    label: `STAY · +${event.score}`,
                    tone: "teal",
                });
                break;
            case "flip7":
                stamps.set(event.playerId, {
                    key,
                    label: "FLIP 7! +15",
                    tone: "sun",
                });
                break;
        }
    }
    if (!roundOverHidden && view.winners) {
        for (const id of view.winners)
            stamps.set(id, { key: "winner", label: "WINNER", tone: "sun" });
    }

    const caughtUp = hiddenCount === 0;
    const liveActive =
        view.phase === "awaiting_target"
            ? (view.targetChoice?.chooserPlayerId ?? null)
            : view.phase === "turn"
              ? view.currentPlayerId
              : null;
    const activeId = caughtUp
        ? liveActive
        : spotlight
          ? actorOf(spotlight.event)
          : null;

    return {
        players,
        deckCount: view.deckCount + hiddenDraws,
        caughtUp,
        roundSettled: !roundOverHidden,
        activeId,
        spotlight,
        stamps,
    };
}

const STATUS_LABEL: Record<Flip7PlayerInfo["status"], string> = {
    active: "IN",
    stayed: "STAYED",
    busted: "BUST",
    frozen: "FROZEN",
};

const STATUS_CLASS: Record<Flip7PlayerInfo["status"], string> = {
    active: "bg-cream text-ink",
    stayed: "bg-teal text-cream",
    busted: "bg-tomato text-cream",
    frozen: "bg-navy text-cream",
};

export function Flip7Table(props: {
    view: Flip7TableView;
    paced: PacedFlip7;
    heroId?: string | null;
    display?: boolean;
    targeting?: Flip7Targeting | null;
    seatTestIdPrefix?: string;
    mode?: "table" | "controller";
}) {
    const nameOf = (id: string) =>
        id === props.heroId
            ? "You"
            : (props.view.players.find((player) => player.id === id)?.name ??
              "Player");
    const indexOf = (id: string) =>
        props.view.players.findIndex((player) => player.id === id);
    const controller = () => props.mode === "controller";
    const hero = () =>
        props.paced.players.find((player) => player.id === props.heroId) ??
        null;
    const others = () =>
        props.paced.players.filter((player) => player.id !== props.heroId);

    const turnLine = (): JSX.Element => {
        const view = props.view;
        if (view.phase === "game_over" && props.paced.roundSettled)
            return "GAME OVER";
        if (view.phase === "round_over" && props.paced.roundSettled)
            return `ROUND ${view.roundNumber} COMPLETE`;
        const active = props.paced.activeId;
        if (!active) return "DEALING";
        const you = active === props.heroId;
        const choosing =
            props.paced.caughtUp && view.phase === "awaiting_target";
        return (
            <>
                {you ? "YOUR" : `${nameOf(active).toUpperCase()}'S`}{" "}
                {choosing ? "CHOICE" : "TURN"}
                <Show when={!you}>
                    <TurnTimerDots />
                </Show>
                <span class="text-cream/60">
                    {choosing ? "· PICK A PLAYER" : "· HIT OR STAY"}
                </span>
            </>
        );
    };

    return (
        <div
            data-testid="flip-7-board"
            class={`flex flex-col gap-2 [--u:6px] sm:[--u:7px] ${props.display ? "[--u:9px] sm:[--u:9px]" : ""}`}
        >
            <section
                aria-label="Deck"
                class={`table-mat relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 border-[3px] border-ink bg-navy px-3 pb-7 pt-2 text-cream shadow-ink sm:gap-4 ${controller() ? "h-[112px]" : props.display ? "h-[260px]" : "h-[148px] sm:h-[190px]"}`}
            >
                <DeckPile
                    count={props.paced.deckCount}
                    drawKey={
                        props.paced.spotlight?.event.type === "card_drawn"
                            ? props.paced.spotlight.seq
                            : null
                    }
                    large={props.display}
                />
                <div class="flex h-full min-w-0 items-center justify-center">
                    <Show when={!controller()}>
                        <Show
                            when={props.paced.spotlight}
                            keyed
                            fallback={
                                <p class="font-bebas text-xl tracking-wide text-cream/70">
                                    SHUFFLING…
                                </p>
                            }
                        >
                            {(entry) => (
                                <Spotlight
                                    entry={entry}
                                    heroId={props.heroId}
                                    view={props.view}
                                    nameOf={nameOf}
                                    indexOf={indexOf}
                                    large={props.display}
                                />
                            )}
                        </Show>
                    </Show>
                    <Show when={controller()}>
                        <p class="text-center font-bebas text-lg leading-tight tracking-wide">
                            ROUND {props.view.roundNumber}
                            <span class="block text-sm text-cream/70">
                                FIRST TO {props.view.targetScore}
                            </span>
                        </p>
                    </Show>
                </div>
                <div
                    class="flex flex-col items-center gap-0.5"
                    aria-label={`${props.view.discardCount} cards in the discard pile`}
                >
                    <div
                        class={`relative aspect-[5/7] border-2 border-dashed border-cream/60 ${props.display ? "w-16" : "w-9 sm:w-12"}`}
                    >
                        <Show when={props.view.discardCount > 0}>
                            <span class="absolute inset-0 rotate-6 border-2 border-ink bg-kraft" />
                        </Show>
                    </div>
                    <span class="font-bebas text-xs leading-none tracking-wide text-cream/80 sm:text-sm">
                        DISCARD {props.view.discardCount}
                    </span>
                </div>
                <p
                    role="status"
                    class={`absolute inset-x-0 bottom-0 flex h-6 items-center justify-center gap-1.5 overflow-hidden whitespace-nowrap border-t-2 border-ink bg-ink/40 px-2 font-bebas leading-none tracking-wide ${props.display ? "h-9 text-2xl" : "text-sm sm:text-base"}`}
                >
                    {turnLine()}
                </p>
            </section>

            <Show
                when={controller()}
                fallback={
                    <ol
                        aria-label="Players"
                        class={`grid gap-2 ${props.display ? "grid-cols-[repeat(auto-fit,minmax(min(100%,520px),1fr))] gap-3" : ""}`}
                    >
                        <For
                            each={props.paced.players}
                            keyed={(player) => player.id}
                        >
                            {(player) => (
                                <li>
                                    <PlayerMat
                                        player={player()}
                                        index={indexOf(player().id)}
                                        heroId={props.heroId}
                                        active={
                                            props.paced.activeId === player().id
                                        }
                                        dealer={
                                            props.view.dealerId === player().id
                                        }
                                        winner={
                                            props.paced.roundSettled &&
                                            (props.view.winners?.includes(
                                                player().id,
                                            ) ??
                                                false)
                                        }
                                        stamp={
                                            props.paced.stamps.get(
                                                player().id,
                                            ) ?? null
                                        }
                                        targeting={props.targeting}
                                        display={props.display}
                                        testId={`${props.seatTestIdPrefix ?? "flip-7-seat"}-${player().id}`}
                                    />
                                </li>
                            )}
                        </For>
                    </ol>
                }
            >
                <Show when={hero()}>
                    {(me) => (
                        <PlayerMat
                            player={me()}
                            index={indexOf(me().id)}
                            heroId={props.heroId}
                            active={props.paced.activeId === me().id}
                            dealer={props.view.dealerId === me().id}
                            winner={
                                props.paced.roundSettled &&
                                (props.view.winners?.includes(me().id) ?? false)
                            }
                            stamp={props.paced.stamps.get(me().id) ?? null}
                            targeting={props.targeting}
                            testId={`${props.seatTestIdPrefix ?? "flip-7-seat"}-${me().id}`}
                        />
                    )}
                </Show>
                <ol aria-label="Other players" class="grid grid-cols-2 gap-2">
                    <For each={others()} keyed={(player) => player.id}>
                        {(player) => (
                            <li>
                                <PlayerChip
                                    player={player()}
                                    index={indexOf(player().id)}
                                    active={
                                        props.paced.activeId === player().id
                                    }
                                    stamp={
                                        props.paced.stamps.get(player().id) ??
                                        null
                                    }
                                    targeting={props.targeting}
                                />
                            </li>
                        )}
                    </For>
                </ol>
            </Show>
        </div>
    );
}

function DeckPile(props: {
    count: number;
    drawKey: number | null;
    large?: boolean;
}) {
    return (
        <div
            class="flex flex-col items-center gap-0.5"
            aria-label={`${props.count} cards left in the deck`}
        >
            <div
                class={`relative aspect-[5/7] ${props.large ? "w-20" : "w-10 sm:w-14"}`}
            >
                <span class="absolute inset-0 translate-x-[4px] translate-y-[4px] border-2 border-ink bg-ink/60" />
                <span class="absolute inset-0 translate-x-[2px] translate-y-[2px] border-2 border-ink bg-navy" />
                <CardBack />
                <Show when={props.drawKey} keyed>
                    {(key) => (
                        <span
                            data-draw={key}
                            class="absolute inset-0 animate-[deck-lift_520ms_ease-out_both]"
                        >
                            <CardBack />
                        </span>
                    )}
                </Show>
            </div>
            <span
                class={`font-bebas leading-none tracking-wide ${props.large ? "text-2xl" : "text-sm sm:text-lg"}`}
            >
                DECK <AnimatedNumber value={props.count} duration={300} />
            </span>
        </div>
    );
}

function CardBack() {
    return (
        <span class="table-mat absolute inset-0 flex items-center justify-center border-2 border-cream/80 bg-tomato">
            <span class="flex h-[60%] w-[60%] items-center justify-center rounded-full border-2 border-cream/80 font-bebas text-[0.9em] leading-none text-cream">
                7
            </span>
        </span>
    );
}

function isPlayableAction(card: Flip7Card): boolean {
    return card.type === "action" && card.action !== "second_chance";
}

function Spotlight(props: {
    entry: LogEntry;
    heroId?: string | null;
    view: Flip7TableView;
    nameOf: (id: string) => string;
    indexOf: (id: string) => number;
    large?: boolean;
}) {
    const NAME = (id: string) => props.nameOf(id).toUpperCase();
    const hero = (id: string) => props.heroId === id;
    const cardSize = () => (props.large ? "large" : "compact");
    const caption = (main: JSX.Element, sub?: JSX.Element, tone = "") => (
        <div class="flex min-w-0 flex-col items-start gap-1">
            <p
                class={`animate-stamp-in border-2 border-ink px-1.5 pt-0.5 font-bebas leading-none tracking-wide shadow-ink-sm [--stamp-rot:-2deg] ${props.large ? "text-3xl" : "text-base sm:text-xl"} ${tone || "bg-cream text-ink"}`}
            >
                {main}
            </p>
            <Show when={sub}>
                <p
                    class={`font-bebas leading-tight tracking-wide text-cream/85 ${props.large ? "text-xl" : "text-xs sm:text-sm"}`}
                >
                    {sub}
                </p>
            </Show>
        </div>
    );
    const art = (action: Flip7ActionCardType) => (
        <div class="shrink-0 animate-pop-in">
            <Flip7ActionArt
                action={action}
                class={props.large ? "h-28 w-28" : "h-14 w-14 sm:h-20 sm:w-20"}
            />
        </div>
    );
    const event = () => props.entry.event;
    return (
        <div
            data-spotlight={props.entry.seq}
            class="flex min-w-0 items-center gap-2 sm:gap-3"
        >
            <Switch>
                <Match
                    when={
                        event().type === "card_drawn" &&
                        (event() as Extract<
                            Flip7LogEvent,
                            { type: "card_drawn" }
                        >)
                    }
                >
                    {(drawn) => {
                        const face = flip7CardView(drawn().card);
                        return (
                            <>
                                <Flip7CardFace
                                    card={face.view}
                                    action={face.action}
                                    size={cardSize()}
                                    dealFromY="0px"
                                    class="[--deal-from-x:-90px] [--deal-rot:-14deg]"
                                />
                                {caption(
                                    <>
                                        {NAME(drawn().playerId)}{" "}
                                        {drawn().during === "deal"
                                            ? hero(drawn().playerId)
                                                ? "ARE DEALT"
                                                : "IS DEALT"
                                            : drawn().during === "flip_three"
                                              ? hero(drawn().playerId)
                                                  ? "FLIP"
                                                  : "FLIPS"
                                              : hero(drawn().playerId)
                                                ? "HIT"
                                                : "HITS"}
                                    </>,
                                    drawn().during === "flip_three"
                                        ? "Forced by Flip Three"
                                        : isPlayableAction(drawn().card)
                                          ? "Action card · someone gets it"
                                          : `${flip7CardName(drawn().card)} from the deck`,
                                )}
                            </>
                        );
                    }}
                </Match>
                <Match
                    when={
                        event().type === "busted" &&
                        (event() as Extract<Flip7LogEvent, { type: "busted" }>)
                    }
                >
                    {(bust) => (
                        <>
                            <div class="shrink-0 animate-wiggle">
                                <Flip7CardFace
                                    card={{
                                        kind: "number",
                                        label: `${bust().value}`,
                                        value: bust().value,
                                    }}
                                    size={cardSize()}
                                    animate={false}
                                    class="!border-tomato outline outline-2 outline-tomato"
                                />
                            </div>
                            {caption(
                                <>BUST! {NAME(bust().playerId)}</>,
                                `Already had a ${bust().value} · round score lost`,
                                "bg-tomato text-cream",
                            )}
                        </>
                    )}
                </Match>
                <Match
                    when={
                        event().type === "second_chance_used" &&
                        (event() as Extract<
                            Flip7LogEvent,
                            { type: "second_chance_used" }
                        >)
                    }
                >
                    {(saved) => (
                        <>
                            {art("second_chance")}
                            {caption(
                                <>SECOND CHANCE!</>,
                                `${props.nameOf(saved().playerId)} survives a duplicate ${saved().value}`,
                                "bg-teal text-cream",
                            )}
                        </>
                    )}
                </Match>
                <Match
                    when={
                        event().type === "target_required" &&
                        (event() as Extract<
                            Flip7LogEvent,
                            { type: "target_required" }
                        >)
                    }
                >
                    {(required) => (
                        <>
                            {art(required().card)}
                            {caption(
                                <>{FLIP_7_ACTION_LABELS[required().card]}!</>,
                                `${props.nameOf(required().chooserPlayerId)} ${hero(required().chooserPlayerId) ? "pick" : "picks"} who gets it`,
                                "bg-sun text-ink",
                            )}
                        </>
                    )}
                </Match>
                <Match
                    when={
                        event().type === "action_played" &&
                        (event() as Extract<
                            Flip7LogEvent,
                            { type: "action_played" }
                        >)
                    }
                >
                    {(played) => (
                        <>
                            {art(played().card)}
                            {caption(
                                <span class="flex items-center gap-1">
                                    <span class="max-w-[7rem] truncate">
                                        {NAME(played().chooserPlayerId)}
                                    </span>
                                    <Show
                                        when={
                                            played().chooserPlayerId !==
                                            played().targetId
                                        }
                                        fallback={
                                            <span>
                                                {hero(played().targetId)
                                                    ? "KEEP IT"
                                                    : "KEEPS IT"}
                                            </span>
                                        }
                                    >
                                        <span aria-label="to">→</span>
                                        <span class="max-w-[7rem] truncate">
                                            {NAME(played().targetId)}
                                        </span>
                                    </Show>
                                </span>,
                                played().card === "freeze"
                                    ? `Freeze · ${props.nameOf(played().targetId)} banks and sits out`
                                    : played().card === "flip_three"
                                      ? `Flip Three · ${props.nameOf(played().targetId)} must take 3 cards`
                                      : `Second Chance · saves ${props.nameOf(played().targetId)} from one bust`,
                                played().card === "freeze"
                                    ? "bg-navy text-cream !border-cream"
                                    : played().card === "flip_three"
                                      ? "bg-sun text-ink"
                                      : "bg-teal text-cream",
                            )}
                        </>
                    )}
                </Match>
                <Match
                    when={
                        event().type === "stayed" &&
                        (event() as Extract<Flip7LogEvent, { type: "stayed" }>)
                    }
                >
                    {(stayed) => (
                        <>
                            <PlayerAvatar
                                id={stayed().playerId}
                                name={props.nameOf(stayed().playerId)}
                                index={props.indexOf(stayed().playerId)}
                                class={`shrink-0 animate-pop-in ${props.large ? "h-20 w-20 text-4xl" : "h-12 w-12 text-2xl"}`}
                            />
                            {caption(
                                <>
                                    {NAME(stayed().playerId)} STAYS · +
                                    {stayed().score}
                                </>,
                                "Points banked for this round",
                                "bg-teal text-cream",
                            )}
                        </>
                    )}
                </Match>
                <Match
                    when={
                        event().type === "flip7" &&
                        (event() as Extract<Flip7LogEvent, { type: "flip7" }>)
                    }
                >
                    {(flip) => (
                        <>
                            <span
                                class={`shrink-0 animate-pop-in border-[3px] border-ink bg-sun px-2 font-bebas leading-none text-ink shadow-ink ${props.large ? "text-7xl" : "text-4xl"}`}
                            >
                                7
                            </span>
                            {caption(
                                <>FLIP 7! {NAME(flip().playerId)}</>,
                                "Seven different numbers · +15 and the round ends",
                                "bg-sun text-ink",
                            )}
                        </>
                    )}
                </Match>
                <Match
                    when={
                        event().type === "second_chance_discarded" &&
                        (event() as Extract<
                            Flip7LogEvent,
                            { type: "second_chance_discarded" }
                        >)
                    }
                >
                    {(discarded) => (
                        <>
                            {art("second_chance")}
                            {caption(
                                <>EXTRA SECOND CHANCE</>,
                                `${props.nameOf(discarded().playerId)} already has one · discarded`,
                            )}
                        </>
                    )}
                </Match>
                <Match
                    when={
                        event().type === "deck_reshuffled" &&
                        (event() as Extract<
                            Flip7LogEvent,
                            { type: "deck_reshuffled" }
                        >)
                    }
                >
                    {(shuffled) =>
                        caption(
                            <>RESHUFFLE</>,
                            `Discards shuffled back · ${shuffled().count} cards`,
                        )
                    }
                </Match>
                <Match
                    when={
                        event().type === "round_over" &&
                        (event() as Extract<
                            Flip7LogEvent,
                            { type: "round_over" }
                        >)
                    }
                >
                    {(over) =>
                        caption(
                            <>ROUND {over().roundNumber} OVER</>,
                            over().endReason === "flip7"
                                ? `${props.nameOf(over().flip7WinnerId ?? "")} flipped 7`
                                : over().endReason === "deck_exhausted"
                                  ? "The deck ran out"
                                  : over().endReason === "host_ended"
                                    ? "Ended by the host"
                                    : "Everyone stayed, froze, or busted",
                            "bg-sun text-ink",
                        )
                    }
                </Match>
                <Match
                    when={
                        event().type === "round_started" &&
                        (event() as Extract<
                            Flip7LogEvent,
                            { type: "round_started" }
                        >)
                    }
                >
                    {(started) =>
                        caption(
                            <>ROUND {started().roundNumber}</>,
                            started().dealerId
                                ? `${props.nameOf(started().dealerId!)} deals one card to everyone`
                                : "Dealing one card to everyone",
                        )
                    }
                </Match>
            </Switch>
        </div>
    );
}

function CardRow(props: {
    cards: readonly Flip7CardView[];
    bustValue: number | null;
    display?: boolean;
}) {
    return (
        <div class="flex h-full min-w-0 items-center">
            <For
                each={props.cards}
                keyed={false}
                fallback={
                    <span
                        aria-label="No cards yet"
                        class={`block border-2 border-dashed border-ink/30 ${props.display ? "h-28 w-20" : "h-[52px] w-[37px] sm:h-20 sm:w-14"}`}
                    />
                }
            >
                {(card, index) => (
                    <div
                        class={`flex min-w-[14px] items-center ${index === props.cards.length - 1 ? "shrink-0" : "shrink"} ${props.display ? "w-[86px]" : "w-[41px] sm:w-[60px]"}`}
                    >
                        <Flip7CardFace
                            card={card()}
                            size={props.display ? "normal" : "mat"}
                            dealFromY="-70px"
                            class={
                                props.bustValue !== null &&
                                card().kind === "number" &&
                                card().value === props.bustValue
                                    ? "!bg-tomato/20 outline outline-2 outline-tomato"
                                    : ""
                            }
                        />
                    </div>
                )}
            </For>
        </div>
    );
}

function UniqueDots(props: { count: number; display?: boolean }) {
    return (
        <span
            class="flex items-center gap-[2px]"
            aria-label={`${props.count} of 7 different numbers`}
        >
            <For each={[0, 1, 2, 3, 4, 5, 6]} keyed={false}>
                {(slot) => (
                    <span
                        class={`rounded-full border border-ink ${props.display ? "h-3 w-3" : "h-2 w-2"} ${slot() < props.count ? "bg-teal" : "bg-paper"}`}
                    />
                )}
            </For>
        </span>
    );
}

function PlayerMat(props: {
    player: Flip7PlayerInfo;
    index: number;
    heroId?: string | null;
    active: boolean;
    dealer: boolean;
    winner: boolean;
    stamp: Stamp | null;
    targeting?: Flip7Targeting | null;
    display?: boolean;
    testId: string;
}) {
    const targetable = () =>
        props.targeting?.validIds.includes(props.player.id) ?? false;
    const bustValue = () => {
        if (props.player.status !== "busted") return null;
        const last = props.player.cards.at(-1);
        return last?.kind === "number" ? last.value : null;
    };
    const you = () => props.player.id === props.heroId;
    return (
        <div
            data-testid={props.testId}
            data-acting={String(props.active)}
            data-status={props.player.status}
            class={`relative grid items-center gap-2 border-2 border-ink px-2 shadow-ink-sm transition-colors ${props.display ? "h-[140px] grid-cols-[12.5rem_minmax(0,1fr)_5.5rem] gap-3 px-3" : "h-[66px] grid-cols-[6.75rem_minmax(0,1fr)_3rem] sm:h-[92px] sm:grid-cols-[8rem_minmax(0,1fr)_4rem]"} ${props.winner ? "bg-sun" : props.active ? "bg-sun" : props.player.status === "busted" ? "bg-kraft" : props.player.status === "frozen" ? "bg-[#dfe7ee]" : "bg-cream"} ${targetable() ? "outline-dashed outline-[3px] outline-offset-2 outline-tomato" : ""}`}
        >
            <div class="pointer-events-none absolute -top-2 right-[4.25rem] z-10 w-0 sm:right-[5.5rem]">
                <SeatStamp
                    stampKey={props.stamp?.key ?? null}
                    label={props.stamp?.label ?? ""}
                    tone={props.stamp?.tone}
                    class="top-0"
                />
            </div>
            <div class="flex min-w-0 flex-col gap-1">
                <div class="flex min-w-0 items-center gap-1">
                    <PlayerAvatar
                        id={props.player.id}
                        name={props.player.name}
                        index={props.index}
                        class={`shrink-0 !shadow-none ${props.display ? "h-10 w-10 text-xl" : "h-6 w-6 text-sm sm:h-8 sm:w-8 sm:text-base"}`}
                    />
                    <span
                        class={`min-w-0 truncate font-bebas leading-none tracking-wide ${props.display ? "text-3xl" : "text-lg sm:text-xl"}`}
                    >
                        {props.player.name}
                    </span>
                </div>
                <div class="flex items-center gap-1">
                    <span
                        class={`border border-ink px-1 pt-px font-bebas leading-none tracking-wide ${props.display ? "text-lg" : "text-[11px] sm:text-xs"} ${STATUS_CLASS[props.player.status]}`}
                    >
                        {you() && props.player.status === "active"
                            ? "YOU"
                            : STATUS_LABEL[props.player.status]}
                    </span>
                    <Show when={props.dealer}>
                        <span
                            title="Dealer"
                            aria-label="Dealer"
                            class={`rounded-full border border-ink bg-card px-1 pt-px font-bebas leading-none ${props.display ? "text-lg" : "text-[11px] sm:text-xs"}`}
                        >
                            D
                        </span>
                    </Show>
                    <Show when={props.player.hasSecondChance}>
                        <span aria-label="Second Chance ready">
                            <Flip7ActionArt
                                action="second_chance"
                                class={
                                    props.display
                                        ? "h-7 w-7"
                                        : "h-4 w-4 sm:h-5 sm:w-5"
                                }
                            />
                        </span>
                    </Show>
                </div>
                <UniqueDots
                    count={props.player.uniqueNumberCount}
                    display={props.display}
                />
            </div>
            <CardRow
                cards={props.player.cards}
                bustValue={bustValue()}
                display={props.display}
            />
            <div class="flex flex-col items-end gap-0.5 text-right">
                <span
                    class={`font-bebas leading-none ${props.display ? "text-5xl" : "text-2xl sm:text-3xl"} ${props.player.status === "busted" ? "text-tomato line-through" : ""}`}
                    aria-label={`Round score ${props.player.roundScore}`}
                >
                    <AnimatedNumber
                        value={props.player.roundScore}
                        duration={400}
                    />
                </span>
                <span
                    class={`font-bebas leading-none tracking-wide text-muted ${props.display ? "text-xl" : "text-[11px] sm:text-sm"}`}
                >
                    TOTAL {props.player.totalScore}
                </span>
            </div>
            <Show when={targetable() && props.targeting}>
                {(targeting) => (
                    <button
                        type="button"
                        aria-label={props.player.name}
                        disabled={targeting().disabled}
                        onClick={() => targeting().onPick(props.player.id)}
                        class="absolute inset-0 z-20 flex items-end justify-center bg-tomato/10 pb-0.5 font-bebas text-xs tracking-[.2em] text-tomato hover:bg-tomato/20 focus-visible:outline-3 focus-visible:outline-navy"
                    >
                        <span class="translate-y-1/2 border-2 border-ink bg-tomato px-1.5 pt-0.5 text-cream shadow-ink-sm">
                            TAP · {FLIP_7_ACTION_LABELS[targeting().card]}
                        </span>
                    </button>
                )}
            </Show>
        </div>
    );
}

function PlayerChip(props: {
    player: Flip7PlayerInfo;
    index: number;
    active: boolean;
    stamp: Stamp | null;
    targeting?: Flip7Targeting | null;
}) {
    const targetable = () =>
        props.targeting?.validIds.includes(props.player.id) ?? false;
    return (
        <div
            data-acting={String(props.active)}
            class={`relative flex h-[58px] flex-col justify-center gap-1 border-2 border-ink px-2 shadow-ink-sm ${props.active ? "bg-sun" : "bg-cream"} ${targetable() ? "outline-dashed outline-[3px] outline-offset-2 outline-tomato" : ""}`}
        >
            <div class="pointer-events-none absolute -top-2 left-1/2 z-10 w-0">
                <SeatStamp
                    stampKey={props.stamp?.key ?? null}
                    label={props.stamp?.label ?? ""}
                    tone={props.stamp?.tone}
                    class="top-0"
                />
            </div>
            <div class="flex min-w-0 items-center gap-1">
                <PlayerAvatar
                    id={props.player.id}
                    name={props.player.name}
                    index={props.index}
                    class="h-5 w-5 shrink-0 text-xs !shadow-none"
                />
                <span class="min-w-0 flex-1 truncate font-bebas text-base leading-none">
                    {props.player.name}
                </span>
                <span class="font-bebas text-lg leading-none">
                    {props.player.roundScore}
                </span>
            </div>
            <div class="flex items-center justify-between gap-1">
                <span
                    class={`border border-ink px-1 pt-px font-bebas text-[11px] leading-none ${STATUS_CLASS[props.player.status]}`}
                >
                    {STATUS_LABEL[props.player.status]}
                </span>
                <UniqueDots count={props.player.uniqueNumberCount} />
            </div>
            <Show when={targetable() && props.targeting}>
                {(targeting) => (
                    <button
                        type="button"
                        aria-label={props.player.name}
                        disabled={targeting().disabled}
                        onClick={() => targeting().onPick(props.player.id)}
                        class="absolute inset-0 z-20 bg-tomato/10 hover:bg-tomato/20 focus-visible:outline-3 focus-visible:outline-navy"
                    />
                )}
            </Show>
        </div>
    );
}

export function describeFlip7Event(
    event: Flip7LogEvent,
    players: readonly { id: string; name: string }[],
    heroId?: string | null,
): JSX.Element {
    const tag = (id: string) => {
        const index = players.findIndex((player) => player.id === id);
        return (
            <PlayerTag
                id={id}
                index={index}
                name={players[index]?.name ?? "Player"}
                you={id === heroId}
            />
        );
    };
    const verb = (id: string, third: string, second: string) =>
        id === heroId ? second : third;
    switch (event.type) {
        case "round_started":
            return (
                <>
                    <strong>Round {event.roundNumber}</strong>
                    <Show when={event.dealerId}>
                        {(dealer) => (
                            <>
                                <span>·</span>
                                {tag(dealer())}
                                <span>{verb(dealer(), "deals", "deal")}</span>
                            </>
                        )}
                    </Show>
                </>
            );
        case "card_drawn":
            return (
                <>
                    {tag(event.playerId)}
                    <span>
                        {event.during === "deal"
                            ? verb(event.playerId, "is dealt", "are dealt")
                            : event.during === "flip_three"
                              ? verb(event.playerId, "flips", "flip")
                              : verb(event.playerId, "hits:", "hit:")}
                    </span>
                    <strong>{flip7CardName(event.card)}</strong>
                    <Show when={event.during === "flip_three"}>
                        <span class="text-ink/60">(Flip Three)</span>
                    </Show>
                </>
            );
        case "busted":
            return (
                <>
                    {tag(event.playerId)}
                    <strong class="text-tomato">
                        {verb(event.playerId, "busts", "bust")}
                    </strong>
                    <span>on a second {event.value}</span>
                </>
            );
        case "second_chance_used":
            return (
                <>
                    {tag(event.playerId)}
                    <span>
                        {verb(event.playerId, "spends", "spend")} Second Chance
                        on a {event.value}
                    </span>
                </>
            );
        case "target_required":
            return (
                <>
                    {tag(event.chooserPlayerId)}
                    <span>
                        {verb(event.chooserPlayerId, "picks", "pick")} who gets
                    </span>
                    <strong>{FLIP_7_ACTION_NAMES[event.card]}</strong>
                </>
            );
        case "action_played":
            return (
                <>
                    {tag(event.chooserPlayerId)}
                    <strong>{FLIP_7_ACTION_NAMES[event.card]}</strong>
                    <span aria-label="to">→</span>
                    <Show
                        when={event.chooserPlayerId !== event.targetId}
                        fallback={
                            <span>
                                {verb(event.targetId, "themself", "yourself")}
                            </span>
                        }
                    >
                        {tag(event.targetId)}
                    </Show>
                </>
            );
        case "second_chance_discarded":
            return (
                <>
                    {tag(event.playerId)}
                    <span>discards an extra Second Chance</span>
                </>
            );
        case "stayed":
            return (
                <>
                    {tag(event.playerId)}
                    <span>{verb(event.playerId, "stays", "stay")} · banks</span>
                    <strong>{event.score}</strong>
                </>
            );
        case "flip7":
            return (
                <>
                    {tag(event.playerId)}
                    <strong>
                        {verb(event.playerId, "flips", "flip")} 7! +15
                    </strong>
                </>
            );
        case "deck_reshuffled":
            return <span>Discards reshuffled · {event.count} cards</span>;
        case "round_over":
            return <strong>Round {event.roundNumber} over</strong>;
        case "game_over":
            return (
                <>
                    <strong>Game over ·</strong>
                    <For each={event.winners}>{(id) => tag(id)}</For>
                    <span>{event.winners.length > 1 ? "win" : "wins"}</span>
                </>
            );
    }
}

export function bustRisk(cards: readonly Flip7CardView[]): number[] {
    return [
        ...new Set(
            cards
                .filter((card) => card.kind === "number")
                .map((card) => card.value ?? 0),
        ),
    ].sort((a, b) => a - b);
}
