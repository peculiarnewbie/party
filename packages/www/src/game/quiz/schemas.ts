import { Schema } from "effect";

import type { SchemaType } from "~/effect/schema-types";
import { encodeGameServerMessage } from "~/game/shared/game-wire";
import { serverMessageWithData } from "~/game/shared/wire-schemas";

export const quizAnswerTextSchema = Schema.String.check(
    Schema.isMaxLength(1_000),
);

export const quizPlayerSchema = Schema.Struct({
    id: Schema.mutableKey(Schema.String),
    name: Schema.mutableKey(Schema.String),
});

export const quizStateSchema = Schema.Struct({
    players: Schema.mutableKey(Schema.mutable(Schema.Array(quizPlayerSchema))),
    answers: Schema.mutableKey(Schema.Record(Schema.String, Schema.String)),
});

export const quizClientMessageSchema = Schema.Struct({
    type: Schema.mutableKey(Schema.Literal("quiz:answer")),
    playerId: Schema.mutableKey(Schema.String),
    playerName: Schema.mutableKey(Schema.String),
    data: Schema.mutableKey(
        Schema.Struct({
            answer: Schema.mutableKey(quizAnswerTextSchema),
        }),
    ),
});

export const quizPlayerViewSchema = Schema.Struct({
    players: Schema.mutableKey(Schema.mutable(Schema.Array(quizPlayerSchema))),
    answers: Schema.mutableKey(Schema.Record(Schema.String, Schema.String)),
    myAnswer: Schema.mutableKey(Schema.NullOr(Schema.String)),
});

export const quizServerMessageSchema = Schema.Union([
    serverMessageWithData("quiz:state", quizPlayerViewSchema),
    serverMessageWithData(
        "quiz:error",
        Schema.Struct({
            message: Schema.mutableKey(Schema.String),
        }),
    ),
]);

export type QuizPlayer = SchemaType<typeof quizPlayerSchema>;
export type QuizState = SchemaType<typeof quizStateSchema>;
export type QuizClientMessage = SchemaType<typeof quizClientMessageSchema>;
export type QuizPlayerView = SchemaType<typeof quizPlayerViewSchema>;
export type QuizServerMessage = SchemaType<typeof quizServerMessageSchema>;

export function encodeQuizServerMessage(message: QuizServerMessage): string {
    return encodeGameServerMessage(quizServerMessageSchema, message);
}
