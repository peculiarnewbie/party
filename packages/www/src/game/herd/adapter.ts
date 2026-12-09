import { Schema } from "effect";

import {
    chooseRankedOption,
    shouldMakeMistake,
    type BotDifficulty,
    type BotTuning,
} from "~/game/shared/bot-profile";
import { defineGame } from "~/game/shared/define-game";
import type { Rng } from "~/game/shared/rng";
import { emptyDataSchema, shortTextSchema } from "~/game/shared/wire-schemas";
import {
    endGameByHost,
    initGame,
    processAction,
    promoteHost,
    removePlayer as removeHerdPlayer,
} from "./engine";
import { herdStateSchema } from "./schemas";
import { getHerdTableView } from "./table-view";
import { getPlayerViewFromTable } from "./views";

const KEYWORD_ANSWER_BANKS: readonly {
    keywords: readonly string[];
    answers: readonly string[];
}[] = [
    {
        keywords: ["pizza", "topping"],
        answers: ["Pepperoni", "Cheese", "Mushroom"],
    },
    {
        keywords: ["breakfast", "food", "eat", "meal", "sandwich", "pasta", "soup", "dessert", "cookie", "candy", "ice cream", "cheese"],
        answers: ["Pizza", "Chocolate", "Pasta"],
    },
    {
        keywords: ["fruit", "berry"],
        answers: ["Apple", "Strawberry", "Banana"],
    },
    {
        keywords: ["vegetable", "salad"],
        answers: ["Broccoli", "Carrot", "Lettuce"],
    },
    {
        keywords: ["color", "paint", "yellow", "red", "green"],
        answers: ["Blue", "Red", "Yellow"],
    },
    {
        keywords: ["animal", "zoo", "pet", "ocean", "bird", "fish"],
        answers: ["Dog", "Lion", "Dolphin"],
    },
    {
        keywords: ["country", "europe", "landmark", "river", "city"],
        answers: ["France", "Italy", "Japan"],
    },
    {
        keywords: ["movie", "villain", "cartoon", "disney", "superhero", "tv", "character", "book", "quote"],
        answers: ["Batman", "Mickey Mouse", "Star Wars"],
    },
    {
        keywords: ["sport", "ball", "athlete", "gym"],
        answers: ["Soccer", "Basketball", "Tennis"],
    },
    {
        keywords: ["game", "board", "card", "video"],
        answers: ["Monopoly", "Mario", "Chess"],
    },
    {
        keywords: ["music", "band", "instrument", "song", "dance"],
        answers: ["Guitar", "Piano", "Pop"],
    },
    {
        keywords: ["number", "count", "age"],
        answers: ["7", "10", "3"],
    },
    {
        keywords: ["day", "week", "holiday", "halloween", "christmas"],
        answers: ["Saturday", "Christmas", "Friday"],
    },
    {
        keywords: ["season", "summer", "winter", "snow", "weather", "beach", "cold"],
        answers: ["Summer", "Sunscreen", "Snow"],
    },
    {
        keywords: ["kitchen", "bathroom", "office", "classroom", "hospital", "hotel", "refrigerator", "drawer", "toolbox", "wallet", "bag", "airport"],
        answers: ["Phone", "Keys", "Toothbrush"],
    },
];

const FALLBACK_ANSWERS = ["Coffee", "Phone", "Pizza"] as const;

function pickHerdAnswer(
    question: string | null,
    rng: Rng,
    difficulty: BotDifficulty = "medium",
    tuning?: BotTuning,
): string {
    const lower = (question ?? "").toLowerCase();
    let pool: readonly string[] = FALLBACK_ANSWERS;

    for (const bank of KEYWORD_ANSWER_BANKS) {
        if (bank.keywords.some((keyword) => lower.includes(keyword))) {
            pool = bank.answers;
            break;
        }
    }

    if (tuning === undefined) {
        const roll = rng.next();
        if (roll < 0.55) {
            return pool[0]!;
        }
        if (roll < 0.85 && pool.length > 1) {
            return pool[1]!;
        }
        return rng.pick(pool);
    }

    if (difficulty === "easy") {
        if (
            pool.length > 1 &&
            shouldMakeMistake(rng, tuning, 1.6)
        ) {
            return pool[pool.length - 1]!;
        }
        if (pool.length > 1 && rng.next() < 0.2) {
            return pool[1]!;
        }
        return pool[0]!;
    }

    return chooseRankedOption(pool, rng, tuning);
}

export const herdModule = defineGame({
    gameTypes: ["herd"],
    prefix: "herd",
    stateSchema: herdStateSchema,
    actions: {
        toggle_pink_cow: Schema.Struct({
            enabled: Schema.mutableKey(Schema.Boolean),
        }),
        next_question: Schema.Struct({
            customQuestion: Schema.optionalKey(
                Schema.mutableKey(Schema.String),
            ),
        }),
        submit_answer: Schema.Struct({
            answer: Schema.mutableKey(shortTextSchema),
        }),
        close_answers: emptyDataSchema,
        merge_groups: Schema.Struct({
            groupId1: Schema.mutableKey(Schema.String),
            groupId2: Schema.mutableKey(Schema.String),
        }),
        separate_answer: Schema.Struct({
            groupId: Schema.mutableKey(Schema.String),
            answer: Schema.mutableKey(shortTextSchema),
        }),
        confirm_scoring: emptyDataSchema,
        next_round: emptyDataSchema,
    },
    init(players, ctx) {
        if (ctx.hostId === null) {
            throw new Error("Cannot init herd: hostId is null");
        }
        return initGame(
            players.map((player) => ({ id: player.id, name: player.name })),
            ctx.hostId,
            { shuffle: (items) => ctx.rng.shuffle(items) },
        );
    },
    reduce(state, action, ctx) {
        const promotion =
            ctx.isHost &&
            (state.hostId !== ctx.playerId ||
                state.players.some((player) => player.id === ctx.playerId))
                ? promoteHost(state, ctx.playerId)
                : null;
        if (promotion?.type === "game_over") {
            return {
                ok: true,
                state,
                gameOver: { winnerId: promotion.winnerId },
            };
        }

        const engineAction =
            action.type === "toggle_pink_cow"
                ? {
                      type: "toggle_pink_cow" as const,
                      hostId: ctx.playerId,
                      enabled: action.data.enabled,
                  }
                : action.type === "next_question"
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
                      : action.type === "merge_groups"
                        ? {
                              type: "merge_groups" as const,
                              hostId: ctx.playerId,
                              groupId1: action.data.groupId1,
                              groupId2: action.data.groupId2,
                          }
                        : action.type === "separate_answer"
                          ? {
                                type: "separate_answer" as const,
                                hostId: ctx.playerId,
                                groupId: action.data.groupId,
                                answer: action.data.answer,
                            }
                          : action.type === "confirm_scoring"
                            ? {
                                  type: "confirm_scoring" as const,
                                  hostId: ctx.playerId,
                              }
                            : {
                                  type: "next_round" as const,
                                  hostId: ctx.playerId,
                              };

        const result = processAction(state, engineAction, {
            shuffle: (items) => ctx.rng.shuffle(items),
        });
        if (result.type === "error") {
            if (promotion) {
                return { ok: true, state };
            }
            return { ok: false, error: result.message };
        }

        return {
            ok: true,
            state,
            effects: [result],
            gameOver:
                result.type === "game_over"
                    ? { winnerId: result.winnerId }
                    : undefined,
        };
    },
    publicView: (state) => getHerdTableView(state),
    toDisplayGame: (pub) => ({ type: "herd", view: pub }),
    playerView: (state, playerId, pub) =>
        getPlayerViewFromTable(state, playerId, pub),
    getPlayerIds(state) {
        const ids = state.players.map((player) => player.id);
        return state.hostId && !ids.includes(state.hostId)
            ? [state.hostId, ...ids]
            : ids;
    },
    onPlayerLeave(state, playerId, ctx) {
        const promotion =
            ctx.hostId &&
            (state.hostId !== ctx.hostId ||
                state.players.some((player) => player.id === ctx.hostId))
                ? promoteHost(state, ctx.hostId)
                : null;
        const result = removeHerdPlayer(state, playerId);
        const gameOverResult =
            result?.type === "game_over" ? result : promotion;
        return {
            ok: true,
            state,
            gameOver:
                gameOverResult?.type === "game_over"
                    ? { winnerId: gameOverResult.winnerId }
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
                    ? { winnerId: result.winnerId }
                    : undefined,
        };
    },
    botAction(view, ctx) {
        if (view.phase === "game_over") {
            return null;
        }

        if (ctx.isHost) {
            if (view.phase === "waiting") {
                return {
                    type: "next_question" as const,
                    data: {} as { customQuestion?: string },
                };
            }
            if (
                view.phase === "answering" &&
                view.totalPlayers > 0 &&
                view.answeredCount >= view.totalPlayers
            ) {
                return { type: "close_answers", data: {} };
            }
            if (view.phase === "reveal" || view.phase === "scored") {
                return { type: "next_round", data: {} };
            }
            return null;
        }

        if (view.phase === "answering" && !view.hasAnswered) {
            return {
                type: "submit_answer",
                data: {
                    answer: pickHerdAnswer(
                        view.currentQuestion,
                        ctx.rng,
                        ctx.difficulty,
                        ctx.tuning,
                    ),
                },
            };
        }

        return null;
    },
});

export const herdRegistration = {
    gameTypes: herdModule.gameTypes,
    create: herdModule.createAdapter,
};
