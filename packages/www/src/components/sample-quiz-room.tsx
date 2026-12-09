import { createEffect, createSignal, For, Show } from "solid-js";
import type { Component } from "solid-js";
import type { QuizConnection } from "~/game/quiz/connection";
import type { QuizPlayer } from "~/game/quiz/schemas";

type PlayerAnswer = {
    player: QuizPlayer;
    answer: string;
};

const ANSWER_CONFIG = {
    a: { bg: "#c0261a", shadow: "rgba(120,15,8,.55)", label: "A" },
    b: { bg: "#1a3a6e", shadow: "rgba(10,25,55,.55)", label: "B" },
    c: { bg: "#1a1a1a", shadow: "rgba(0,0,0,.45)", label: "C" },
} as const;

type AnswerKey = keyof typeof ANSWER_CONFIG;

const AnswerButton: Component<{
    answer: AnswerKey;
    playerAnswer: string | null;
    onSubmit: (answer: string) => void;
}> = (props) => {
    const cfg = () => ANSWER_CONFIG[props.answer];
    const isSelected = () => props.playerAnswer === props.answer;
    const isAnswered = () => props.playerAnswer !== null;
    const isDimmed = () => isAnswered() && !isSelected();

    return (
        <button
            data-testid={`quiz-answer-${props.answer}`}
            onClick={() => props.onSubmit(props.answer)}
            disabled={isAnswered()}
            style={{
                background: isDimmed() ? "#c9c0b0" : cfg().bg,
                color: isDimmed() ? "#9a9080" : "#ddd5c4",
                "box-shadow": isAnswered() ? "none" : `4px 4px 0 ${cfg().shadow}`,
                opacity: isDimmed() ? "0.45" : "1",
            }}
            class="w-full flex items-center gap-4 text-left border-2 border-[#1a1a1a] px-5 py-[1.1rem] cursor-pointer transition-all duration-[120ms] disabled:cursor-default enabled:hover:-translate-x-0.5 enabled:hover:-translate-y-0.5"
        >
            <span
                class="w-10 h-10 flex-shrink-0 flex items-center justify-center font-bebas text-[1.4rem]"
                style={{ background: "rgba(255,255,255,.13)" }}
            >
                {cfg().label}
            </span>
            <span class="font-bebas text-[1.2rem] tracking-[.06em]">
                Answer {cfg().label}
            </span>
            <Show when={isSelected()}>
                <span data-testid="quiz-locked-label" class="ml-auto font-bebas text-[.75rem] tracking-[.18em] opacity-80">
                    LOCKED
                </span>
            </Show>
        </button>
    );
};

export const SampleQuizRoom: Component<{
    roomId: string;
    playerId: string | null;
    isHost: boolean;
    connection: QuizConnection;
    onEndGame?: () => void;
    onReturnToLobby?: () => void;
}> = (props) => {
    const [localAnswer, setLocalAnswer] = createSignal<string | null>(null);
    const view = () => props.connection.view();
    createEffect(
        () => view()?.myAnswer,
        (current, previous) => {
            if (previous !== undefined && previous !== null && current === null)
                setLocalAnswer(null);
        },
    );
    createEffect(
        () => props.connection.error(),
        (message) => {
            if (message) setLocalAnswer(null);
        },
    );
    const playerAnswer = () => view()?.myAnswer ?? localAnswer();
    const playerAnswers = (): PlayerAnswer[] => {
        const current = view();
        if (!current) return [];
        return current.players
            .filter((p) => current.answers[p.id] !== undefined)
            .map((p) => ({
                player: p,
                answer: current.answers[p.id]!,
            }));
    };

    const submitAnswer = (answer: string) => {
        setLocalAnswer(answer);
        props.connection.send({
            type: "quiz:answer",
            data: { answer },
        });
    };

    return (
        <div data-testid="quiz-room" class="min-h-screen grid grid-cols-[2fr_1fr] bg-[#ddd5c4] font-karla overflow-hidden max-sm:grid-cols-1">
            <Show
                when={view()}
                fallback={
                    <div class="col-span-full flex min-h-screen items-center justify-center max-sm:px-6">
                        <p role="status" class="font-bebas text-xl tracking-[.18em] text-[#1a3a6e]">
                            LOADING QUIZ...
                        </p>
                    </div>
                }
            >
            {/* ── Left: question + answers ── */}
            <div class="pt-12 pr-10 pb-20 pl-12 flex flex-col justify-center min-h-screen relative z-[1] max-sm:px-6 max-sm:py-10">
                <Show when={props.isHost}>
                    <div class="mb-6 flex flex-wrap gap-3">
                        <button
                            type="button"
                            data-testid="quiz-end-button"
                            onClick={() => props.onEndGame?.()}
                            class="font-bebas text-[.8rem] tracking-[.16em] bg-[#c0261a] text-[#ddd5c4] border-2 border-[#1a1a1a] px-3 py-1.5 shadow-[2px_2px_0_#1a1a1a] transition-all duration-[120ms] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[4px_4px_0_#1a1a1a]"
                        >
                            END
                        </button>
                        <button
                            type="button"
                            data-testid="quiz-return-button"
                            onClick={() => props.onReturnToLobby?.()}
                            class="font-bebas text-[.8rem] tracking-[.16em] bg-[#ddd5c4] text-[#1a1a1a] border-2 border-[#1a1a1a] px-3 py-1.5 shadow-[2px_2px_0_#1a1a1a] transition-all duration-[120ms] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[4px_4px_0_#1a1a1a]"
                        >
                            RETURN TO LOBBY
                        </button>
                    </div>
                </Show>
                <Show when={props.connection.error()}>
                    {(message) => (
                        <p role="alert" class="mb-6 border-2 border-[#c0261a] bg-[#ddd5c4] p-3 text-[#c0261a]">
                            {message()}
                        </p>
                    )}
                </Show>
                <div data-testid="quiz-round-label" class="inline-block self-start font-bebas text-[.95rem] tracking-[.18em] bg-[#1a3a6e] text-[#ddd5c4] px-4 py-1 mb-6">
                    Round 1
                </div>

                <h1 data-testid="quiz-question" class="font-bebas text-[clamp(2rem,4vw,3.5rem)] text-[#1a1a1a] leading-[1.05] tracking-[.02em] m-0 mb-6">
                    This is a sample question
                </h1>

                <div class="h-[3px] bg-[#1a1a1a] mb-8" />

                <div class="flex flex-col gap-3 max-w-lg">
                    <AnswerButton
                        answer="a"
                        playerAnswer={playerAnswer()}
                        onSubmit={submitAnswer}
                    />
                    <AnswerButton
                        answer="b"
                        playerAnswer={playerAnswer()}
                        onSubmit={submitAnswer}
                    />
                    <AnswerButton
                        answer="c"
                        playerAnswer={playerAnswer()}
                        onSubmit={submitAnswer}
                    />
                </div>

                <Show when={playerAnswer()}>
                    <div data-testid="quiz-waiting" class="mt-8 flex items-center gap-3">
                        <div class="h-[2px] w-8 bg-[#b8ae9e]" />
                        <span class="font-bebas text-[.75rem] tracking-[.2em] text-[#9a9080]">
                            WAITING FOR RESULTS
                        </span>
                    </div>
                </Show>
            </div>

            {/* ── Right: navy slab ── */}
            <div class="bg-[#1a3a6e] relative overflow-hidden max-sm:min-h-64 sm:[clip-path:polygon(22%_0,100%_0,100%_100%,0%_100%)]">
                {/* Concentric rings */}
                <div
                    class="absolute rounded-full border-2 border-white/[.07]"
                    style={{ width: "320px", height: "320px", top: "50%", left: "50%", transform: "translate(-50%,-50%)" }}
                />
                <div
                    class="absolute rounded-full border-2 border-white/[.07]"
                    style={{ width: "200px", height: "200px", top: "50%", left: "50%", transform: "translate(-50%,-50%)" }}
                />

                {/* Guest: show chosen answer big, or prompt */}
                <Show
                    when={!props.isHost}
                >
                    <Show
                        when={playerAnswer()}
                        fallback={
                            <div
                                data-testid="quiz-choose-prompt"
                                class="absolute top-[38%] left-1/2 text-center"
                                style={{ transform: "translateX(-50%)", animation: "bob1 4s ease-in-out infinite" }}
                            >
                                <div class="font-bebas text-[.65rem] tracking-[.22em] text-[#ddd5c4] opacity-45 leading-relaxed">
                                    CHOOSE YOUR
                                    <br />
                                    ANSWER
                                </div>
                            </div>
                        }
                    >
                        <div
                            data-testid="quiz-my-answer"
                            class="absolute top-[32%] left-1/2 text-center"
                            style={{ transform: "translateX(-50%)", animation: "bob2 4s ease-in-out infinite" }}
                        >
                            <div class="font-bebas text-[.6rem] tracking-[.25em] text-[#ddd5c4] opacity-45 mb-2">
                                YOUR ANSWER
                            </div>
                            <div class="font-bebas text-[6rem] leading-none text-[#f5c542]">
                                {playerAnswer()?.toUpperCase()}
                            </div>
                        </div>
                    </Show>
                </Show>

                {/* Host: see all player answers */}
                <Show when={props.isHost}>
                    <div data-testid="quiz-host-answers" class="absolute inset-0 flex flex-col justify-center px-8 py-10 overflow-y-auto max-sm:px-6 sm:pl-[27%] sm:pr-[9%]">
                        <div class="font-bebas text-[.6rem] tracking-[.28em] text-[#f7f2de] opacity-75 mb-4">
                            PLAYER ANSWERS
                        </div>
                        <For each={playerAnswers()}>
                            {(pa) => (
                                <div class="flex items-center gap-3 mb-3">
                                    <span class="w-7 h-7 flex-shrink-0 flex items-center justify-center bg-[#ddd5c4] text-[#1a3a6e] font-bebas text-[.9rem]">
                                        {pa.player.name.charAt(0).toUpperCase()}
                                    </span>
                                    <span class="font-bebas text-[.9rem] tracking-[.04em] text-[#ddd5c4] flex-1 truncate">
                                        {pa.player.name}
                                    </span>
                                    <span class="flex h-8 min-w-8 items-center justify-center border-2 border-[#1a1a1a] bg-[#f5c542] px-2 font-bebas text-[1.1rem] tracking-[.05em] text-[#1a1a1a] shadow-[2px_2px_0_rgba(0,0,0,.45)]">
                                        {pa.answer.toUpperCase()}
                                    </span>
                                </div>
                            )}
                        </For>
                        <Show when={playerAnswers().length === 0}>
                            <div
                                data-testid="quiz-host-waiting"
                                class="font-bebas text-[.8rem] tracking-[.12em] text-[#f7f2de] opacity-70"
                                style={{ animation: "bob1 4s ease-in-out infinite" }}
                            >
                                WAITING FOR ANSWERS...
                            </div>
                        </Show>
                    </div>
                </Show>

                {/* Token accents (guest view only) */}
                <Show when={!props.isHost}>
                    <div
                        style={{ position: "absolute", bottom: "18%", left: "24%", opacity: ".28", animation: "bob3 5s ease-in-out .5s infinite" }}
                    >
                        <svg width="38" height="38" viewBox="0 0 36 36" fill="none">
                            <circle cx="18" cy="18" r="16" fill="#ddd5c4" />
                            <circle cx="18" cy="18" r="11" fill="none" stroke="white" stroke-width="1.5" stroke-opacity=".3" />
                            <circle cx="18" cy="18" r="4" fill="white" fill-opacity=".5" />
                        </svg>
                    </div>
                    <div
                        style={{ position: "absolute", top: "70%", right: "10%", opacity: ".2", animation: "bob1 6s ease-in-out 2s infinite" }}
                    >
                        <svg width="22" height="22" viewBox="0 0 36 36" fill="none">
                            <circle cx="18" cy="18" r="16" fill="#c0261a" />
                            <circle cx="18" cy="18" r="4" fill="white" fill-opacity=".5" />
                        </svg>
                    </div>
                </Show>
            </div>
            </Show>
        </div>
    );
};
