import { onSettled } from "solid-js";
import { SampleQuizRoom } from "~/components/sample-quiz-room";
import type { QuizFixtureId } from "~/game/quiz/fixtures";
import { getQuizFixture } from "~/game/quiz/fixtures";
import type {
    QuizClientOutgoing,
    QuizSideEvent,
    QuizPlayerView,
} from "~/game/quiz/connection";
import { createFakeGameConnection } from "~/test/fake-game-connection";
import type { QuizPlayer } from "~/game/quiz/schemas";

interface QuizFixtureHarnessProps {
    fixtureId: QuizFixtureId;
    playerId: string;
    step?: number;
}

interface FixtureWindowState {
    fixtureId: QuizFixtureId;
    playerId: string;
    sentMessages: QuizClientOutgoing[];
    hostActions: string[];
}

declare global {
    interface Window {
        __QUIZ_FIXTURE__?: FixtureWindowState;
    }
}

export function QuizFixtureHarness(props: QuizFixtureHarnessProps) {
    const fixture = getQuizFixture(props.fixtureId);
    const fixtureState: FixtureWindowState = {
        fixtureId: props.fixtureId,
        playerId: props.playerId,
        sentMessages: [],
        hostActions: [],
    };

    const mockPlayers: QuizPlayer[] = [
        { id: "p1", name: "Alice" },
        { id: "p2", name: "Bob" },
        { id: "p3", name: "Cara" },
    ];

    const connection = createFakeGameConnection<
        QuizPlayerView,
        QuizClientOutgoing,
        QuizSideEvent
    >({
        initialView: {
            players: mockPlayers,
            answers: {},
            myAnswer: null,
        },
        onSend: (message) => {
            fixtureState.sentMessages.push(message);
            window.__QUIZ_FIXTURE__ = fixtureState;

            if (message.type === "quiz:answer" && fixture.id === "answered") {
                connection.setView({
                    players: mockPlayers,
                    answers: {
                        p1: "a",
                        p2: "b",
                        p3: "a",
                    },
                    myAnswer: message.data.answer,
                });
            }
        },
    });

    const isHost = fixture.hostPlayerId === props.playerId;

    onSettled(() => {
        window.__QUIZ_FIXTURE__ = fixtureState;
    });

    return (
        <SampleQuizRoom
            roomId={fixture.roomId}
            playerId={props.playerId}
            isHost={isHost}
            connection={connection}
        />
    );
}
