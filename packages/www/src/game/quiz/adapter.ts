import { Schema } from "effect";

import { defineGame } from "~/game/shared/define-game";
import { quizAnswerTextSchema, quizStateSchema } from "./schemas";

const QUIZ_BOT_ANSWERS = ["a", "b", "c"] as const;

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
    playerView: (state, playerId, _publicView, ctx) => {
        const myAnswer = state.answers[playerId] ?? null;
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
            data: { answer: ctx.rng.pick(QUIZ_BOT_ANSWERS) },
        };
    },
});

export const quizRegistration = {
    gameTypes: ["quiz"] as const,
    create: quizModule.createAdapter,
};
