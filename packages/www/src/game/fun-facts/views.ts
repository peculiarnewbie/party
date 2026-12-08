import type { FunFactsState } from "./types";
import type {
    FunFactsPlayerInfo,
    FunFactsPlayerView,
    PlacedArrowView,
} from "./schemas";
import type { FunFactsTableView } from "./table-view";

export type { FunFactsPlayerInfo, PlacedArrowView, FunFactsPlayerView };

function getPlayerName(state: FunFactsState, playerId: string): string {
    return (
        state.players.find((p) => p.id === playerId)?.name ?? "Unknown"
    );
}

export function getPlayerViewFromTable(
    state: FunFactsState,
    playerId: string,
    table: FunFactsTableView,
): FunFactsPlayerView {
    const isHost = playerId === state.hostId;
    const answeredCount = Object.keys(state.answers).length;
    const myAnswer =
        state.answers[playerId] !== undefined
            ? state.answers[playerId]
            : null;
    const hasAnswered = state.answers[playerId] !== undefined;
    const isMyTurn = table.currentPlacerId === playerId;

    const useTableBoard =
        state.phase === "placing" ||
        ((state.phase === "reveal" || state.phase === "game_over") &&
            state.lastRoundResult !== null);

    const placedArrows: PlacedArrowView[] = useTableBoard
        ? table.placedArrows.map((arrow) => ({ ...arrow }))
        : state.placedArrows.map((id) => ({
              playerId: id,
              playerName: getPlayerName(state, id),
              answer:
                  state.phase === "reveal" ||
                  (state.phase === "game_over" &&
                      state.lastRoundResult !== null)
                      ? (state.answers[id] ?? null)
                      : null,
          }));

    const placingOrder: FunFactsPlayerInfo[] = useTableBoard
        ? table.placingOrder.map((player) => ({ ...player }))
        : state.placingOrder.map((id) => ({
              id,
              name: getPlayerName(state, id),
          }));

    return {
        myId: playerId,
        isHost,
        phase: table.phase,
        roundNumber: table.roundNumber,
        totalRounds: table.totalRounds,
        currentQuestion: state.currentQuestion,
        players: table.players.map((p) => ({ id: p.id, name: p.name })),
        myAnswer,
        hasAnswered,
        answeredCount,
        totalPlayers: state.players.length,
        placingOrder,
        currentPlacerId: table.currentPlacerId,
        isMyTurn,
        placedArrows,
        teamScore: table.teamScore,
        roundScores: [...table.roundScores],
        lastRoundResult: state.lastRoundResult,
        maxScore: table.maxScore,
    };
}

export function getPlayerView(
    state: FunFactsState,
    playerId: string,
): FunFactsPlayerView {
    const isHost = playerId === state.hostId;
    const answeredCount = Object.keys(state.answers).length;

    const myAnswer =
        state.answers[playerId] !== undefined
            ? state.answers[playerId]
            : null;
    const hasAnswered = state.answers[playerId] !== undefined;

    const currentPlacerId =
        state.phase === "placing" &&
        state.currentPlacerIndex < state.placingOrder.length
            ? state.placingOrder[state.currentPlacerIndex]
            : null;

    const isMyTurn = currentPlacerId === playerId;

    const showAnswers =
        state.phase === "reveal" ||
        (state.phase === "game_over" && state.lastRoundResult !== null);

    const placedArrows: PlacedArrowView[] = state.placedArrows.map((id) => ({
        playerId: id,
        playerName: getPlayerName(state, id),
        answer: showAnswers ? (state.answers[id] ?? null) : null,
    }));

    const placingOrder: FunFactsPlayerInfo[] = state.placingOrder.map(
        (id) => ({
            id,
            name: getPlayerName(state, id),
        }),
    );

    return {
        myId: playerId,
        isHost,
        phase: state.phase,
        roundNumber: state.roundNumber,
        totalRounds: state.totalRounds,
        currentQuestion: state.currentQuestion,
        players: state.players.map((p) => ({ id: p.id, name: p.name })),
        myAnswer,
        hasAnswered,
        answeredCount,
        totalPlayers: state.players.length,
        placingOrder,
        currentPlacerId,
        isMyTurn,
        placedArrows,
        teamScore: state.teamScore,
        roundScores: state.roundScores,
        lastRoundResult: state.lastRoundResult,
        maxScore: state.totalRounds * state.players.length,
    };
}
