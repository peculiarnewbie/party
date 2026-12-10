import type { Flip7Card, Flip7State } from "./types";
import type {
    Flip7CardView,
    Flip7PlayerInfo,
    Flip7PlayerView,
    Flip7TargetChoiceView,
} from "./schemas";
import type { Flip7TableView } from "./table-view";

export type {
    Flip7CardView,
    Flip7PlayerInfo,
    Flip7PlayerView,
    Flip7TargetChoiceView,
};

function toCardView(card: Flip7Card): Flip7CardView {
    if (card.type === "number") {
        return {
            kind: "number",
            label: `${card.value}`,
            value: card.value,
        };
    }

    if (card.type === "bonus") {
        return {
            kind: "bonus",
            label: `+${card.value}`,
            value: card.value,
        };
    }

    if (card.type === "multiplier") {
        return {
            kind: "multiplier",
            label: "x2",
            value: 2,
        };
    }

    return {
        kind: "action",
        label: "2ND",
        value: null,
    };
}

function getNumberTotal(cards: Flip7Card[]) {
    return cards.reduce((sum, card) => {
        if (card.type !== "number") return sum;
        return sum + card.value;
    }, 0);
}

function getFlatModifierTotal(cards: Flip7Card[]) {
    return cards.reduce((sum, card) => {
        if (card.type !== "bonus") return sum;
        return sum + card.value;
    }, 0);
}

function hasMultiplier(cards: Flip7Card[]) {
    return cards.some((card) => card.type === "multiplier");
}

function uniqueNumberCount(cards: Flip7Card[]) {
    return new Set(
        cards
            .filter(
                (card): card is Extract<Flip7Card, { type: "number" }> =>
                    card.type === "number",
            )
            .map((card) => card.value),
    ).size;
}

function roundScore(
    cards: Flip7Card[],
    status: Flip7PlayerView["players"][number]["status"],
) {
    if (status === "busted") {
        return 0;
    }

    const numberTotal = getNumberTotal(cards);
    const multiplied = hasMultiplier(cards) ? numberTotal * 2 : numberTotal;
    return multiplied + getFlatModifierTotal(cards);
}

export function getPlayerView(
    state: Flip7State,
    playerId: string | null,
    publicView?: Flip7TableView,
): Flip7PlayerView {
    if (publicView) {
        const me =
            publicView.players.find((player) => player.id === playerId) ?? null;
        const currentPlayerId = publicView.currentPlayerId;
        const isTargetChooser =
            publicView.targetChoice?.chooserPlayerId === playerId;

        return {
            myId: playerId ?? "",
            hostId: state.hostId,
            phase: publicView.phase,
            roundNumber: publicView.roundNumber,
            targetScore: publicView.targetScore,
            dealerId: publicView.dealerId,
            currentPlayerId,
            deckCount: publicView.deckCount,
            discardCount: publicView.discardCount,
            players: publicView.players,
            targetChoice: publicView.targetChoice,
            canHit:
                publicView.phase === "turn" &&
                currentPlayerId === playerId &&
                me?.status === "active",
            canStay:
                publicView.phase === "turn" &&
                currentPlayerId === playerId &&
                me?.status === "active" &&
                (me?.cards.length ?? 0) > 0,
            requiresMyTargetChoice:
                publicView.phase === "awaiting_target" && isTargetChooser,
            validTargetIds:
                isTargetChooser && publicView.targetChoice
                    ? [...publicView.targetChoice.validTargetIds]
                    : [],
            lastRoundResult: publicView.lastRoundResult,
            winners: publicView.winners,
            endedByHost: publicView.endedByHost,
            log: publicView.log,
        };
    }

    const me = state.players.find((player) => player.id === playerId) ?? null;
    const currentPlayerId =
        state.currentPlayerIndex === null
            ? null
            : (state.players[state.currentPlayerIndex]?.id ?? null);
    const targetChoice = state.pendingChoice
        ? {
              chooserPlayerId: state.pendingChoice.chooserPlayerId,
              card: state.pendingChoice.card,
              validTargetIds: [...state.pendingChoice.validTargetIds],
          }
        : null;

    return {
        myId: playerId ?? "",
        hostId: state.hostId,
        phase: state.phase,
        roundNumber: state.roundNumber,
        targetScore: state.targetScore,
        dealerId: state.players[state.dealerIndex]?.id ?? null,
        currentPlayerId,
        deckCount: state.deck.length,
        discardCount: state.discardPile.length,
        players: state.players.map((player) => ({
            id: player.id,
            name: player.name,
            totalScore: player.totalScore,
            status: player.status,
            roundScore: roundScore(player.cards, player.status),
            uniqueNumberCount: uniqueNumberCount(player.cards),
            hasSecondChance: player.cards.some(
                (card) =>
                    card.type === "action" && card.action === "second_chance",
            ),
            cards: player.cards.map(toCardView),
        })),
        targetChoice,
        canHit:
            state.phase === "turn" &&
            currentPlayerId === playerId &&
            me?.status === "active",
        canStay:
            state.phase === "turn" &&
            currentPlayerId === playerId &&
            me?.status === "active" &&
            (me?.cards.length ?? 0) > 0,
        requiresMyTargetChoice:
            state.phase === "awaiting_target" &&
            state.pendingChoice?.chooserPlayerId === playerId,
        validTargetIds:
            state.pendingChoice?.chooserPlayerId === playerId
                ? [...state.pendingChoice.validTargetIds]
                : [],
        lastRoundResult: state.lastRoundResult,
        winners: state.winners ? [...state.winners] : null,
        endedByHost: state.endedByHost,
        log: (state.log ?? []).map((entry) => ({
            seq: entry.seq,
            event: structuredClone(entry.event),
        })),
    };
}
