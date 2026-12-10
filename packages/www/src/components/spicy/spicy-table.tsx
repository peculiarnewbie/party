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
import {
    SPICE_LABELS,
    SpiceArt,
    spicyCardLabel,
    TrophyArt,
} from "./spicy-card";
import type { SpiceType, SpicyCard } from "~/game/spicy";
import type { SpicyResult } from "~/game/spicy/schemas";
import type { SpicyTableView } from "~/game/spicy/table-view";

type Stamp = {
    key: string;
    label: string;
    tone: "sun" | "tomato" | "teal" | "navy" | "cream" | "ink";
    claim?: boolean;
};

type Challenge = Extract<SpicyResult, { type: "challenge_resolved" }>;

export function nextClaimHint(top: SpicyTableView["stackTop"]): string {
    if (!top) return "Fresh stack · 1–3 any spice";
    const spice = SPICE_LABELS[top.declaredSpice];
    return top.declaredNumber >= 10
        ? `Next: 1–3 ${spice}`
        : `Next: ${top.declaredNumber + 1}–10 ${spice}`;
}

function lastChallenge(view: SpicyTableView): Challenge | null {
    if (view.stackTop) return null;
    for (let index = view.log.length - 1; index >= 0; index--) {
        const event = view.log[index]!.event;
        if (event.type === "challenge_resolved") return event;
        if (event.type === "card_played") return null;
    }
    return null;
}

export function SpicyTable(props: {
    view: SpicyTableView;
    heroId?: string | null;
    display?: boolean;
}) {
    const players = () => props.view.players;
    const indexOf = (id: string) =>
        players().findIndex((player) => player.id === id);
    const nameOf = (id: string) =>
        id === props.heroId
            ? "You"
            : (players().find((player) => player.id === id)?.name ?? "Player");
    const ordered = createMemo(() => rotateToHero(players(), props.heroId));
    const pointOf = (id: string) => {
        const index = ordered().findIndex((player) => player.id === id);
        return index < 0
            ? { x: 50, y: 50 }
            : seatPoint(index, ordered().length);
    };
    const challenge = createMemo(() => lastChallenge(props.view));
    const activeId = () =>
        props.view.phase === "last_card_window"
            ? props.view.pendingLastCardPlayerId
            : props.view.phase === "playing"
              ? props.view.currentPlayerId
              : null;

    const stamps = createMemo(() => {
        const result = new Map<string, Stamp>();
        const recent = props.view.log.slice(-Math.max(4, players().length + 2));
        const clearClaims = () => {
            for (const [id, stamp] of result)
                if (stamp.claim) result.delete(id);
        };
        for (const entry of recent) {
            const event = entry.event;
            const key = String(entry.seq);
            switch (event.type) {
                case "card_played":
                    clearClaims();
                    result.set(event.playerId, {
                        key,
                        label: event.lastCard
                            ? "CLAIMED · LAST CARD!"
                            : `CLAIMED ${event.declaredNumber} ${SPICE_LABELS[event.declaredSpice].toUpperCase()}`,
                        tone: event.lastCard ? "tomato" : "sun",
                        claim: true,
                    });
                    break;
                case "player_passed":
                    result.set(event.playerId, {
                        key,
                        label: `PASS +${event.drewCount}`,
                        tone: "ink",
                    });
                    break;
                case "invalid_declaration":
                    result.set(event.playerId, {
                        key,
                        label: "BAD CLAIM +1",
                        tone: "tomato",
                    });
                    break;
                case "challenge_resolved":
                    clearClaims();
                    result.set(event.challengerId, {
                        key: `${key}-c`,
                        label: event.challengerWon
                            ? "CAUGHT IT!"
                            : "WRONG CALL",
                        tone: event.challengerWon ? "teal" : "tomato",
                    });
                    result.set(event.challengedPlayerId, {
                        key: `${key}-d`,
                        label: event.challengerWon
                            ? `BUSTED +${event.loserDrewCount}`
                            : `HONEST · +${event.collectedCardCount}`,
                        tone: event.challengerWon ? "tomato" : "teal",
                    });
                    break;
                case "last_card_confirmed":
                    result.set(event.playerId, {
                        key,
                        label: "OK ✓",
                        tone: "teal",
                    });
                    break;
                case "trophy_awarded":
                    clearClaims();
                    result.set(event.playerId, {
                        key,
                        label: "TROPHY!",
                        tone: "sun",
                    });
                    break;
            }
        }
        if (!props.view.stackTop) clearClaims();
        if (props.view.winners) {
            for (const id of props.view.winners)
                result.set(id, { key: "winner", label: "WINNER", tone: "sun" });
        }
        return result;
    });

    const toward = (id: string, from: number, to: number) => {
        const point = pointOf(id);
        const lerp = (t: number) => ({
            x: point.x + (50 - point.x) * t,
            y: point.y + (50 - point.y) * t,
        });
        return { from: lerp(from), to: lerp(to) };
    };
    const claimArrow = createMemo(() => {
        const top = props.view.stackTop;
        if (!top || props.view.phase === "game_over") return null;
        return {
            key: `${top.stackSize}-${top.ownerId}`,
            ...toward(top.ownerId, 0.32, 0.72),
        };
    });
    const challengeArrow = createMemo(() => {
        const event = challenge();
        if (!event) return null;
        return {
            key: `${event.challengerId}-${event.challengedPlayerId}-${event.collectedCardCount}`,
            ...toward(event.challengerId, 0.32, 0.72),
        };
    });

    const center = (): JSX.Element => (
        <div class="flex w-full items-center justify-center gap-[calc(var(--u)*1.6)] text-cream">
            <DrawPile count={props.view.drawPileCount} />
            <div class="flex min-w-0 flex-col items-center gap-[calc(var(--u)*0.6)]">
                <Switch>
                    <Match when={props.view.phase === "game_over"}>
                        <div class="flex flex-col items-center gap-1 text-center">
                            <TrophyArt class="h-[max(36px,calc(var(--u)*7))] w-[max(36px,calc(var(--u)*7))]" />
                            <p class="font-bebas text-[max(15px,calc(var(--u)*3))] leading-none tracking-wide">
                                {(props.view.winners ?? [])
                                    .map((id) => nameOf(id).toUpperCase())
                                    .join(" & ") || "GAME OVER"}
                                {props.view.winners?.length ? " WIN" : ""}
                                {props.view.winners?.length === 1 &&
                                props.view.winners[0] !== props.heroId
                                    ? "S"
                                    : ""}
                            </p>
                            <p class="text-[max(10px,calc(var(--u)*1.6))] text-cream/80">
                                {props.view.endReason === "two_trophies"
                                    ? "Two trophies"
                                    : props.view.endReason === "worlds_end"
                                      ? "The World's End card was drawn"
                                      : props.view.endReason === "all_trophies"
                                        ? "All trophies claimed"
                                        : "Game ended"}
                            </p>
                        </div>
                    </Match>
                    <Match when={props.view.stackTop}>
                        {(top) => (
                            <>
                                <Stack
                                    size={top().stackSize}
                                    from={pointOf(top().ownerId)}
                                    keyValue={`${top().stackSize}-${top().ownerId}`}
                                >
                                    <ClaimFace
                                        number={top().declaredNumber}
                                        spice={top().declaredSpice}
                                    />
                                    <PlayerAvatar
                                        id={top().ownerId}
                                        name={nameOf(top().ownerId)}
                                        index={indexOf(top().ownerId)}
                                        class="absolute -right-[max(8px,calc(var(--u)*1.6))] -top-[max(8px,calc(var(--u)*1.6))] h-[max(20px,calc(var(--u)*3.8))] w-[max(20px,calc(var(--u)*3.8))] text-[max(11px,calc(var(--u)*2))] !shadow-ink-sm"
                                    />
                                </Stack>
                                <p
                                    data-testid="spicy-claimant"
                                    class="flex max-w-full items-center gap-1 whitespace-nowrap border-2 border-ink bg-sun px-1 pt-0.5 font-bebas text-[max(11px,calc(var(--u)*1.9))] leading-none tracking-wide text-ink shadow-ink-sm"
                                >
                                    <span class="truncate">
                                        {nameOf(top().ownerId).toUpperCase()}
                                    </span>{" "}
                                    <span class="shrink-0">
                                        {top().ownerId === props.heroId
                                            ? "CLAIM"
                                            : "CLAIMS"}{" "}
                                        {top().declaredNumber}{" "}
                                        {SPICE_LABELS[
                                            top().declaredSpice
                                        ].toUpperCase()}
                                    </span>
                                </p>
                            </>
                        )}
                    </Match>
                    <Match when={challenge()}>
                        {(event) => (
                            <ChallengeReveal event={event()} nameOf={nameOf} />
                        )}
                    </Match>
                    <Match when={true}>
                        <Stack
                            size={0}
                            from={{ x: 50, y: 50 }}
                            keyValue="empty"
                        >
                            <span class="flex h-full w-full items-center justify-center border-2 border-dashed border-cream/50 font-bebas text-[max(11px,calc(var(--u)*1.8))] text-cream/70">
                                EMPTY
                            </span>
                        </Stack>
                        <p class="font-bebas text-[max(11px,calc(var(--u)*1.8))] leading-none tracking-wide">
                            FRESH STACK
                        </p>
                    </Match>
                </Switch>
                <Show when={props.view.phase !== "game_over"}>
                    <p class="flex h-[max(26px,calc(var(--u)*4.4))] flex-col items-center justify-center gap-0.5 border border-cream/40 px-1.5 font-bebas text-[max(10px,calc(var(--u)*1.55))] leading-none tracking-wide text-cream/85">
                        <Show
                            when={props.view.phase === "last_card_window"}
                            fallback={
                                <>
                                    <span class="flex items-center gap-1 whitespace-nowrap">
                                        {activeId() === props.heroId
                                            ? "YOUR TURN"
                                            : `${nameOf(activeId() ?? "").toUpperCase()} TO PLAY`}
                                        <Show
                                            when={activeId() !== props.heroId}
                                        >
                                            <TurnTimerDots />
                                        </Show>
                                    </span>
                                    <span class="whitespace-nowrap text-cream/60">
                                        {nextClaimHint(
                                            props.view.stackTop,
                                        ).toUpperCase()}
                                    </span>
                                </>
                            }
                        >
                            <span class="whitespace-nowrap">LAST CARD</span>
                            <span class="whitespace-nowrap text-cream/60">
                                {props.view.safePassPlayerIds.length}/
                                {Math.max(0, players().length - 1)} ACCEPTED
                            </span>
                        </Show>
                    </p>
                </Show>
            </div>
            <div
                class="flex flex-col items-center gap-0.5"
                aria-label={`${props.view.trophiesRemaining} trophies left`}
            >
                <For each={[0, 1, 2]} keyed={false}>
                    {(slot) => (
                        <TrophyArt
                            class={`h-[max(16px,calc(var(--u)*3.4))] w-[max(16px,calc(var(--u)*3.4))] transition-opacity ${slot() < props.view.trophiesRemaining ? "opacity-100" : "opacity-20"}`}
                        />
                    )}
                </For>
                <span class="font-bebas text-[max(9px,calc(var(--u)*1.4))] leading-none tracking-wide text-cream/80">
                    LEFT
                </span>
            </div>
        </div>
    );

    const overlay = (): JSX.Element => (
        <svg
            aria-hidden="true"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            class="absolute inset-0 h-full w-full overflow-visible"
        >
            <Show when={claimArrow()} keyed>
                {(line) => (
                    <line
                        data-claim-arrow={line.key}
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
            <Show when={challengeArrow()} keyed>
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
    );

    return (
        <SeatRing
            testId="spicy-board"
            seats={players()}
            heroId={props.heroId}
            center={center()}
            overlay={overlay()}
        >
            {(player, point) => {
                const active = () => activeId() === player().id;
                const stamp = () => stamps().get(player().id) ?? null;
                const score = () =>
                    props.view.finalScores?.find(
                        (entry) => entry.playerId === player().id,
                    )?.points;
                return (
                    <div
                        data-testid={`spicy-seat-${player().id}`}
                        data-active={String(active())}
                        class={`relative rounded-[calc(var(--u)*0.8)] border-2 border-ink p-[calc(var(--u)*0.6)] text-ink shadow-ink-sm transition-colors ${props.view.winners?.includes(player().id) ? "bg-sun" : active() ? "bg-sun" : "bg-cream"} ${player().isPendingLastCard ? "outline outline-[3px] outline-offset-2 outline-tomato" : ""}`}
                    >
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
                            <div class="min-w-0 flex-1">
                                <div class="truncate font-bebas text-[max(13px,calc(var(--u)*2.2))] leading-none tracking-wide">
                                    {player().name}
                                    <Show when={player().id === props.heroId}>
                                        <span class="text-tomato"> · YOU</span>
                                    </Show>
                                </div>
                                <div class="flex gap-0.5">
                                    <For
                                        each={Array.from({
                                            length: player().trophies,
                                        })}
                                        keyed={false}
                                    >
                                        {() => (
                                            <TrophyArt class="h-[max(12px,calc(var(--u)*2))] w-[max(12px,calc(var(--u)*2))]" />
                                        )}
                                    </For>
                                    <Show when={score() !== undefined}>
                                        <span class="font-bebas text-[max(12px,calc(var(--u)*2))] leading-none">
                                            {score()} PTS
                                        </span>
                                    </Show>
                                </div>
                            </div>
                        </div>
                        <div class="mt-[calc(var(--u)*0.5)] grid grid-cols-2 gap-[calc(var(--u)*0.4)] font-bebas text-[max(11px,calc(var(--u)*1.7))] leading-none tracking-wide">
                            <span
                                class="flex items-center gap-1"
                                aria-label={`${player().handCount} cards in hand`}
                            >
                                <MiniFan count={player().handCount} />
                                {player().handCount}
                            </span>
                            <span
                                class="flex items-center justify-end gap-1"
                                aria-label={`${player().wonCardCount} cards won`}
                            >
                                {player().wonCardCount} WON
                            </span>
                        </div>
                    </div>
                );
            }}
        </SeatRing>
    );
}

function MiniFan(props: { count: number }) {
    return (
        <span
            aria-hidden="true"
            class="relative inline-block h-[max(14px,calc(var(--u)*2.4))] w-[max(16px,calc(var(--u)*2.8))]"
        >
            <For each={[0, 1, 2]} keyed={false}>
                {(slot) => (
                    <span
                        class={`absolute bottom-0 left-1/4 h-full w-1/2 origin-bottom border border-ink bg-navy ${slot() < Math.min(3, props.count) ? "" : "opacity-20"}`}
                        style={{ transform: `rotate(${(slot() - 1) * 18}deg)` }}
                    />
                )}
            </For>
        </span>
    );
}

function DrawPile(props: { count: number }) {
    return (
        <div
            class="flex flex-col items-center gap-0.5"
            aria-label={`${props.count} cards in the draw pile`}
        >
            <div class="relative aspect-[5/7] w-[max(28px,calc(var(--u)*5.5))]">
                <span class="absolute inset-0 translate-x-[3px] translate-y-[3px] border-2 border-ink bg-navy" />
                <span class="table-mat absolute inset-0 border-2 border-cream/80 [--mat:#c0261a]" />
            </div>
            <span class="font-bebas text-[max(10px,calc(var(--u)*1.6))] leading-none tracking-wide text-cream/85">
                DECK {props.count}
            </span>
        </div>
    );
}

function Stack(props: {
    size: number;
    from: { x: number; y: number };
    keyValue: string;
    children: JSX.Element;
}) {
    const layers = () => Math.min(5, Math.max(0, props.size - 1));
    return (
        <div class="flex items-end gap-[calc(var(--u)*0.8)]">
            <div class="relative aspect-[5/7] w-[max(48px,calc(var(--u)*9.5))]">
                <For each={Array.from({ length: layers() })} keyed={false}>
                    {(_, index) => (
                        <span
                            aria-hidden="true"
                            class="table-mat absolute inset-0 border-2 border-ink [--mat:#c0261a]"
                            style={{
                                transform: `translate(${(index + 1) * -2}px, ${(index + 1) * 2}px) rotate(${((index * 37) % 9) - 4}deg)`,
                            }}
                        />
                    )}
                </For>
                <Show when={props.keyValue} keyed>
                    {(key) => (
                        <div
                            data-stack-key={key}
                            class="absolute inset-0 animate-deal-in"
                            style={{
                                "--deal-from-x": `${props.from.x - 50}cqw`,
                                "--deal-from-y": `${props.from.y - 50}cqh`,
                            }}
                        >
                            {props.children}
                        </div>
                    )}
                </Show>
            </div>
            <Show when={props.size > 0}>
                <span
                    aria-label={`${props.size} cards in the stack`}
                    class="mb-1 border-2 border-ink bg-cream px-1 font-bebas text-[max(12px,calc(var(--u)*2.1))] leading-tight text-ink shadow-ink-sm"
                >
                    ×{props.size}
                </span>
            </Show>
        </div>
    );
}

export function ClaimFace(props: { number: number; spice: SpiceType }) {
    return (
        <div
            aria-label={`Claim ${props.number} ${SPICE_LABELS[props.spice]}`}
            class="flex h-full w-full flex-col items-center justify-between border-2 border-ink bg-card p-[8%] text-ink shadow-ink-sm"
        >
            <span class="self-start font-bebas text-[max(16px,calc(var(--u)*3.6))] leading-none">
                {props.number}
            </span>
            <SpiceArt spice={props.spice} class="h-[55%] w-auto" />
            <span class="font-bebas text-[max(9px,calc(var(--u)*1.4))] leading-none tracking-wide">
                {SPICE_LABELS[props.spice].toUpperCase()}
            </span>
        </div>
    );
}

export function RealCardFace(props: { card: SpicyCard }) {
    const spice = () =>
        props.card.kind === "standard" ? props.card.spice : props.card.kind;
    return (
        <div
            aria-label={spicyCardLabel(props.card)}
            class="flex h-full w-full flex-col items-center justify-between border-2 border-ink bg-card p-[8%] text-ink shadow-ink-sm"
        >
            <span class="self-start font-bebas text-[max(16px,calc(var(--u)*3.6))] leading-none">
                {props.card.kind === "standard" ? props.card.number : "★"}
            </span>
            <SpiceArt spice={spice()} class="h-[55%] w-auto" />
            <span class="font-bebas text-[max(9px,calc(var(--u)*1.4))] leading-none tracking-wide">
                {props.card.kind === "standard"
                    ? SPICE_LABELS[props.card.spice].toUpperCase()
                    : props.card.kind === "wild_number"
                      ? "ANY NUMBER"
                      : "ANY SPICE"}
            </span>
        </div>
    );
}

function ChallengeReveal(props: {
    event: Challenge;
    nameOf: (id: string) => string;
}) {
    return (
        <div
            role="status"
            aria-label={`${props.nameOf(props.event.winnerId)} wins the ${props.event.challengedTrait} challenge`}
            class="flex flex-col items-center gap-[calc(var(--u)*0.5)]"
        >
            <div class="flex items-center gap-[calc(var(--u)*0.8)]">
                <div class="flex flex-col items-center gap-0.5 opacity-80">
                    <span class="font-bebas text-[max(9px,calc(var(--u)*1.3))] tracking-[.18em]">
                        CLAIMED
                    </span>
                    <div class="aspect-[5/7] w-[max(34px,calc(var(--u)*6.5))]">
                        <ClaimFace
                            number={props.event.declaredNumber}
                            spice={props.event.declaredSpice}
                        />
                    </div>
                </div>
                <div class="flex flex-col items-center gap-0.5">
                    <span class="font-bebas text-[max(9px,calc(var(--u)*1.3))] tracking-[.18em]">
                        REVEALED
                    </span>
                    <div class="aspect-[5/7] w-[max(44px,calc(var(--u)*8.5))] animate-flip-in">
                        <RealCardFace card={props.event.actualCard} />
                    </div>
                </div>
            </div>
            <p
                class={`animate-stamp-in border-2 border-ink px-1.5 font-bebas text-[max(12px,calc(var(--u)*2))] leading-tight tracking-wide [animation-delay:300ms] ${props.event.challengerWon ? "bg-teal text-cream" : "bg-sun text-ink"}`}
            >
                {props.event.challengedTrait === "number" ? "NUMBER" : "SPICE"}{" "}
                {props.event.challengerWon ? "BLUFF CAUGHT" : "WAS TRUE"} ·{" "}
                {props.nameOf(props.event.winnerId).toUpperCase()} +
                {props.event.collectedCardCount}
            </p>
        </div>
    );
}

export function describeSpicyEvent(
    event: SpicyResult,
    players: SpicyTableView["players"],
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
        case "card_played":
            return (
                <>
                    {tag(event.playerId)}
                    <span>{verb(event.playerId, "plays", "play")}</span>
                    <strong>
                        "{event.declaredNumber}{" "}
                        {SPICE_LABELS[event.declaredSpice]}"
                    </strong>
                    <span class="text-ink/60">· stack {event.stackSize}</span>
                    <Show when={event.lastCard}>
                        <strong class="text-tomato">LAST CARD!</strong>
                    </Show>
                </>
            );
        case "player_passed":
            return (
                <>
                    {tag(event.playerId)}
                    <span>
                        {verb(event.playerId, "passes", "pass")} and{" "}
                        {verb(event.playerId, "draws", "draw")}{" "}
                        {event.drewCount}
                    </span>
                </>
            );
        case "invalid_declaration":
            return (
                <>
                    {tag(event.playerId)}
                    <span>made an illegal claim · draws {event.drewCount}</span>
                </>
            );
        case "challenge_resolved":
            return (
                <Show
                    when={event.challengerWon}
                    fallback={
                        <>
                            {tag(event.challengerId)}
                            <span>
                                {verb(
                                    event.challengerId,
                                    "wrongly calls",
                                    "wrongly call",
                                )}{" "}
                                {event.challengedTrait} ·
                            </span>
                            {tag(event.winnerId)}
                            <strong>+{event.collectedCardCount}</strong>
                            <span class="text-ink/60">
                                ({spicyCardLabel(event.actualCard)})
                            </span>
                        </>
                    }
                >
                    {tag(event.challengerId)}
                    <span>{verb(event.challengerId, "catches", "catch")}</span>
                    {tag(event.challengedPlayerId)}
                    <span>bluffing ·</span>
                    <strong>+{event.collectedCardCount}</strong>
                    <span class="text-ink/60">
                        ({spicyCardLabel(event.actualCard)})
                    </span>
                </Show>
            );
        case "last_card_confirmed":
            return (
                <>
                    {tag(event.playerId)}
                    <span>
                        {verb(event.playerId, "accepts", "accept")} the last
                        card ({event.confirmations}/{event.required})
                    </span>
                </>
            );
        case "trophy_awarded":
            return (
                <>
                    {tag(event.playerId)}
                    <strong>
                        {verb(event.playerId, "wins", "win")} a trophy!
                    </strong>
                    <Show when={event.drewCount > 0}>
                        <span class="text-ink/60">draws {event.drewCount}</span>
                    </Show>
                </>
            );
        case "worlds_end_revealed":
            return <strong>The World's End card was drawn!</strong>;
        case "game_over":
            return (
                <>
                    <strong>Game over ·</strong>
                    <Show
                        when={event.winners.length}
                        fallback={<span>no winner</span>}
                    >
                        <For each={event.winners}>{(id) => tag(id)}</For>
                        <span>{event.winners.length > 1 ? "win" : "wins"}</span>
                    </Show>
                </>
            );
    }
}
