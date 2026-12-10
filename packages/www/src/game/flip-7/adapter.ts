import { Schema } from "effect";

import { chooseRankedOption, shouldMakeMistake, type BotDifficulty, type BotTuning } from "~/game/shared/bot-profile";
import { defineGame } from "~/game/shared/define-game";
import type { Rng } from "~/game/shared/rng";
import { emptyDataSchema } from "~/game/shared/wire-schemas";
import {
    endGameByHost,
    initGame,
    processAction,
    removePlayer as removeFlip7Player,
} from "./engine";
import { flip7StateSchema } from "./schemas";
import { getFlip7TableView } from "./table-view";
import type { Flip7Action } from "./types";
import { getPlayerView, type Flip7PlayerView } from "./views";
import { flip7BotDelayMs } from "./pacing";

function estimateBustProbability(view: Flip7PlayerView): number {
    const me = view.players.find((player) => player.id === view.myId);
    if (!me) {
        return 0;
    }
    const held = new Set(
        me.cards.filter((card) => card.kind === "number" && card.value !== null).map((card) => card.value as number),
    );
    if (held.size === 0) {
        return 0;
    }
    const visibleCounts = new Map<number, number>();
    for (const player of view.players) {
        for (const card of player.cards) {
            if (card.kind === "number" && card.value !== null) {
                visibleCounts.set(card.value, (visibleCounts.get(card.value) ?? 0) + 1);
            }
        }
    }
    const remaining = Math.max(1, view.deckCount);
    let bustCards = 0;
    for (const value of held) {
        bustCards += Math.max(0, value - (visibleCounts.get(value) ?? 0));
    }
    const bustProb = Math.min(0.95, bustCards / remaining);
    if (me.hasSecondChance) {
        return bustProb * bustProb;
    }
    return bustProb;
}

function chooseFlip7Target(
    view: Flip7PlayerView,
    bot: { rng: Rng; difficulty: BotDifficulty; tuning: BotTuning },
): string | null {
    if (view.validTargetIds.length === 0) {
        return null;
    }

    const { rng, difficulty, tuning } = bot;
    if (difficulty === "easy") {
        return rng.pick(view.validTargetIds);
    }

    const validSet = new Set(view.validTargetIds);
    const validPlayers = view.players.filter((player) => validSet.has(player.id));
    if (validPlayers.length === 0) {
        return view.validTargetIds[0] ?? null;
    }

    const card = view.targetChoice?.card;
    const opponents = validPlayers.filter((player) => player.id !== view.myId);

    if (card === "second_chance") {
        if ((difficulty === "medium" || difficulty === "hard") && validSet.has(view.myId)) {
            const me = validPlayers.find((player) => player.id === view.myId);
            const bestOther = [...opponents].sort(
                (a, b) => a.totalScore + a.roundScore - (b.totalScore + b.roundScore),
            )[0];
            const myTotal = me ? me.totalScore + me.roundScore : Number.MAX_SAFE_INTEGER;
            const otherTotal = bestOther ? bestOther.totalScore + bestOther.roundScore : Number.MAX_SAFE_INTEGER;
            if (myTotal <= otherTotal) {
                return view.myId;
            }
        }
        const pool = opponents.length > 0 ? opponents : validPlayers;
        const ranked = [...pool].sort(
            (a, b) => a.totalScore + a.roundScore - (b.totalScore + b.roundScore),
        );
        return chooseRankedOption(ranked.map((player) => player.id), rng, tuning);
    }

    const pool = opponents.length > 0 ? opponents : validPlayers;
    const ranked = [...pool].sort(
        (a, b) => b.totalScore + b.roundScore - (a.totalScore + a.roundScore),
    );
    return chooseRankedOption(ranked.map((player) => player.id), rng, tuning);
}

export const flip7Module = defineGame({
    gameTypes: ["flip_7"],
    prefix: "flip_7",
    stateSchema: flip7StateSchema,
    actions: {
        hit: emptyDataSchema,
        stay: emptyDataSchema,
        choose_target: Schema.Struct({
            targetId: Schema.mutableKey(Schema.String),
        }),
        next_round: emptyDataSchema,
    },
    staleGuard: true,
    init(players, ctx) {
        if (ctx.hostId === null) {
            throw new Error("Cannot init flip_7: hostId is null");
        }
        return initGame(
            players.map((player) => ({ id: player.id, name: player.name })),
            ctx.hostId,
            { rng: ctx.rng },
        );
    },
    reduce(state, action, ctx) {
        if (ctx.isHost && state.hostId !== ctx.playerId) {
            state.hostId = ctx.playerId;
        }

        const engineAction: Flip7Action =
            action.type === "hit"
                ? { type: "hit", playerId: ctx.playerId }
                : action.type === "stay"
                  ? { type: "stay", playerId: ctx.playerId }
                  : action.type === "choose_target"
                    ? {
                          type: "choose_target",
                          playerId: ctx.playerId,
                          targetId: action.data.targetId,
                      }
                    : { type: "next_round", playerId: ctx.playerId };

        const result = processAction(state, engineAction, ctx.rng);
        if (result.type === "error") {
            return { ok: false, error: result.message };
        }

        return {
            ok: true,
            state,
            effects: [result],
            gameOver:
                result.type === "game_over"
                    ? {
                          winners: result.winners,
                          endedByHost: result.endedByHost,
                      }
                    : undefined,
        };
    },
    botThinkDelayMs: flip7BotDelayMs,
    publicView: (state) => getFlip7TableView(state),
    toDisplayGame: (pub) => ({ type: "flip_7", view: pub }),
    playerView: (state, playerId, pub) => getPlayerView(state, playerId, pub),
    onPlayerLeave(state, playerId, ctx) {
        if (ctx.hostId && ctx.hostId !== playerId) {
            state.hostId = ctx.hostId;
        }
        const result = removeFlip7Player(state, playerId, ctx.rng);
        return {
            ok: true,
            state,
            gameOver:
                result?.type === "game_over"
                    ? {
                          winners: result.winners,
                          endedByHost: result.endedByHost,
                      }
                    : undefined,
        };
    },
    onEnd(state) {
        const result = endGameByHost(state);
        return {
            ok: true,
            state,
            gameOver:
                result.type === "game_over"
                    ? {
                          winners: result.winners,
                          endedByHost: result.endedByHost,
                      }
                    : undefined,
        };
    },
    botAction(view, ctx) {
        const bot = { rng: ctx.rng, difficulty: ctx.difficulty, tuning: ctx.tuning };
        if (view.phase === "awaiting_target" && view.requiresMyTargetChoice) {
            const targetId = chooseFlip7Target(view, bot);
            if (!targetId) return null;
            return { type: "choose_target", data: { targetId } };
        }

        if (view.phase === "turn" && (view.canHit || view.canStay)) {
            if (!view.canStay) {
                return { type: "hit", data: {} };
            }

            const me = view.players.find((player) => player.id === view.myId);
            if (!me) {
                return { type: "hit", data: {} };
            }

            const reachesTarget =
                me.roundScore > 0 &&
                me.totalScore + me.roundScore >= view.targetScore;

            let shouldStay: boolean;
            if (ctx.difficulty === "easy") {
                shouldStay = me.uniqueNumberCount >= 3 || me.roundScore >= 20;
            } else if (ctx.difficulty === "medium") {
                shouldStay =
                    reachesTarget ||
                    (!me.hasSecondChance &&
                        (me.uniqueNumberCount >= 4 || me.roundScore >= 26));
            } else {
                if (reachesTarget) {
                    shouldStay = true;
                } else if (me.uniqueNumberCount >= 6) {
                    shouldStay = false;
                } else {
                    const bustProb = estimateBustProbability(view);
                    const hasMultiplier = me.cards.some((card) => card.kind === "multiplier");
                    const gain = 8.3 * (hasMultiplier ? 2 : 1) + 0.6;
                    const expectedValue = (1 - bustProb) * gain - bustProb * me.roundScore;
                    shouldStay = !(expectedValue > 0 && bustProb < 0.12 + ctx.tuning.aggression * 0.28);
                }
            }

            if (!reachesTarget && ctx.difficulty !== "hard" && shouldMakeMistake(ctx.rng, ctx.tuning)) {
                shouldStay = !shouldStay;
            }

            return shouldStay
                ? { type: "stay", data: {} }
                : { type: "hit", data: {} };
        }

        if (view.phase === "round_over" && ctx.isHost) {
            return { type: "next_round", data: {} };
        }

        return null;
    },
});

export const flip7Registration = {
    gameTypes: ["flip_7"] as const,
    create: flip7Module.createAdapter,
};
