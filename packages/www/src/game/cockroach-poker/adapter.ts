import { Schema } from "effect";

import { defineGame } from "~/game/shared/define-game";
import {
    emptyDataSchema,
    nonNegativeIntSchema,
} from "~/game/shared/wire-schemas";
import {
    endGameByHost,
    initGame,
    processAction,
    removePlayer as removeCockroachPokerPlayer,
} from "./engine";
import {
    CREATURE_TYPES,
    cockroachPokerStateSchema,
    type CockroachPokerPlayerView,
    type CreatureType,
} from "./schemas";
import {
    getCockroachPokerTableView,
    type CockroachPokerTableView,
} from "./table-view";
import type { CockroachPokerAction } from "./types";
import { getPlayerView } from "./views";

const creatureTypeSchema = Schema.Literals(CREATURE_TYPES);

const cockroachPokerActions = {
    offer_card: Schema.Struct({
        targetId: Schema.String,
        cardIndex: nonNegativeIntSchema,
        claim: creatureTypeSchema,
    }),
    call_true: emptyDataSchema,
    call_false: emptyDataSchema,
    peek_card: emptyDataSchema,
    peek_and_pass: Schema.Struct({
        targetId: Schema.String,
        newClaim: creatureTypeSchema,
    }),
};

function pickClaim(actual: CreatureType, rng: { next(): number; pick<T>(items: readonly T[]): T }): CreatureType {
    if (rng.next() < 0.55) {
        return actual;
    }
    const bluffs = CREATURE_TYPES.filter((creature) => creature !== actual);
    return rng.pick(bluffs);
}

export const cockroachPokerModule = defineGame({
    gameTypes: ["cockroach_poker"],
    prefix: "cockroach_poker",
    stateSchema: cockroachPokerStateSchema,
    actions: cockroachPokerActions,
    staleGuard: true,
    init: (players, ctx) =>
        initGame([...players], (items) => ctx.rng.shuffle(items)),
    reduce: (state, action, ctx) => {
        let engineAction: CockroachPokerAction;
        if (action.type === "offer_card") {
            engineAction = {
                type: "offer_card",
                playerId: ctx.playerId,
                targetId: action.data.targetId,
                cardIndex: action.data.cardIndex,
                claim: action.data.claim,
            };
        } else if (action.type === "call_true") {
            engineAction = {
                type: "call_true",
                playerId: ctx.playerId,
            };
        } else if (action.type === "call_false") {
            engineAction = {
                type: "call_false",
                playerId: ctx.playerId,
            };
        } else if (action.type === "peek_card") {
            engineAction = {
                type: "peek_card",
                playerId: ctx.playerId,
            };
        } else {
            engineAction = {
                type: "peek_and_pass",
                playerId: ctx.playerId,
                targetId: action.data.targetId,
                newClaim: action.data.newClaim,
            };
        }

        const result = processAction(state, engineAction);
        if (result.type === "error") {
            return { ok: false, error: result.message };
        }
        return { ok: true, state };
    },
    publicView: (state): CockroachPokerTableView =>
        getCockroachPokerTableView(state),
    toDisplayGame: (pub) => ({
        type: "cockroach_poker",
        view: pub,
    }),
    playerView: (state, playerId, pub): CockroachPokerPlayerView =>
        getPlayerView(state, playerId, pub),
    onPlayerLeave: (state, playerId) => {
        removeCockroachPokerPlayer(state, playerId);
        return state;
    },
    onEnd: (state) => {
        endGameByHost(state);
        return state;
    },
    botAction: (view, ctx) => {
        if (view.phase === "game_over" || !view.isMyTurn) {
            return null;
        }

        if (view.phase === "offering") {
            if (view.myHand.length === 0 || view.validOfferTargets.length === 0) {
                return null;
            }
            const cardIndex = ctx.rng.int(0, view.myHand.length - 1);
            const actual = view.myHand[cardIndex];
            const targetId = ctx.rng.pick(view.validOfferTargets);
            const claim = pickClaim(actual, ctx.rng);
            return {
                type: "offer_card",
                data: { targetId, cardIndex, claim },
            };
        }

        const chain = view.offerChain;
        if (!chain) {
            return null;
        }

        if (chain.peekedCard !== null) {
            if (view.validPassTargets.length === 0) {
                return null;
            }
            const targetId = ctx.rng.pick(view.validPassTargets);
            const newClaim = pickClaim(chain.peekedCard, ctx.rng);
            return {
                type: "peek_and_pass",
                data: { targetId, newClaim },
            };
        }

        const canPeek = !chain.mustAccept && view.validPassTargets.length > 0;
        if (canPeek && ctx.rng.next() < 0.35) {
            return {
                type: "peek_card",
                data: {},
            };
        }

        let knownClaimCount = 0;
        for (const card of view.myHand) {
            if (card === chain.currentClaim) {
                knownClaimCount += 1;
            }
        }
        for (const player of view.players) {
            for (const card of player.faceUpCards) {
                if (card === chain.currentClaim) {
                    knownClaimCount += 1;
                }
            }
        }

        const trustProbability = Math.max(
            0.1,
            Math.min(0.7, 0.55 - knownClaimCount * 0.08),
        );
        return ctx.rng.next() < trustProbability
            ? { type: "call_true", data: {} }
            : { type: "call_false", data: {} };
    },
});

export const cockroachPokerRegistration = {
    gameTypes: ["cockroach_poker"] as const,
    create: cockroachPokerModule.createAdapter,
};
