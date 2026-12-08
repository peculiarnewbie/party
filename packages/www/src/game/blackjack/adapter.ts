import { Schema } from "effect";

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
const BOT_BET_OPTIONS = [10, 20, 25, 50] as const;

type BlackjackBotAction =
    | { type: "bet"; data: { amount: number } }
    | { type: "insurance"; data: { accept: boolean } }
    | { type: "hit"; data: Record<string, never> }
    | { type: "stand"; data: Record<string, never> }
    | { type: "double"; data: Record<string, never> }
    | { type: "split"; data: Record<string, never> };

function chooseBlackjackBotAction(
    view: BlackjackPlayerView,
    rng: Rng,
): BlackjackBotAction | null {
    const me = view.players.find((player) => player.id === view.myId);
    if (!me) {
        return null;
    }

    if (view.needsBet) {
        if (me.chips < MIN_BET) {
            return null;
        }
        const preferred = rng.pick(BOT_BET_OPTIONS);
        const amount = Math.max(
            MIN_BET,
            Math.min(MAX_BET, me.chips, preferred),
        );
        return { type: "bet", data: { amount } };
    }

    if (view.needsInsurance) {
        const insuranceCost = Math.floor(me.bet / 2);
        const accept =
            insuranceCost > 0 && me.chips >= insuranceCost && rng.next() < 0.2;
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
        const pairRank = hand.cards[0].rank;
        if (
            ((pairRank === 1 || pairRank === 8) && rng.next() < 0.85) ||
            (pairRank === 9 &&
                dealerUp !== 7 &&
                dealerUp <= 9 &&
                rng.next() < 0.5)
        ) {
            return { type: "split", data: {} };
        }
    }

    if (view.canDouble && !hand.soft) {
        if (
            hand.value === 11 ||
            (hand.value === 10 && dealerUp <= 9) ||
            (hand.value === 9 &&
                dealerUp >= 3 &&
                dealerUp <= 6 &&
                rng.next() < 0.5)
        ) {
            return { type: "double", data: {} };
        }
    }

    if (hand.soft) {
        if (hand.value >= 19) {
            return { type: "stand", data: {} };
        }
        if (hand.value === 18) {
            return dealerUp >= 9 && view.canHit
                ? { type: "hit", data: {} }
                : { type: "stand", data: {} };
        }
        return view.canHit
            ? { type: "hit", data: {} }
            : { type: "stand", data: {} };
    }

    if (hand.value >= 17) {
        return { type: "stand", data: {} };
    }

    if (hand.value <= 11) {
        return view.canHit
            ? { type: "hit", data: {} }
            : { type: "stand", data: {} };
    }

    if (hand.value === 12) {
        return dealerUp >= 4 && dealerUp <= 6
            ? { type: "stand", data: {} }
            : view.canHit
              ? { type: "hit", data: {} }
              : { type: "stand", data: {} };
    }

    return dealerUp <= 6
        ? { type: "stand", data: {} }
        : view.canHit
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
    botAction: (view, ctx) => chooseBlackjackBotAction(view, ctx.rng),
});

export const blackjackRegistration = {
    gameTypes: ["blackjack"] as const,
    create: blackjackModule.createAdapter,
};
