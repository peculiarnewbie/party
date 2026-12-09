import { Schema } from "effect";

import {
    shouldMakeMistake,
    type BotDifficulty,
    type BotTuning,
} from "~/game/shared/bot-profile";
import { defineGame } from "~/game/shared/define-game";
import type { Rng } from "~/game/shared/rng";
import { emptyDataSchema } from "~/game/shared/wire-schemas";
import {
    endGameByHost,
    initGame,
    processAction,
    removePlayer as removeCheeseThiefPlayer,
} from "./engine";
import { cheeseThiefStateSchema } from "./schemas";
import { getCheeseThiefTableView } from "./table-view";
import { getPlayerViewFromTable } from "./views";
import type { CheeseThiefPlayerView } from "./views";

function botVoteTarget(
    view: CheeseThiefPlayerView,
    rng: Rng,
    difficulty: BotDifficulty,
    tuning: BotTuning,
): string {
    const others = view.players.filter((player) => player.id !== view.myId);
    const observed = new Set(view.observedPlayerIds);
    const unobserved = others.filter((player) => !observed.has(player.id));
    const strategic = unobserved.length > 0 ? unobserved : others;
    if (difficulty === "easy") {
        if (shouldMakeMistake(rng, tuning, 1.67)) {
            return rng.pick(others).id;
        }
        return rng.pick(strategic).id;
    }
    if (shouldMakeMistake(rng, tuning)) {
        return rng.pick(others).id;
    }
    return rng.pick(strategic).id;
}

const BOT_SIMULATION_ROUNDS = 3;

export const cheeseThiefModule = defineGame({
    gameTypes: ["cheese_thief"],
    prefix: "cheese_thief",
    stateSchema: cheeseThiefStateSchema,
    actions: {
        start_day: emptyDataSchema,
        start_voting: emptyDataSchema,
        cast_vote: Schema.Struct({
            targetId: Schema.mutableKey(Schema.String),
        }),
        reveal_votes: emptyDataSchema,
        next_round: emptyDataSchema,
    },
    init(players, ctx) {
        if (ctx.hostId === null) {
            throw new Error("Cannot init cheese_thief: hostId is null");
        }
        return initGame(
            players.map((player) => ({ id: player.id, name: player.name })),
            ctx.hostId,
            {
                shuffle: (items) => ctx.rng.shuffle(items),
                rollDie: () => ctx.rng.int(1, 6),
            },
        );
    },
    reduce(state, action, ctx) {
        if (ctx.isHost && state.hostId !== ctx.playerId) {
            state.hostId = ctx.playerId;
        }

        const engineAction =
            action.type === "start_day"
                ? {
                      type: "start_day" as const,
                      hostId: ctx.playerId,
                  }
                : action.type === "start_voting"
                  ? {
                        type: "start_voting" as const,
                        hostId: ctx.playerId,
                    }
                  : action.type === "cast_vote"
                    ? {
                          type: "cast_vote" as const,
                          playerId: ctx.playerId,
                          targetId: action.data.targetId,
                      }
                    : action.type === "reveal_votes"
                      ? {
                            type: "reveal_votes" as const,
                            hostId: ctx.playerId,
                        }
                      : {
                            type: "next_round" as const,
                            hostId: ctx.playerId,
                        };

        const result = processAction(state, engineAction, {
            shuffle: (items) => ctx.rng.shuffle(items),
            rollDie: () => ctx.rng.int(1, 6),
        });
        if (result.type === "error") {
            return { ok: false, error: result.message };
        }

        return {
            ok: true,
            state,
            effects: [result],
        };
    },
    publicView: (state) => getCheeseThiefTableView(state),
    toDisplayGame: (pub) => ({ type: "cheese_thief", view: pub }),
    playerView: (state, playerId, pub) =>
        getPlayerViewFromTable(state, playerId, pub),
    getPlayerIds(state) {
        const ids = state.players.map((player) => player.id);
        return state.hostId && !ids.includes(state.hostId)
            ? [state.hostId, ...ids]
            : ids;
    },
    onPlayerLeave(state, playerId, ctx) {
        if (ctx.hostId && state.hostId !== ctx.hostId) {
            state.hostId = ctx.hostId;
        }
        removeCheeseThiefPlayer(state, playerId);
        return state;
    },
    onEnd(state) {
        endGameByHost(state);
        return state;
    },
    botAction(view, ctx) {
        if (view.phase === "night") {
            return ctx.isHost ? { type: "start_day", data: {} } : null;
        }

        if (view.phase === "day") {
            return ctx.isHost ? { type: "start_voting", data: {} } : null;
        }

        if (view.phase === "voting") {
            if (!view.hasVoted) {
                const others = view.players.filter(
                    (player) => player.id !== view.myId,
                );
                if (others.length > 0) {
                    return {
                        type: "cast_vote",
                        data: {
                            targetId: botVoteTarget(
                                view,
                                ctx.rng,
                                ctx.difficulty,
                                ctx.tuning,
                            ),
                        },
                    };
                }
            }

            if (
                ctx.isHost &&
                view.votedCount > 0 &&
                view.votedCount >= view.totalVoters
            ) {
                return { type: "reveal_votes", data: {} };
            }

            return null;
        }

        if (view.phase === "reveal") {
            if (ctx.isHost && view.round < BOT_SIMULATION_ROUNDS) {
                return { type: "next_round", data: {} };
            }
            return null;
        }

        return null;
    },
});

export const cheeseThiefRegistration = {
    gameTypes: cheeseThiefModule.gameTypes,
    create: cheeseThiefModule.createAdapter,
};
