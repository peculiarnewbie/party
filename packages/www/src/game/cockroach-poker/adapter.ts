import { Schema } from "effect";

import {
    chooseRankedOption,
    shouldMakeMistake,
    type BotDifficulty,
    type BotTuning,
} from "~/game/shared/bot-profile";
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

function countCreature(
    cards: readonly CreatureType[],
    creature: CreatureType,
): number {
    let count = 0;
    for (const card of cards) {
        if (card === creature) count += 1;
    }
    return count;
}

function pickClaim(
    actual: CreatureType,
    rng: {
        next(): number;
        pick<T>(items: readonly T[]): T;
    },
    bluffProbability = 0.45,
): CreatureType {
    if (rng.next() >= bluffProbability) {
        return actual;
    }
    const bluffs = CREATURE_TYPES.filter((creature) => creature !== actual);
    return rng.pick(bluffs);
}

function pickTargetedBluffClaim(
    actual: CreatureType,
    view: CockroachPokerPlayerView,
    targetId: string,
    rng: {
        next(): number;
        pick<T>(items: readonly T[]): T;
    },
    bluffProbability: number,
): CreatureType {
    if (rng.next() >= bluffProbability) {
        return actual;
    }
    const target = view.players.find((player) => player.id === targetId);
    if (!target) {
        return pickClaim(actual, rng, 1);
    }
    let bestThreat = -1;
    let candidates: CreatureType[] = [];
    for (const creature of CREATURE_TYPES) {
        if (creature === actual) continue;
        const threat = countCreature(target.faceUpCards, creature);
        if (threat > bestThreat) {
            bestThreat = threat;
            candidates = [creature];
        } else if (threat === bestThreat) {
            candidates.push(creature);
        }
    }
    return rng.pick(candidates);
}

function rankOfferOptions(
    view: CockroachPokerPlayerView,
    difficulty: BotDifficulty,
): { cardIndex: number; targetId: string; score: number }[] {
    const options: { cardIndex: number; targetId: string; score: number }[] = [];
    for (let cardIndex = 0; cardIndex < view.myHand.length; cardIndex++) {
        const creature = view.myHand[cardIndex]!;
        for (const targetId of view.validOfferTargets) {
            const target = view.players.find((player) => player.id === targetId);
            if (!target) continue;
            const threat = countCreature(target.faceUpCards, creature);
            let score: number;
            if (difficulty === "hard") {
                score =
                    threat * 10 +
                    (threat >= 2 ? 5 : 0) -
                    (threat === 0 ? 3 : 0) +
                    target.faceUpCards.length * 0.5;
            } else {
                score = threat * 10 + target.faceUpCards.length * 0.1;
            }
            options.push({ cardIndex, targetId, score });
        }
    }
    options.sort((a, b) => b.score - a.score);
    return options;
}

function choosePassTarget(
    view: CockroachPokerPlayerView,
    peekedCard: CreatureType,
    difficulty: BotDifficulty,
    rng: {
        next(): number;
        pick<T>(items: readonly T[]): T;
    },
): string {
    if (difficulty === "easy") {
        return rng.pick(view.validPassTargets);
    }
    const ranked = view.validPassTargets
        .map((targetId) => {
            const target = view.players.find(
                (player) => player.id === targetId,
            );
            const threat = target
                ? countCreature(target.faceUpCards, peekedCard)
                : 0;
            return {
                targetId,
                score: threat * 10 + (target?.faceUpCards.length ?? 0),
            };
        })
        .sort((a, b) => b.score - a.score)
        .map((entry) => entry.targetId);
    return rng.pick(ranked.slice(0, Math.min(ranked.length, 2)));
}

export const cockroachPokerModule = defineGame({
    gameTypes: ["cockroach_poker"],
    prefix: "cockroach_poker",
    stateSchema: cockroachPokerStateSchema,
    actions: cockroachPokerActions,
    staleGuard: true,
    botThinkDelayMs: (rng, state) => {
        const last = state.log?.at(-1)?.event;
        if (last?.type === "call_resolved") return 3400 + rng.int(0, 600);
        if (last?.type === "card_peeked") return 1500 + rng.int(0, 500);
        return 1700 + rng.int(0, 900);
    },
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
        const { difficulty, tuning, rng } = ctx;

        if (view.phase === "offering") {
            if (view.myHand.length === 0 || view.validOfferTargets.length === 0) {
                return null;
            }
            if (difficulty === "easy") {
                const cardIndex = rng.int(0, view.myHand.length - 1);
                const actual = view.myHand[cardIndex]!;
                const targetId = rng.pick(view.validOfferTargets);
                const claim = pickClaim(actual, rng, 1 - tuning.bluffRate);
                return {
                    type: "offer_card",
                    data: { targetId, cardIndex, claim },
                };
            }
            const ranked = rankOfferOptions(view, difficulty);
            const chosen = chooseRankedOption(ranked, rng, tuning);
            const actual = view.myHand[chosen.cardIndex]!;
            const claim =
                difficulty === "hard"
                    ? pickTargetedBluffClaim(
                          actual,
                          view,
                          chosen.targetId,
                          rng,
                          tuning.bluffRate,
                      )
                    : pickClaim(actual, rng, tuning.bluffRate);
            return {
                type: "offer_card",
                data: {
                    targetId: chosen.targetId,
                    cardIndex: chosen.cardIndex,
                    claim,
                },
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
            const targetId = choosePassTarget(
                view,
                chain.peekedCard,
                difficulty,
                rng,
            );
            const newClaim =
                difficulty === "hard"
                    ? pickTargetedBluffClaim(
                          chain.peekedCard,
                          view,
                          targetId,
                          rng,
                          tuning.bluffRate,
                      )
                    : pickClaim(chain.peekedCard, rng, tuning.bluffRate);
            return {
                type: "peek_and_pass",
                data: { targetId, newClaim },
            };
        }

        const canPeek = !chain.mustAccept && view.validPassTargets.length > 0;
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

        if (difficulty === "easy") {
            if (canPeek && rng.next() < 0.35) {
                return { type: "peek_card", data: {} };
            }
            const trustProbability = Math.max(
                0.1,
                Math.min(0.7, 0.55 - knownClaimCount * 0.08),
            );
            return rng.next() < trustProbability
                ? { type: "call_true", data: {} }
                : { type: "call_false", data: {} };
        }

        const seenCount = chain.seenByPlayerIds.length;
        const truthProbability = Math.max(
            0.05,
            Math.min(0.85, 0.55 - knownClaimCount * 0.08 - seenCount * 0.04),
        );
        if (difficulty === "hard") {
            if (canPeek && truthProbability >= 0.35 && truthProbability <= 0.65) {
                return { type: "peek_card", data: {} };
            }
            let callTrue = truthProbability >= 0.5;
            if (shouldMakeMistake(rng, tuning)) {
                callTrue = !callTrue;
            }
            return callTrue
                ? { type: "call_true", data: {} }
                : { type: "call_false", data: {} };
        }
        if (canPeek && rng.next() < 0.25) {
            return { type: "peek_card", data: {} };
        }
        let mediumCallTrue = truthProbability >= 0.5;
        if (shouldMakeMistake(rng, tuning)) {
            mediumCallTrue = !mediumCallTrue;
        }
        return mediumCallTrue
            ? { type: "call_true", data: {} }
            : { type: "call_false", data: {} };
    },
});

export const cockroachPokerRegistration = {
    gameTypes: ["cockroach_poker"] as const,
    create: cockroachPokerModule.createAdapter,
};
