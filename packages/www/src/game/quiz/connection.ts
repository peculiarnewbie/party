import type { GameConnection } from "../connection";
import type { QuizPlayerView } from "./schemas";

export type { QuizPlayerView };

export type QuizClientOutgoing = {
    type: "quiz:answer";
    data: { answer: string };
};

export type QuizSideEvent = never;

export type QuizConnection = GameConnection<
    QuizPlayerView,
    QuizClientOutgoing,
    QuizSideEvent
>;
