import {
    createSignal,
    createMemo,
    For,
    Show,
    Switch,
    Match,
    onCleanup,
} from "solid-js";
import type { Component } from "solid-js";
import type {
    RpsPlayerView,
    RpsMatchView,
    RpsRoundView,
    RpsThrowView,
} from "~/game/rps";
import type { RpsChoice, BestOf } from "~/game/rps";
import { getRoundLabel } from "~/game/rps";
import type { RpsConnection } from "~/game/rps/connection";
import { createActionLock } from "~/game/use-action-lock";

interface RpsRoomProps {
    roomId: string;
    playerId: string | null;
    isHost: boolean;
    connection: RpsConnection;
    onEndGame: () => void;
    onReturnToLobby: () => void;
}

const CHOICE_LABEL: Record<RpsChoice, string> = {
    rock: "ROCK",
    paper: "PAPER",
    scissors: "SCISSORS",
};

export const RpsRoom: Component<RpsRoomProps> = (props) => {
    const gameView = () => props.connection.view();
    const actionLock = createActionLock(
        gameView,
        () => props.connection.error(),
    );
    const [announcement, setAnnouncement] = createSignal<string | null>(null);
    const [announcementKey, setAnnouncementKey] = createSignal(0);

    let showTimer: ReturnType<typeof setTimeout> | undefined;
    let dismissTimer: ReturnType<typeof setTimeout> | undefined;
    const clearAnnouncementTimers = () => {
        if (showTimer !== undefined) clearTimeout(showTimer);
        if (dismissTimer !== undefined) clearTimeout(dismissTimer);
        showTimer = undefined;
        dismissTimer = undefined;
    };
    onCleanup(clearAnnouncementTimers);

    const showAnnouncement = (text: string) => {
        clearAnnouncementTimers();
        setAnnouncement(null);
        setAnnouncementKey((k) => k + 1);
        showTimer = setTimeout(() => {
            setAnnouncement(text);
            dismissTimer = setTimeout(() => setAnnouncement(null), 3000);
        }, 30);
    };

    const playerName = (id: string) => {
        const view = gameView();
        if (!view) return "SOMEONE";
        return (
            view.players.find((p) => p.id === id)?.name?.toUpperCase() ??
            "SOMEONE"
        );
    };

    onCleanup(
        props.connection.subscribe((event) => {
            if (event.type === "rps:action") {
                if (event.data.type === "round_advanced") {
                    showAnnouncement(
                        getRoundLabel(
                            event.data.roundNumber,
                            gameView()?.totalRounds ?? 1,
                        ),
                    );
                }
                if (event.data.type === "best_of_changed") {
                    showAnnouncement(`BEST OF ${event.data.bestOf}`);
                }
                return;
            }

            if (event.type === "rps:game_over") {
                const winnerId = event.data.winnerId;
                if (winnerId) {
                    showAnnouncement(
                        `${playerName(winnerId)} WINS THE TOURNAMENT!`,
                    );
                }
            }
        }),
    );

    const throwChoice = (choice: RpsChoice) => {
        actionLock.run(() =>
            props.connection.send({ type: "rps:throw", data: { choice } }),
        );
    };

    const nextRound = () => {
        actionLock.run(() =>
            props.connection.send({ type: "rps:next_round", data: {} }),
        );
    };

    const setBestOf = (bo: BestOf) => {
        props.connection.send({ type: "rps:set_best_of", data: { bestOf: bo } });
    };

    const myMatch = createMemo(() => gameView()?.myMatch ?? null);
    const phase = createMemo(() => gameView()?.phase ?? "throwing");
    const currentRound = createMemo(() => gameView()?.currentRound ?? 1);
    const bestOf = createMemo(() => gameView()?.bestOf ?? 3);
    const totalRounds = createMemo(() => gameView()?.totalRounds ?? 1);

    const currentRoundView = createMemo(() => {
        const view = gameView();
        if (!view) return null;
        return (
            view.rounds.find((r) => r.roundNumber === view.currentRound) ??
            null
        );
    });

    const hasBye = createMemo(() => {
        const round = currentRoundView();
        return round?.byePlayer?.id === props.playerId;
    });

    const bestOfDisabled = createMemo(() => {
        if (phase() === "tournament_over") return true;
        const round = currentRoundView();
        return (
            round?.matches.some(
                (match) =>
                    match.throws.length > 0 ||
                    match.player1Wins > 0 ||
                    match.player2Wins > 0 ||
                    match.myChoice !== null ||
                    match.opponentHasThrown,
            ) ?? false
        );
    });

    const isEliminated = createMemo(() => {
        const view = gameView();
        if (!view) return false;
        const me = view.players.find((p) => p.id === props.playerId);
        return me?.eliminated ?? false;
    });

    const matchComplete = createMemo(() => {
        const m = myMatch();
        return m?.status === "complete";
    });

    const lastThrow = createMemo<RpsThrowView | null>(() => {
        const m = myMatch();
        if (!m || m.throws.length === 0) return null;
        return m.throws[m.throws.length - 1];
    });

    return (
        <div data-testid="rps-room" class="min-h-screen paper text-ink font-karla flex flex-col">
            <div class="flex items-center justify-between px-4 py-3 bg-kraft border-b-3 border-ink">
                <div class="flex items-center gap-3">
                    <span data-testid="rps-title" class="font-bebas text-[1.1rem] tracking-[.12em] text-ink">
                        RPS TOURNAMENT
                    </span>
                    <Show when={gameView()}>
                        <span data-testid="rps-round-label" class="font-bebas text-[.75rem] tracking-[.15em] text-muted">
                            {getRoundLabel(currentRound(), totalRounds())}
                        </span>
                    </Show>
                </div>
                <div class="flex items-center gap-3">
                    <Show
                        when={props.isHost}
                        fallback={
                            <span data-testid="rps-best-of-label" class="font-bebas text-[.65rem] tracking-[.15em] text-muted">
                                BO{bestOf()}
                            </span>
                        }
                    >
                        <BestOfSelector
                            current={bestOf()}
                            onChange={setBestOf}
                            disabled={bestOfDisabled()}
                        />
                    </Show>
                    <Show when={props.isHost && phase() !== "tournament_over"}>
                        <button
                            data-testid="rps-end-button"
                            class="font-bebas text-[.7rem] tracking-[.15em] bg-tomato text-cream border-2 border-ink px-2 py-0.5 shadow-[2px_2px_0_#1a1a1a] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[4px_4px_0_#1a1a1a] transition-all duration-[120ms]"
                            onClick={props.onEndGame}
                        >
                            END
                        </button>
                    </Show>
                </div>
            </div>

            <Show when={announcement()}>
                <div
                    class="text-center py-2 px-4 animate-fade-in"
                    style={{ "--fade-key": announcementKey() } as any}
                >
                    <span class="font-bebas text-[1.4rem] tracking-[.12em] text-navy border-2 border-ink bg-cream px-3 py-0.5 shadow-[3px_3px_0_#1a1a1a]">
                        {announcement()}
                    </span>
                </div>
            </Show>

            <Show when={props.connection.error()}>
                {(message) => (
                    <p
                        role="alert"
                        class="mx-4 mt-2 border-2 border-ink bg-cream px-4 py-2 text-center font-karla text-sm text-tomato shadow-ink-sm"
                    >
                        {message()}
                    </p>
                )}
            </Show>

            <div class="flex-1 px-4 py-4 flex flex-col gap-4 overflow-y-auto">
                <Switch
                    fallback={
                        <p
                            role="status"
                            class="py-8 text-center font-bebas text-[.8rem] tracking-[.18em] text-muted animate-pulse"
                        >
                            <Show
                                when={gameView()}
                                fallback="LOADING..."
                            >
                                WAITING FOR YOUR MATCH...
                            </Show>
                        </p>
                    }
                >
                    <Match when={phase() === "tournament_over" && gameView()}>
                        <TournamentOverScreen
                            view={gameView()!}
                            playerName={playerName}
                            onReturnToLobby={props.onReturnToLobby}
                            isHost={props.isHost}
                        />
                    </Match>
                    <Match
                        when={
                            phase() === "round_results" && currentRoundView()
                        }
                    >
                        <RoundResultsScreen
                            round={currentRoundView()!}
                            playerName={playerName}
                            isHost={props.isHost}
                            onNextRound={nextRound}
                            disabled={actionLock.pending()}
                        />
                    </Match>
                    <Match
                        when={
                            phase() === "throwing" &&
                            myMatch() &&
                            !matchComplete()
                        }
                    >
                        <ActiveMatchScreen
                            match={myMatch()!}
                            playerId={props.playerId ?? ""}
                            bestOf={bestOf()}
                            disabled={actionLock.pending()}
                            onThrow={throwChoice}
                            lastThrow={lastThrow()}
                            roundLabel={getRoundLabel(
                                currentRound(),
                                totalRounds(),
                            )}
                        />
                    </Match>
                    <Match when={phase() === "throwing" && matchComplete()}>
                        <MatchCompleteWaiting
                            match={myMatch()!}
                            playerId={props.playerId ?? ""}
                        />
                    </Match>
                    <Match when={phase() === "throwing" && hasBye()}>
                        <ByeScreen />
                    </Match>
                    <Match when={isEliminated()}>
                        <EliminatedScreen />
                    </Match>
                </Switch>

                <Show when={gameView()}>
                    <BracketDisplay
                        rounds={gameView()!.rounds}
                        totalRounds={totalRounds()}
                        currentRound={currentRound()}
                        playerId={props.playerId ?? ""}
                    />
                </Show>
            </div>
        </div>
    );
};

function BestOfSelector(props: {
    current: BestOf;
    onChange: (bo: BestOf) => void;
    disabled?: boolean;
}) {
    return (
        <div class="flex gap-1">
            <For each={[1, 3, 5] as BestOf[]}>
                {(bo) => (
                    <button
                        disabled={props.disabled}
                        class={`font-bebas text-[.65rem] tracking-[.1em] px-2 py-0.5 border-2 border-ink transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                            props.current === bo
                                ? "bg-sun text-ink shadow-[2px_2px_0_#1a1a1a]"
                                : "bg-cream text-muted hover:text-ink"
                        }`}
                        onClick={() => props.onChange(bo)}
                    >
                        BO{bo}
                    </button>
                )}
            </For>
        </div>
    );
}

function ActiveMatchScreen(props: {
    match: RpsMatchView;
    playerId: string;
    bestOf: BestOf;
    disabled?: boolean;
    onThrow: (choice: RpsChoice) => void;
    lastThrow: RpsThrowView | null;
    roundLabel: string;
}) {
    const isP1 = () => props.match.player1.id === props.playerId;
    const opponent = () =>
        isP1() ? props.match.player2 : props.match.player1;
    const myWins = () =>
        isP1() ? props.match.player1Wins : props.match.player2Wins;
    const oppWins = () =>
        isP1() ? props.match.player2Wins : props.match.player1Wins;
    const myChoice = () => props.match.myChoice;
    const needsToThrow = () => !myChoice() && props.match.status === "active";
    const needed = () => Math.ceil(props.bestOf / 2);

    const lastThrowResult = () => {
        if (!props.lastThrow) return null;
        const myC = isP1()
            ? props.lastThrow.player1Choice
            : props.lastThrow.player2Choice;
        const oppC = isP1()
            ? props.lastThrow.player2Choice
            : props.lastThrow.player1Choice;
        const won = props.lastThrow.winnerId === props.playerId;
        const draw = props.lastThrow.winnerId === null;
        return { myChoice: myC, oppChoice: oppC, won, draw };
    };

    return (
        <div data-testid="rps-active-match" class="flex flex-col items-center gap-5 py-4">
            <div data-testid="rps-match-round-label" class="font-bebas text-[.7rem] tracking-[.22em] text-navy">
                {props.roundLabel}
            </div>

            <div class="flex items-center gap-4">
                <span class="font-karla text-[1rem] text-ink">YOU</span>
                <div class="flex items-center gap-2">
                    <ScoreDisplay
                        wins={myWins()}
                        needed={needed()}
                        color="#0f766e"
                    />
                    <span class="font-bebas text-[.9rem] text-muted">
                        vs
                    </span>
                    <ScoreDisplay
                        wins={oppWins()}
                        needed={needed()}
                        color="#c0261a"
                    />
                </div>
                <span class="font-karla text-[1rem] text-ink">
                    {opponent().name.toUpperCase()}
                </span>
            </div>

            <Show when={lastThrowResult()}>
                {(result) => (
                    <div
                        data-testid="rps-last-throw"
                        class="border-2 border-ink bg-cream px-6 py-3 text-center shadow-ink-sm"
                    >
                        <div class="flex items-center justify-center gap-4 mb-1">
                            <span class="font-bebas text-[1.2rem] tracking-[.08em] text-ink">
                                {CHOICE_LABEL[result().myChoice]}
                            </span>
                            <span class="font-bebas text-[.8rem] text-muted">
                                vs
                            </span>
                            <span class="font-bebas text-[1.2rem] tracking-[.08em] text-ink">
                                {CHOICE_LABEL[result().oppChoice]}
                            </span>
                        </div>
                        <span
                            class={`font-bebas text-[.75rem] tracking-[.2em] ${
                                result().draw
                                    ? "text-muted"
                                    : result().won
                                      ? "text-teal"
                                      : "text-tomato"
                            }`}
                        >
                            {result().draw
                                ? "DRAW — THROW AGAIN"
                                : result().won
                                  ? "YOU WIN THIS THROW"
                                  : "YOU LOSE THIS THROW"}
                        </span>
                    </div>
                )}
            </Show>

            <Show when={needsToThrow()}>
                <div class="flex flex-col items-center gap-3">
                    <span data-testid="rps-throw-prompt" class="font-bebas text-[.8rem] tracking-[.18em] text-muted">
                        MAKE YOUR THROW
                    </span>
                    <div class="flex gap-3">
                        <For each={["rock", "paper", "scissors"] as RpsChoice[]}>
                            {(choice) => (
                                <button
                                    data-testid={`rps-throw-${choice}`}
                                    disabled={props.disabled}
                                    class="font-bebas text-[1.1rem] tracking-[.1em] bg-sun text-ink border-2 border-ink px-5 py-3 shadow-[3px_3px_0_#1a1a1a] transition-all hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[5px_5px_0_#1a1a1a] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none disabled:opacity-40 disabled:cursor-not-allowed"
                                    onClick={() => props.onThrow(choice)}
                                >
                                    {CHOICE_LABEL[choice]}
                                </button>
                            )}
                        </For>
                    </div>
                </div>
            </Show>

            <Show when={myChoice()}>
                <div data-testid="rps-my-choice" class="flex flex-col items-center gap-2 py-3">
                    <div class="flex items-center gap-2">
                        <span class="font-bebas text-[1rem] tracking-[.1em] text-navy">
                            {CHOICE_LABEL[myChoice()!]}
                        </span>
                    </div>
                    <Show
                        when={props.match.opponentHasThrown}
                        fallback={
                            <span data-testid="rps-waiting-opponent" class="font-bebas text-[.75rem] tracking-[.15em] text-muted animate-pulse">
                                WAITING FOR OPPONENT...
                            </span>
                        }
                    >
                        <span data-testid="rps-resolving" class="font-bebas text-[.75rem] tracking-[.15em] text-muted">
                            RESOLVING...
                        </span>
                    </Show>
                </div>
            </Show>
        </div>
    );
}

function ScoreDisplay(props: { wins: number; needed: number; color: string }) {
    return (
        <div class="flex gap-1">
            <For each={Array.from({ length: props.needed })}>
                {(_, i) => (
                    <div
                        class="w-3 h-3 rounded-full border-2 border-ink"
                        style={{
                            "background-color":
                                i() < props.wins ? props.color : "transparent",
                            "border-color": props.color,
                            opacity: i() < props.wins ? 1 : 0.3,
                        }}
                    />
                )}
            </For>
        </div>
    );
}

function MatchCompleteWaiting(props: {
    match: RpsMatchView;
    playerId: string;
}) {
    const won = () => props.match.winnerId === props.playerId;
    const isP1 = () => props.match.player1.id === props.playerId;
    const opponent = () =>
        isP1() ? props.match.player2 : props.match.player1;

    return (
        <div data-testid="rps-match-complete" class="flex flex-col items-center gap-4 py-8">
            <span
                data-testid="rps-match-result"
                class={`font-bebas text-[1.5rem] tracking-[.1em] ${
                    won() ? "text-teal" : "text-tomato"
                }`}
            >
                {won() ? "YOU WIN!" : "YOU LOSE"}
            </span>
            <span class="font-karla text-[.9rem] text-muted">
                vs {opponent().name}
            </span>
            <span class="font-bebas text-[.7rem] tracking-[.15em] text-muted animate-pulse">
                WAITING FOR OTHER MATCHES...
            </span>
        </div>
    );
}

function ByeScreen() {
    return (
        <div data-testid="rps-bye" class="flex flex-col items-center gap-3 py-8">
            <span data-testid="rps-bye-title" class="font-bebas text-[1.2rem] tracking-[.12em] text-navy">
                BYE
            </span>
            <span class="font-karla text-[.9rem] text-muted">
                You advance automatically this round
            </span>
            <span class="font-bebas text-[.7rem] tracking-[.15em] text-muted animate-pulse">
                WAITING FOR OTHER MATCHES...
            </span>
        </div>
    );
}

function EliminatedScreen() {
    return (
        <div data-testid="rps-eliminated" class="flex flex-col items-center gap-3 py-8">
            <span data-testid="rps-eliminated-title" class="font-bebas text-[1.2rem] tracking-[.12em] text-tomato">
                ELIMINATED
            </span>
            <span class="font-karla text-[.9rem] text-muted">
                Watch the remaining matches below
            </span>
        </div>
    );
}

function RoundResultsScreen(props: {
    round: RpsRoundView;
    playerName: (id: string) => string;
    isHost: boolean;
    disabled?: boolean;
    onNextRound: () => void;
}) {
    return (
        <div data-testid="rps-round-results" class="flex flex-col items-center gap-4 py-4">
            <span data-testid="rps-results-title" class="font-bebas text-[1.2rem] tracking-[.15em] text-ink">
                {props.round.label} RESULTS
            </span>
            <div class="w-full max-w-md space-y-2">
                <For each={props.round.matches}>
                    {(match) => <MatchResultCard match={match} />}
                </For>
                <Show when={props.round.byePlayer}>
                    <div class="flex items-center justify-center px-4 py-2 bg-cream border-2 border-ink shadow-ink-sm">
                        <span class="font-karla text-[.85rem] text-muted">
                            {props.round.byePlayer!.name} — BYE
                        </span>
                    </div>
                </Show>
            </div>
            <Show
                when={props.isHost}
                fallback={
                    <span class="font-bebas text-[.7rem] tracking-[.15em] text-muted animate-pulse">
                        WAITING FOR HOST...
                    </span>
                }
            >
                <button
                    data-testid="rps-next-round-button"
                    disabled={props.disabled}
                    class="font-bebas text-[1rem] tracking-[.14em] bg-sun text-ink border-2 border-ink px-8 py-3 shadow-[3px_3px_0_#1a1a1a] transition-all hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[5px_5px_0_#1a1a1a] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none mt-2 disabled:opacity-40 disabled:cursor-not-allowed"
                    onClick={props.onNextRound}
                >
                    NEXT ROUND
                </button>
            </Show>
        </div>
    );
}

function MatchResultCard(props: { match: RpsMatchView }) {
    return (
        <div class="flex items-center justify-between px-4 py-3 bg-cream border-2 border-ink shadow-ink-sm">
            <span
                class={`font-karla text-[.9rem] flex-1 ${
                    props.match.winnerId === props.match.player1.id
                        ? "text-ink font-bold"
                        : "text-muted"
                }`}
            >
                {props.match.player1.name}
            </span>
            <span class="font-bebas text-[.9rem] tracking-[.1em] text-muted px-3">
                {props.match.player1Wins} — {props.match.player2Wins}
            </span>
            <span
                class={`font-karla text-[.9rem] flex-1 text-right ${
                    props.match.winnerId === props.match.player2.id
                        ? "text-ink font-bold"
                        : "text-muted"
                }`}
            >
                {props.match.player2.name}
            </span>
        </div>
    );
}

function TournamentOverScreen(props: {
    view: RpsPlayerView;
    playerName: (id: string) => string;
    onReturnToLobby: () => void;
    isHost: boolean;
}) {
    const winnerName = () =>
        props.view.winnerId
            ? props.playerName(props.view.winnerId)
            : "NOBODY";

    return (
        <div data-testid="rps-tournament-over" class="flex flex-col items-center gap-4 py-8">
            <span data-testid="rps-champion-label" class="font-bebas text-[.8rem] tracking-[.25em] text-muted">
                TOURNAMENT CHAMPION
            </span>
            <span data-testid="rps-champion-name" class="font-bebas text-[2.2rem] tracking-[.1em] text-navy border-2 border-ink bg-cream px-4 py-1 shadow-ink">
                {winnerName()}
            </span>
            <Show when={props.isHost}>
                <button
                    data-testid="rps-return-button"
                    class="font-bebas text-[.9rem] tracking-[.12em] bg-cream text-ink border-2 border-ink px-5 py-2 shadow-[3px_3px_0_#1a1a1a] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[5px_5px_0_#1a1a1a] transition-all duration-[120ms] mt-4"
                    onClick={props.onReturnToLobby}
                >
                    RETURN TO LOBBY
                </button>
            </Show>
        </div>
    );
}

function BracketDisplay(props: {
    rounds: RpsRoundView[];
    totalRounds: number;
    currentRound: number;
    playerId: string;
}) {
    return (
        <div data-testid="rps-bracket" class="mt-4 border-t-2 border-ink/20 pt-4">
            <div data-testid="rps-bracket-title" class="font-bebas text-[.7rem] tracking-[.2em] text-muted mb-3">
                BRACKET
            </div>
            <div class="space-y-3">
                <For each={props.rounds}>
                    {(round) => (
                        <div>
                            <div
                                class={`font-bebas text-[.65rem] tracking-[.18em] mb-1.5 ${
                                    round.roundNumber === props.currentRound
                                        ? "text-navy"
                                        : "text-muted"
                                }`}
                            >
                                {round.label}
                            </div>
                            <div class="space-y-1">
                                <For each={round.matches}>
                                    {(match) => {
                                        const isMyMatch = () =>
                                            match.player1.id ===
                                                props.playerId ||
                                            match.player2.id ===
                                                props.playerId;
                                        return (
                                            <div
                                                class={`flex items-center gap-2 px-3 py-1.5 border-2 text-[.8rem] ${
                                                    isMyMatch()
                                                        ? "bg-sun/40 border-ink"
                                                        : "bg-cream border-ink/20"
                                                }`}
                                            >
                                                <span
                                                    class={`font-karla flex-1 ${
                                                        match.winnerId ===
                                                        match.player1.id
                                                            ? "text-ink font-bold"
                                                            : match.winnerId &&
                                                                match.winnerId !==
                                                                    match
                                                                        .player1
                                                                        .id
                                                              ? "text-muted line-through"
                                                              : "text-ink/80"
                                                    }`}
                                                >
                                                    {match.player1.name}
                                                </span>
                                                <span class="font-bebas text-[.7rem] text-muted">
                                                    {match.player1Wins}—
                                                    {match.player2Wins}
                                                </span>
                                                <span
                                                    class={`font-karla flex-1 text-right ${
                                                        match.winnerId ===
                                                        match.player2.id
                                                            ? "text-ink font-bold"
                                                            : match.winnerId &&
                                                                match.winnerId !==
                                                                    match
                                                                        .player2
                                                                        .id
                                                              ? "text-muted line-through"
                                                              : "text-ink/80"
                                                    }`}
                                                >
                                                    {match.player2.name}
                                                </span>
                                                <Show
                                                    when={
                                                        match.status ===
                                                        "active"
                                                    }
                                                >
                                                    <span class="font-bebas text-[.55rem] tracking-[.1em] text-tomato ml-1">
                                                        LIVE
                                                    </span>
                                                </Show>
                                            </div>
                                        );
                                    }}
                                </For>
                                <Show when={round.byePlayer}>
                                    <div class="flex items-center gap-2 px-3 py-1 text-[.75rem]">
                                        <span class="font-karla text-muted">
                                            {round.byePlayer!.name}
                                        </span>
                                        <span class="font-bebas text-[.6rem] tracking-[.1em] text-muted">
                                            BYE
                                        </span>
                                    </div>
                                </Show>
                            </div>
                        </div>
                    )}
                </For>
            </div>
        </div>
    );
}
