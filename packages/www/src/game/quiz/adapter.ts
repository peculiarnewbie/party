import { Schema } from "effect";

import type { BotTuning } from "~/game/shared/bot-profile";
import { defineGame } from "~/game/shared/define-game";
import type { Rng } from "~/game/shared/rng";
import { quizAnswerTextSchema, quizStateSchema } from "./schemas";

const QUIZ_BOT_ANSWERS = ["a", "b", "c"] as const;

function hashId(id: string): number {
    let sum = 0;
    for (let i = 0; i < id.length; i++) sum += id.charCodeAt(i);
    return sum;
}

function botAnswer(
    playerId: string,
    rng: Rng,
    difficulty: string,
    tuning: BotTuning,
): string {
    const favoured = QUIZ_BOT_ANSWERS[hashId(playerId) % QUIZ_BOT_ANSWERS.length];
    const base =
        difficulty === "easy" ? 0.75 : difficulty === "medium" ? 0.5 : 1 / 3;
    const adjusted = Math.min(
        0.9,
        Math.max(1 / 3, base + (0.4 - tuning.bluffRate) * 0.2),
    );
    if (rng.next() < adjusted) return favoured;
    return rng.pick(QUIZ_BOT_ANSWERS);
}

export const quizModule = defineGame({
    gameTypes: ["quiz"],
    prefix: "quiz",
    stateSchema: quizStateSchema,
    actions: {
        answer: Schema.Struct({
            answer: Schema.mutableKey(quizAnswerTextSchema),
        }),
    },
    init: (players) => ({
        players: players.map(({ id, name }) => ({ id, name })),
        answers: {},
    }),
    reduce: (state, action, ctx) => ({
        ok: true,
        state: {
            ...state,
            answers: {
                ...state.answers,
                [ctx.playerId]: action.data.answer,
            },
        },
    }),
    playerView: (
        state,
        playerId,
        _publicView,
        ctx,
    ): {
        players: { id: string; name: string }[];
        answers: Record<string, string>;
        myAnswer: string | null;
    } => {
        const myAnswer: string | null = state.answers[playerId] ?? null;
        return {
            players: state.players.map(({ id, name }) => ({ id, name })),
            answers: ctx.isHost
                ? { ...state.answers }
                : myAnswer !== null
                  ? { [playerId]: myAnswer }
                  : {},
            myAnswer,
        };
    },
    onPlayerLeave: (state, playerId) => {
        const { [playerId]: _removed, ...remainingAnswers } = state.answers;
        return {
            players: state.players.filter((player) => player.id !== playerId),
            answers: remainingAnswers,
        };
    },
    onEnd: (state) => state,
    botAction: (view, ctx) => {
        if (view.myAnswer !== null) {
            return null;
        }
        return {
            type: "answer",
            data: {
                answer: botAnswer(
                    ctx.playerId,
                    ctx.rng,
                    ctx.difficulty,
                    ctx.tuning,
                ),
            },
        };
    },
});

export const quizRegistration = {
    gameTypes: ["quiz"] as const,
    create: quizModule.createAdapter,
};
