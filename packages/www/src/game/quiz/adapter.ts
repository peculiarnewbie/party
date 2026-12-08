import { decodeGameClientMessageOrNull } from "~/effect/schema-helpers";
import type {
    GameAdapterRegistration,
    SendToFn,
} from "~/game/shared/game-adapter-types";
import {
    encodeQuizServerMessage,
    quizClientMessageSchema,
    type QuizClientMessage,
    type QuizPlayerView,
    type QuizState,
} from "./schemas";

function getQuizPlayerView(
    state: QuizState,
    playerId: string,
): QuizPlayerView {
    return {
        players: state.players.map(({ id, name }) => ({ id, name })),
        answers: { ...state.answers },
        myAnswer: state.answers[playerId] ?? null,
    };
}

function sendStateToAll(state: QuizState, sendTo: SendToFn) {
    for (const player of state.players) {
        sendTo(
            player.id,
            encodeQuizServerMessage({
                type: "quiz:state",
                data: getQuizPlayerView(state, player.id),
            }),
        );
    }
}

export const quizRegistration: GameAdapterRegistration<QuizClientMessage> = {
    gameTypes: ["quiz"],
    create: (_gameType, stateRef, _adapterCtx) => {
        const ref = stateRef as { current: QuizState | null };
        return {
            messagePrefix: "quiz:",
            decodeMessage: (json) =>
                decodeGameClientMessageOrNull(
                    "quiz",
                    quizClientMessageSchema,
                    json,
                    {
                        operation: "game-room.quiz-message.decode",
                        component: "quiz-transport",
                    },
                ),
            processMessage: (msg, _broadcast, sendTo) => {
                const state = ref.current;
                if (!state) return;
                if (msg.type === "quiz:answer") {
                    state.answers = {
                        ...state.answers,
                        [msg.playerId]: msg.data.answer,
                    };
                    sendStateToAll(state, sendTo);
                }
            },
            sendStateToPlayer: (playerId, sendTo) => {
                const state = ref.current;
                if (!state) return;
                sendTo(
                    playerId,
                    encodeQuizServerMessage({
                        type: "quiz:state",
                        data: getQuizPlayerView(state, playerId),
                    }),
                );
            },
            initGame: (players, _hostId, _broadcast, sendTo) => {
                ref.current = {
                    players: players.map(({ id, name }) => ({ id, name })),
                    answers: {},
                };
                sendStateToAll(ref.current, sendTo);
            },
            removePlayer: (playerId, _broadcast, sendTo) => {
                const state = ref.current;
                if (!state) return;
                state.players = state.players.filter((p) => p.id !== playerId);
                const { [playerId]: _removed, ...remainingAnswers } =
                    state.answers;
                state.answers = remainingAnswers;
                sendStateToAll(state, sendTo);
            },
            endGame: () => {},
        };
    },
};
