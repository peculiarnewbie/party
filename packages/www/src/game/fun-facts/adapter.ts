import { Schema } from "effect";

import {
    chooseRankedOption,
    shouldMakeMistake,
    type BotDifficulty,
    type BotTuning,
} from "~/game/shared/bot-profile";
import { defineGame } from "~/game/shared/define-game";
import type { Rng } from "~/game/shared/rng";
import {
    emptyDataSchema,
    nonNegativeIntSchema,
} from "~/game/shared/wire-schemas";
import {
    endGameByHost,
    initGame,
    processAction,
    removePlayer as removeFunFactsPlayer,
} from "./engine";
import { funFactsStateSchema } from "./schemas";
import { getFunFactsTableView } from "./table-view";
import { getPlayerViewFromTable } from "./views";

function botNumber(
    rng: Rng,
    difficulty: BotDifficulty,
    tuning: BotTuning,
): number {
    if (difficulty === "easy") return rng.int(1, 99);
    if (difficulty === "medium") return rng.int(15, 85);
    if (shouldMakeMistake(rng, tuning)) return rng.int(10, 90);
    return 50 + rng.int(-20, 20);
}

export const funFactsModule = defineGame({
    gameTypes: ["fun_facts"],
    prefix: "fun_facts",
    stateSchema: funFactsStateSchema,
    actions: {
        next_question: Schema.Struct({
            customQuestion: Schema.optionalKey(
                Schema.mutableKey(Schema.String),
            ),
        }),
        submit_answer: Schema.Struct({
            answer: Schema.mutableKey(Schema.Number),
        }),
        close_answers: emptyDataSchema,
        place_arrow: Schema.Struct({
            position: Schema.mutableKey(nonNegativeIntSchema),
        }),
        next_round: emptyDataSchema,
    },
    init(players, ctx) {
        if (ctx.hostId === null) {
            throw new Error("Cannot init fun_facts: hostId is null");
        }
        return initGame(
            players.map((player) => ({ id: player.id, name: player.name })),
            ctx.hostId,
            { shuffle: (items) => ctx.rng.shuffle(items) },
        );
    },
    reduce(state, action, ctx) {
        if (ctx.isHost && state.hostId !== ctx.playerId) {
            state.hostId = ctx.playerId;
        }

        const engineAction =
            action.type === "next_question"
                ? {
                      type: "next_question" as const,
                      hostId: ctx.playerId,
                      customQuestion: action.data.customQuestion,
                  }
                : action.type === "submit_answer"
                  ? {
                        type: "submit_answer" as const,
                        playerId: ctx.playerId,
                        answer: action.data.answer,
                    }
                  : action.type === "close_answers"
                    ? {
                          type: "close_answers" as const,
                          hostId: ctx.playerId,
                      }
                    : action.type === "place_arrow"
                      ? {
                            type: "place_arrow" as const,
                            playerId: ctx.playerId,
                            position: action.data.position,
                        }
                      : {
                            type: "next_round" as const,
                            hostId: ctx.playerId,
                        };

        const result = processAction(state, engineAction, {
            shuffle: (items) => ctx.rng.shuffle(items),
        });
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
                          teamScore: result.teamScore,
                          maxScore: result.maxScore,
                      }
                    : undefined,
        };
    },
    publicView: (state) => getFunFactsTableView(state),
    toDisplayGame: (pub) => ({ type: "fun_facts", view: pub }),
    playerView: (state, playerId, pub) =>
        getPlayerViewFromTable(state, playerId, pub),
    onPlayerLeave(state, playerId, ctx) {
        if (ctx.hostId && state.hostId !== ctx.hostId) {
            state.hostId = ctx.hostId;
        }
        const result = removeFunFactsPlayer(state, playerId);
        return {
            ok: true,
            state,
            gameOver:
                result?.type === "game_over"
                    ? {
                          teamScore: result.teamScore,
                          maxScore: result.maxScore,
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
                          teamScore: result.teamScore,
                          maxScore: result.maxScore,
                      }
                    : undefined,
        };
    },
    botAction(view, ctx) {
        if (view.phase === "game_over") {
            return null;
        }

        if (view.phase === "waiting" && ctx.isHost) {
            return {
                type: "next_question" as const,
                data: {} as { customQuestion?: string },
            };
        }

        if (view.phase === "answering") {
            if (!view.hasAnswered) {
                return {
                    type: "submit_answer",
                    data: {
                        answer: botNumber(ctx.rng, ctx.difficulty, ctx.tuning),
                    },
                };
            }
            if (
                ctx.isHost &&
                view.totalPlayers >= 2 &&
                view.answeredCount >= view.totalPlayers
            ) {
                return { type: "close_answers", data: {} };
            }
            return null;
        }

        if (view.phase === "placing" && view.isMyTurn) {
            const count = view.placedArrows.length;
            const rawAnswer = view.myAnswer ?? 50;
            const normalized = Math.max(0, Math.min(1, rawAnswer / 100));
            const ideal = Math.min(
                count,
                Math.max(0, Math.round(normalized * count)),
            );
            const ranked = Array.from({ length: count + 1 }, (_, i) => i).sort(
                (a, b) =>
                    Math.abs(a - ideal) - Math.abs(b - ideal) || a - b,
            );
            const position = chooseRankedOption(
                ranked,
                ctx.rng,
                ctx.tuning,
            );
            return {
                type: "place_arrow",
                data: { position },
            };
        }

        if (view.phase === "reveal" && ctx.isHost) {
            return { type: "next_round", data: {} };
        }

        return null;
    },
});

export const funFactsRegistration = {
    gameTypes: funFactsModule.gameTypes,
    create: funFactsModule.createAdapter,
};
