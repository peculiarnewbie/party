import { createMemo, For, Match, Show, Switch } from "solid-js";
import type { JSX } from "@solidjs/web";
import { PlayerAvatar } from "~/components/casino/player-avatar";
import {
    PlayerTag,
    SeatStamp,
    TurnTimerDots,
} from "~/components/game-table/game-stage";
import {
    rotateToHero,
    seatPoint,
    SeatRing,
} from "~/components/game-table/seat-ring";
import type { FeedEntry } from "~/components/game-table/event-feed";
import { CREATURE_LABELS, groupCreatures } from "./creatures";
import { CreatureArt } from "./creature-card";
import type {
    CockroachPokerResult,
    CreatureType,
} from "~/game/cockroach-poker/schemas";
import type { CockroachPokerTableView } from "~/game/cockroach-poker/table-view";

type LogEntry = CockroachPokerTableView["log"][number];
type CallResolved = Extract<CockroachPokerResult, { type: "call_resolved" }>;

export interface CockroachTargeting {
    validIds: readonly string[];
    selectedId: string | null;
    onSelect: (id: string) => void;
}

export function chainHops(log: readonly LogEntry[]) {
    const hops: {
        seq: number;
        fromId: string;
        toId: string;
        claim: CreatureType;
        peeked: boolean;
    }[] = [];
    let start = -1;
    for (let index = log.length - 1; index >= 0; index--) {
        if (log[index]!.event.type === "card_offered") {
            start = index;
            break;
        }
        if (
            log[index]!.event.type === "call_resolved" ||
            log[index]!.event.type === "game_over"
        )
            return hops;
    }
    if (start < 0) return hops;
    for (const entry of log.slice(start)) {
        const event = entry.event;
        if (event.type === "card_offered") {
            hops.push({
                seq: entry.seq,
                fromId: event.offererId,
                toId: event.receiverId,
                claim: event.claim,
                peeked: false,
            });
        } else if (event.type === "card_passed") {
            hops.push({
                seq: entry.seq,
                fromId: event.passerId,
                toId: event.newReceiverId,
                claim: event.newClaim,
                peeked: true,
            });
        }
    }
    return hops;
}

export function lastCall(log: readonly LogEntry[]): CallResolved | null {
    for (let index = log.length - 1; index >= 0; index--) {
        const event = log[index]!.event;
        if (event.type === "call_resolved") return event;
        if (event.type === "card_offered") return null;
    }
    return null;
}

export function CockroachPokerTable(props: {
    view: CockroachPokerTableView;
    heroId?: string | null;
    targeting?: CockroachTargeting | null;
    display?: boolean;
}) {
    const players = () => props.view.players;
    const indexOf = (id: string) =>
        players().findIndex((player) => player.id === id);
    const nameOf = (id: string) =>
        players().find((player) => player.id === id)?.name ?? "Player";
    const ordered = createMemo(() => rotateToHero(players(), props.heroId));
    const pointOf = (id: string) => {
        const index = ordered().findIndex((player) => player.id === id);
        return index < 0 ? null : seatPoint(index, ordered().length);
    };
    const chain = () => props.view.offerChain;
    const hops = createMemo(() => chainHops(props.view.log));
    const resolved = createMemo(() =>
        chain() ? null : lastCall(props.view.log),
    );
    const arrow = () => {
        const current = chain();
        if (!current) return null;
        const from = pointOf(current.currentOffererId);
        const to = pointOf(current.currentReceiverId);
        return from && to
            ? {
                  from,
                  to,
                  key: `${current.currentOffererId}-${current.currentReceiverId}`,
              }
            : null;
    };
    const resultArrow = () => {
        const call = resolved();
        if (!call) return null;
        const from = pointOf(call.callerId);
        const to = pointOf(call.cardTakerId);
        if (!from || !to || call.callerId === call.cardTakerId) return null;
        return { from, to };
    };

    const stampFor = (
        id: string,
    ): {
        key: string;
        label: string;
        tone: "sun" | "tomato" | "teal" | "navy" | "cream" | "ink";
    } | null => {
        if (props.view.loserId === id)
            return { key: "loser", label: "LOSES", tone: "tomato" };
        if (props.view.phase === "game_over") return null;
        const current = chain();
        if (current) {
            if (current.currentReceiverId === id)
                return current.receiverPeeked
                    ? { key: `peek-${id}`, label: "PEEKING", tone: "navy" }
                    : {
                          key: `recv-${current.currentOffererId}`,
                          label: "TRUE OR FALSE?",
                          tone: "sun",
                      };
            if (current.currentOffererId === id)
                return {
                    key: `off-${current.currentReceiverId}`,
                    label: "WAITING",
                    tone: "cream",
                };
            return null;
        }
        const call = resolved();
        if (call) {
            if (call.callerId === id && call.cardTakerId === id)
                return {
                    key: `call-${call.callerId}-${call.actualCard}`,
                    label: `WRONG · TAKES IT`,
                    tone: "tomato",
                };
            if (call.callerId === id)
                return {
                    key: `call-${call.callerId}-${call.actualCard}`,
                    label: `RIGHT!`,
                    tone: "teal",
                };
            if (call.cardTakerId === id)
                return {
                    key: `take-${id}-${call.actualCard}`,
                    label: `TAKES IT`,
                    tone: "tomato",
                };
        }
        if (props.view.activePlayerId === id)
            return { key: `offer-${id}`, label: "OFFERING", tone: "sun" };
        return null;
    };

    const center = (): JSX.Element => (
        <Switch>
            <Match when={props.view.phase === "game_over"}>
                <div class="flex flex-col items-center gap-[calc(var(--u)*1)] text-center text-cream">
                    <Show when={resolved()}>
                        {(call) => (
                            <RevealCard
                                call={call()}
                                display={props.display}
                                nameOf={nameOf}
                            />
                        )}
                    </Show>
                    <p class="font-bebas text-[max(16px,calc(var(--u)*3.4))] leading-none tracking-wide">
                        <Show when={props.view.loserId} fallback="GAME ENDED">
                            {(id) => `${nameOf(id())} LOSES`}
                        </Show>
                    </p>
                    <p class="text-[max(11px,calc(var(--u)*1.8))] text-cream/80">
                        {props.view.loseReason === "four_of_a_kind"
                            ? "Four of one creature"
                            : props.view.loseReason === "empty_hand"
                              ? "Ran out of cards to offer"
                              : ""}
                    </p>
                </div>
            </Match>
            <Match when={chain()}>
                {(current) => (
                    <div class="flex w-full flex-col items-center gap-[calc(var(--u)*0.8)] text-cream">
                        <div class="flex items-center gap-[calc(var(--u)*1.2)]">
                            <FaceDownCard
                                tilt
                                class="w-[max(40px,calc(var(--u)*8))]"
                            />
                            <div class="flex flex-col items-center">
                                <span class="font-bebas text-[max(10px,calc(var(--u)*1.6))] tracking-[.2em] text-cream/80">
                                    {current().currentOffererId === props.heroId
                                        ? "YOU SAY"
                                        : `${nameOf(current().currentOffererId).toUpperCase()} SAYS`}
                                </span>
                                <span
                                    data-testid="cockroach-poker-claim-bubble"
                                    class="flex animate-stamp-in flex-col items-center border-2 border-ink bg-card px-[calc(var(--u)*0.8)] py-[calc(var(--u)*0.5)] text-ink shadow-ink-sm [--stamp-rot:-3deg]"
                                >
                                    <CreatureArt
                                        creature={current().currentClaim}
                                        class="h-[max(32px,calc(var(--u)*7))] w-[max(32px,calc(var(--u)*7))]"
                                    />
                                    <span class="font-bebas text-[max(13px,calc(var(--u)*2.4))] leading-none">
                                        {
                                            CREATURE_LABELS[
                                                current().currentClaim
                                            ]
                                        }
                                    </span>
                                </span>
                            </div>
                        </div>
                        <ol
                            aria-label="Pass chain"
                            class="flex max-w-full flex-wrap justify-center gap-x-[calc(var(--u)*0.8)] gap-y-0.5 font-bebas text-[max(10px,calc(var(--u)*1.6))] leading-none tracking-wide text-cream/85"
                        >
                            <For each={hops()} keyed={(hop) => hop.seq}>
                                {(hop, index) => (
                                    <li class="flex items-center gap-1 whitespace-nowrap">
                                        <span
                                            aria-hidden="true"
                                            class="text-sun"
                                        >
                                            {index() === 0 ? "→" : "↪"}
                                        </span>
                                        {hop().toId === props.heroId
                                            ? "YOU"
                                            : nameOf(hop().toId)}
                                        <span class="text-sun">
                                            {CREATURE_LABELS[hop().claim]}
                                        </span>
                                    </li>
                                )}
                            </For>
                        </ol>
                    </div>
                )}
            </Match>
            <Match when={resolved()}>
                {(call) => (
                    <div class="flex flex-col items-center gap-[calc(var(--u)*0.6)] text-cream">
                        <RevealCard
                            call={call()}
                            display={props.display}
                            nameOf={nameOf}
                        />
                        <p class="text-center font-bebas text-[max(12px,calc(var(--u)*2))] leading-tight tracking-wide">
                            {call().cardTakerId === props.heroId
                                ? "YOU TAKE IT"
                                : `${nameOf(call().cardTakerId).toUpperCase()} TAKES IT`}{" "}
                            ·{" "}
                            {props.view.activePlayerId === props.heroId
                                ? "YOUR OFFER"
                                : `${nameOf(props.view.activePlayerId).toUpperCase()} OFFERS NEXT`}
                        </p>
                    </div>
                )}
            </Match>
            <Match when={true}>
                <div class="flex flex-col items-center gap-[calc(var(--u)*1)] text-center text-cream">
                    <FaceDownCard class="w-[max(40px,calc(var(--u)*8))]" tilt />
                    <p class="flex items-center gap-2 font-bebas text-[max(13px,calc(var(--u)*2.3))] leading-none tracking-wide">
                        {props.view.activePlayerId === props.heroId
                            ? "YOUR OFFER"
                            : `${nameOf(props.view.activePlayerId).toUpperCase()} IS PICKING A CARD`}
                        <Show when={props.view.activePlayerId !== props.heroId}>
                            <TurnTimerDots />
                        </Show>
                    </p>
                </div>
            </Match>
        </Switch>
    );

    const overlay = (): JSX.Element => (
        <>
            <svg
                aria-hidden="true"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                class="absolute inset-0 h-full w-full overflow-visible"
            >
                <Show when={arrow()} keyed>
                    {(line) => (
                        <line
                            x1={line.from.x}
                            y1={line.from.y}
                            x2={line.to.x}
                            y2={line.to.y}
                            stroke="#f5c542"
                            stroke-width="4"
                            stroke-dasharray="2 10"
                            stroke-linecap="round"
                            vector-effect="non-scaling-stroke"
                            class="animate-[march_700ms_linear_infinite]"
                        />
                    )}
                </Show>
                <Show when={resultArrow()} keyed>
                    {(line) => (
                        <line
                            x1={line.from.x}
                            y1={line.from.y}
                            x2={line.to.x}
                            y2={line.to.y}
                            stroke="#c0261a"
                            stroke-width="4"
                            stroke-dasharray="2 10"
                            stroke-linecap="round"
                            vector-effect="non-scaling-stroke"
                            class="animate-[march_700ms_linear_infinite]"
                        />
                    )}
                </Show>
            </svg>
        </>
    );

    return (
        <SeatRing
            testId="cockroach-poker-board"
            seats={players()}
            heroId={props.heroId}
            center={center()}
            overlay={overlay()}
        >
            {(player, point) => {
                const targetable = () =>
                    props.targeting?.validIds.includes(player().id) ?? false;
                const selected = () =>
                    props.targeting?.selectedId === player().id;
                const active = () =>
                    props.view.phase !== "game_over" &&
                    props.view.activePlayerId === player().id;
                const seen = () =>
                    props.view.offerChain?.seenByPlayerIds.includes(
                        player().id,
                    ) ?? false;
                const stamp = () => stampFor(player().id);
                const body = (
                    <>
                        <SeatStamp
                            stampKey={stamp()?.key ?? null}
                            label={stamp()?.label ?? ""}
                            tone={stamp()?.tone}
                            class={
                                point().y < 45
                                    ? "top-[calc(100%+4px)]"
                                    : "bottom-[calc(100%+4px)]"
                            }
                        />
                        <div class="flex items-center gap-[calc(var(--u)*0.7)]">
                            <PlayerAvatar
                                id={player().id}
                                name={player().name}
                                index={indexOf(player().id)}
                                class="h-[max(22px,calc(var(--u)*4.2))] w-[max(22px,calc(var(--u)*4.2))] text-[max(12px,calc(var(--u)*2.2))] !shadow-none"
                            />
                            <div class="min-w-0 flex-1 text-left">
                                <div class="truncate font-bebas text-[max(13px,calc(var(--u)*2.2))] leading-none tracking-wide">
                                    {player().name}
                                    <Show when={player().id === props.heroId}>
                                        <span class="text-tomato"> · YOU</span>
                                    </Show>
                                </div>
                                <div class="flex items-center gap-1 font-bebas text-[max(11px,calc(var(--u)*1.7))] leading-none tracking-wide opacity-80">
                                    <span
                                        aria-label={`${player().handCount} cards in hand`}
                                    >
                                        {player().handCount} IN HAND
                                    </span>
                                    <Show when={seen() && !active()}>
                                        <span
                                            title="Has seen the card"
                                            class="border border-current px-0.5"
                                        >
                                            SEEN
                                        </span>
                                    </Show>
                                </div>
                            </div>
                        </div>
                        <Collection
                            cards={player().faceUpCards}
                            display={props.display}
                        />
                    </>
                );
                const podClass = () =>
                    `relative block w-full rounded-[calc(var(--u)*0.8)] border-2 border-ink p-[calc(var(--u)*0.6)] text-ink shadow-ink-sm transition-colors ${
                        props.view.loserId === player().id
                            ? "bg-tomato text-cream"
                            : selected()
                              ? "bg-navy text-cream"
                              : active()
                                ? "bg-sun"
                                : "bg-cream"
                    } ${targetable() && !selected() ? "outline-dashed outline-[3px] outline-offset-2 outline-sun" : ""}`;
                return (
                    <Show
                        when={targetable()}
                        fallback={
                            <article
                                data-testid={`cockroach-seat-${player().id}`}
                                data-active={String(active())}
                                class={podClass()}
                            >
                                {body}
                            </article>
                        }
                    >
                        <button
                            type="button"
                            aria-label={player().name}
                            aria-pressed={selected() ? "true" : "false"}
                            data-testid={`cockroach-seat-${player().id}`}
                            onClick={() =>
                                props.targeting?.onSelect(player().id)
                            }
                            class={`${podClass()} cursor-pointer focus-visible:outline-solid focus-visible:outline-navy`}
                        >
                            {body}
                        </button>
                    </Show>
                );
            }}
        </SeatRing>
    );
}

function Collection(props: {
    cards: readonly CreatureType[];
    display?: boolean;
}) {
    const groups = () => groupCreatures(props.cards);
    return (
        <div class="mt-[calc(var(--u)*0.5)] flex h-[max(42px,calc(var(--u)*7.4))] flex-wrap content-start gap-[calc(var(--u)*0.35)] overflow-hidden">
            <Show
                when={groups().length}
                fallback={
                    <span class="font-bebas text-[max(10px,calc(var(--u)*1.5))] tracking-wide opacity-60">
                        NO BUGS YET
                    </span>
                }
            >
                <For each={groups()} keyed={(group) => group.creature}>
                    {(group) => (
                        <span
                            aria-label={`${CREATURE_LABELS[group().creature]} ${group().count}/4`}
                            class={`relative flex items-center border bg-card p-px ${group().count >= 3 ? "border-tomato ring-2 ring-tomato" : "border-ink"}`}
                        >
                            <CreatureArt
                                creature={group().creature}
                                class="h-[max(16px,calc(var(--u)*3))] w-[max(16px,calc(var(--u)*3))]"
                            />
                            <span
                                class={`absolute -bottom-1 -right-1 min-w-[1.1em] rounded-full border border-ink px-0.5 text-center font-bebas text-[max(10px,calc(var(--u)*1.5))] leading-tight ${group().count >= 3 ? "bg-tomato text-cream" : "bg-sun text-ink"}`}
                            >
                                {group().count}
                            </span>
                        </span>
                    )}
                </For>
            </Show>
        </div>
    );
}

export function FaceDownCard(props: { class?: string; tilt?: boolean }) {
    return (
        <div
            aria-hidden="true"
            class={`aspect-[5/7] border-2 border-ink bg-card p-[8%] shadow-ink-sm ${props.tilt ? "rotate-6" : ""} ${props.class ?? ""}`}
        >
            <div class="table-mat flex h-full items-center justify-center border-2 border-ink [--mat:#6b3a78]">
                <span class="font-bebas text-[max(16px,calc(var(--u)*4))] leading-none text-sun">
                    ?
                </span>
            </div>
        </div>
    );
}

function RevealCard(props: {
    call: CallResolved;
    display?: boolean;
    nameOf: (id: string) => string;
}) {
    return (
        <div
            role="status"
            aria-label={`It was a ${CREATURE_LABELS[props.call.actualCard]}. ${props.nameOf(props.call.callerId)} called ${props.call.calledTrue ? "true" : "false"} and was ${props.call.wasCorrect ? "right" : "wrong"}. ${props.nameOf(props.call.cardTakerId)} ${props.nameOf(props.call.cardTakerId) === "You" ? "take" : "takes"} the card.`}
            class="flex items-center gap-[calc(var(--u)*1.2)]"
        >
            <Show when={props.call.claim}>
                {(claim) => (
                    <div class="flex flex-col items-center opacity-80">
                        <span class="font-bebas text-[max(9px,calc(var(--u)*1.4))] tracking-[.18em]">
                            CLAIMED
                        </span>
                        <span class="flex flex-col items-center border-2 border-ink bg-card/90 p-0.5 text-ink">
                            <CreatureArt
                                creature={claim()}
                                class="h-[max(22px,calc(var(--u)*4.4))] w-[max(22px,calc(var(--u)*4.4))]"
                            />
                        </span>
                    </div>
                )}
            </Show>
            <div class="flex flex-col items-center">
                <span class="font-bebas text-[max(9px,calc(var(--u)*1.4))] tracking-[.18em]">
                    IT WAS A
                </span>
                <span class="flex animate-flip-in flex-col items-center border-2 border-ink bg-card px-[calc(var(--u)*0.6)] py-[calc(var(--u)*0.4)] text-ink shadow-ink-sm">
                    <CreatureArt
                        creature={props.call.actualCard}
                        class="h-[max(36px,calc(var(--u)*7.5))] w-[max(36px,calc(var(--u)*7.5))]"
                    />
                    <span class="font-bebas text-[max(13px,calc(var(--u)*2.3))] leading-none">
                        {CREATURE_LABELS[props.call.actualCard]}
                    </span>
                </span>
            </div>
            <span
                class={`flex animate-stamp-in items-center gap-1 border-2 border-ink px-[calc(var(--u)*0.7)] py-0.5 font-bebas text-[max(13px,calc(var(--u)*2.3))] leading-none tracking-wide text-cream [animation-delay:350ms] ${props.call.wasCorrect ? "bg-teal" : "bg-tomato"}`}
            >
                <svg
                    role="img"
                    aria-label={
                        props.call.wasCorrect
                            ? "Correct call"
                            : "Incorrect call"
                    }
                    viewBox="0 0 24 24"
                    class="h-[1em] w-[1em]"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="3"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                >
                    <path
                        d={
                            props.call.wasCorrect
                                ? "M4 12l5 5L20 5"
                                : "m6 6 12 12M18 6 6 18"
                        }
                    />
                </svg>
                {props.call.calledTrue ? "TRUE" : "FALSE"}
            </span>
        </div>
    );
}

export function describeCockroachEvent(
    event: CockroachPokerResult,
    players: CockroachPokerTableView["players"],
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
        case "card_offered":
            return (
                <>
                    {tag(event.offererId)}
                    <span>{verb(event.offererId, "offers", "offer")}</span>
                    {tag(event.receiverId)}
                    <span>a</span>
                    <strong>"{CREATURE_LABELS[event.claim]}"</strong>
                </>
            );
        case "card_peeked":
            return (
                <>
                    {tag(event.playerId)}
                    <span>
                        {verb(event.playerId, "peeks", "peek")} at the card
                    </span>
                </>
            );
        case "card_passed":
            return (
                <>
                    {tag(event.passerId)}
                    <span>{verb(event.passerId, "passes", "pass")} it to</span>
                    {tag(event.newReceiverId)}
                    <span>as a</span>
                    <strong>"{CREATURE_LABELS[event.newClaim]}"</strong>
                </>
            );
        case "call_resolved":
            return (
                <>
                    {tag(event.callerId)}
                    <span>
                        {verb(event.callerId, "calls", "call")}{" "}
                        {event.calledTrue ? "TRUE" : "FALSE"} · a
                    </span>
                    <strong>{CREATURE_LABELS[event.actualCard]}!</strong>
                    {tag(event.cardTakerId)}
                    <span>{verb(event.cardTakerId, "takes", "take")} it</span>
                </>
            );
        case "game_over":
            return (
                <>
                    {tag(event.loserId)}
                    <strong>
                        {verb(event.loserId, "loses", "lose")} ·{" "}
                        {event.reason === "four_of_a_kind"
                            ? "four of a kind"
                            : "out of cards"}
                    </strong>
                </>
            );
        default:
            return null;
    }
}

export type { FeedEntry };
