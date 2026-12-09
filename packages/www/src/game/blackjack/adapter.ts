import { Schema } from "effect";

import { shouldMakeMistake, type BotDifficulty, type BotTuning } from "~/game/shared/bot-profile";
import { defineGame } from "~/game/shared/define-game";
import type { Rng } from "~/game/shared/rng";
import { emptyDataSchema, positiveIntSchema } from "~/game/shared/wire-schemas";
import {
    MAX_BET,
    MIN_BET,
    initGame,
    processAction,
    removePlayer as removeBlackjackPlayer,
} from "./engine";
import { blackjackStateSchema } from "./schemas";
import { getBlackjackTableView } from "./table-view";
import type { BlackjackAction } from "./types";
import { getPlayerView, type BlackjackPlayerView } from "./views";

const BLACKJACK_NEXT_ROUND_DELAY_MS = 5000;

type BlackjackBotAction =
    | { type: "bet"; data: { amount: number } }
    | { type: "insurance"; data: { accept: boolean } }
    | { type: "hit"; data: Record<string, never> }
    | { type: "stand"; data: Record<string, never> }
    | { type: "double"; data: Record<string, never> }
    | { type: "split"; data: Record<string, never> };

function handPairValue(view: BlackjackPlayerView): number | null {
    const me = view.players.find((player) => player.id === view.myId);
    const hand = me?.hands[me.currentHandIndex];
    if (!hand || hand.cards.length !== 2) {
        return null;
    }
    const valueOf = (rank: number) => (rank === 1 ? 1 : rank >= 11 ? 10 : rank);
    const a = valueOf(hand.cards[0].rank);
    const b = valueOf(hand.cards[1].rank);
    return a === b ? a : null;
}

function shouldSplitPair(pairValue: number, dealerUp: number, difficulty: BotDifficulty, rng: Rng): boolean {
    if (difficulty === "easy") {
        if (pairValue === 1 || pairValue === 8) {
            return rng.next() < 0.35;
        }
        return false;
    }
    if (difficulty === "medium") {
        return pairValue === 1 || pairValue === 8;
    }
    if (pairValue === 1 || pairValue === 8) {
        return true;
    }
    if (pairValue === 10 || pairValue === 5) {
        return false;
    }
    if (pairValue === 9) {
        return (dealerUp >= 2 && dealerUp <= 6) || dealerUp === 8 || dealerUp === 9;
    }
    if (pairValue === 7) {
        return dealerUp >= 2 && dealerUp <= 7;
    }
    if (pairValue === 6) {
        return dealerUp >= 2 && dealerUp <= 6;
    }
    if (pairValue === 4) {
        return dealerUp === 5 || dealerUp === 6;
    }
    return dealerUp >= 2 && dealerUp <= 7;
}

function shouldDouble(
    value: number,
    soft: boolean,
    dealerUp: number,
    difficulty: BotDifficulty,
    rng: Rng,
): boolean {
    if (difficulty === "easy") {
        return value === 11 && rng.next() < 0.2;
    }
    if (!soft) {
        if (value === 11) {
            return true;
        }
        if (value === 10) {
            return dealerUp <= 9;
        }
        if (value === 9) {
            return difficulty === "medium" ? dealerUp >= 3 && dealerUp <= 6 && rng.next() < 0.5 : dealerUp >= 3 && dealerUp <= 6;
        }
        return false;
    }
    if (difficulty === "medium") {
        return false;
    }
    if (value === 18) {
        return dealerUp === 6;
    }
    if (value === 16 || value === 17) {
        return dealerUp >= 4 && dealerUp <= 6;
    }
    return false;
}

function basicHitStand(
    value: number,
    soft: boolean,
    dealerUp: number,
    difficulty: BotDifficulty,
): "hit" | "stand" {
    if (difficulty === "easy" || difficulty === "medium") {
        if (soft) {
            if (value >= 19) {
                return "stand";
            }
            if (value === 18) {
                return dealerUp >= 2 && dealerUp <= 8 ? "stand" : "hit";
            }
            return "hit";
        }
        if (value >= 17) {
            return "stand";
        }
        if (value >= 13) {
            return dealerUp >= 2 && dealerUp <= 6 ? "stand" : "hit";
        }
        return "hit";
    }
    if (soft) {
        if (value >= 19) {
            return "stand";
        }
        if (value === 18) {
            return dealerUp === 2 || dealerUp === 7 || dealerUp === 8 ? "stand" : "hit";
        }
        return "hit";
    }
    if (value >= 17) {
        return "stand";
    }
    if (value >= 13) {
        return dealerUp >= 2 && dealerUp <= 6 ? "stand" : "hit";
    }
    if (value === 12) {
        return dealerUp >= 4 && dealerUp <= 6 ? "stand" : "hit";
    }
    return "hit";
}

function chooseBlackjackBotAction(
    view: BlackjackPlayerView,
    rng: Rng,
    difficulty: BotDifficulty,
    tuning: BotTuning,
): BlackjackBotAction | null {
    const me = view.players.find((player) => player.id === view.myId);
    if (!me) {
        return null;
    }

    if (view.needsBet) {
        if (me.chips < MIN_BET) {
            return null;
        }
        const options =
            difficulty === "easy"
                ? [10, 20, 25, 50]
                : difficulty === "medium"
                  ? [10, 20, 25]
                  : [25, 50];
        const preferred = rng.pick(options);
        const amount = Math.max(MIN_BET, Math.min(MAX_BET, me.chips, preferred));
        return { type: "bet", data: { amount } };
    }

    if (view.needsInsurance) {
        const insuranceCost = Math.floor(me.bet / 2);
        const acceptRate = difficulty === "easy" ? 0.45 : difficulty === "medium" ? 0.08 : 0;
        const accept =
            insuranceCost > 0 && me.chips >= insuranceCost && rng.next() < acceptRate;
        return { type: "insurance", data: { accept } };
    }

    if (!view.isMyTurn) {
        return null;
    }

    const hand = me.hands[me.currentHandIndex];
    if (!hand || (!view.canHit && !view.canStand)) {
        return null;
    }

    const dealerUp = view.dealer.upCardValue ?? 10;

    if (view.canSplit && hand.cards.length === 2) {
        const pairValue = handPairValue(view);
        if (pairValue !== null && shouldSplitPair(pairValue, dealerUp, difficulty, rng)) {
            return { type: "split", data: {} };
        }
    }

    if (view.canDouble && shouldDouble(hand.value, hand.soft, dealerUp, difficulty, rng)) {
        return { type: "double", data: {} };
    }

    const decision = basicHitStand(hand.value, hand.soft, dealerUp, difficulty);
    let actionType = decision;
    if (
        difficulty !== "hard" &&
        view.canHit &&
        view.canStand &&
        shouldMakeMistake(rng, tuning)
    ) {
        actionType = decision === "hit" ? "stand" : "hit";
    }

    return actionType === "hit" && view.canHit
        ? { type: "hit", data: {} }
        : { type: "stand", data: {} };
}

export const blackjackModule = defineGame({
    gameTypes: ["blackjack"],
    prefix: "blackjack",
    stateSchema: blackjackStateSchema,
    actions: {
        bet: Schema.Struct({
            amount: Schema.mutableKey(positiveIntSchema),
        }),
        hit: emptyDataSchema,
        stand: emptyDataSchema,
        double: emptyDataSchema,
        split: emptyDataSchema,
        insurance: Schema.Struct({
            accept: Schema.mutableKey(Schema.Boolean),
        }),
    },
    init(players, ctx) {
        return initGame(
            players.map((player) => ({ id: player.id, name: player.name })),
            (cards) => ctx.rng.shuffle(cards),
        );
    },
    reduce(state, action, ctx) {
        let engineAction: BlackjackAction;
        if (action.type === "bet") {
            engineAction = {
                type: "place_bet",
                playerId: ctx.playerId,
                amount: action.data.amount,
            };
        } else if (action.type === "hit") {
            engineAction = { type: "hit", playerId: ctx.playerId };
        } else if (action.type === "stand") {
            engineAction = { type: "stand", playerId: ctx.playerId };
        } else if (action.type === "double") {
            engineAction = { type: "double_down", playerId: ctx.playerId };
        } else if (action.type === "split") {
            engineAction = { type: "split", playerId: ctx.playerId };
        } else {
            engineAction = {
                type: "insurance",
                playerId: ctx.playerId,
                accept: action.data.accept,
            };
        }

        const result = processAction(state, engineAction, (cards) =>
            ctx.rng.shuffle(cards),
        );
        if (result.type === "error") {
            return { ok: false, error: result.message };
        }

        return { ok: true, state, effects: [result] };
    },
    publicView: (state) => getBlackjackTableView(state),
    toDisplayGame: (pub) => ({ type: "blackjack", view: pub }),
    playerView: (state, playerId, pub) => getPlayerView(state, playerId, pub),
    nextTickDelayMs: (state) =>
        state.phase === "settled" ? BLACKJACK_NEXT_ROUND_DELAY_MS : null,
    onTick(state, ctx) {
        const result = processAction(
            state,
            { type: "new_round" },
            (cards) => ctx.rng.shuffle(cards),
        );
        if (result.type === "error") {
            return { ok: false, error: result.message };
        }
        return { ok: true, state, effects: [result] };
    },
    onPlayerLeave(state, playerId, ctx) {
        const result = removeBlackjackPlayer(state, playerId, (cards) =>
            ctx.rng.shuffle(cards),
        );
        return {
            ok: true,
            state,
            effects: result && result.type !== "error" ? [result] : undefined,
        };
    },
    onEnd: (state) => state,
    botAction: (view, ctx) => chooseBlackjackBotAction(view, ctx.rng, ctx.difficulty, ctx.tuning),
});

export const blackjackRegistration = {
    gameTypes: ["blackjack"] as const,
    create: blackjackModule.createAdapter,
};
