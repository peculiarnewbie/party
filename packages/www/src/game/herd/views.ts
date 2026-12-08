import type { HerdState, AnswerGroup } from "./types";
import { buildAnswerGroups, calculateScoring } from "./engine";
import type {
    AnswerGroupView,
    HerdPlayerInfo,
    HerdPlayerView,
} from "./schemas";
import type { HerdTableView } from "./table-view";

export type { HerdPlayerInfo, AnswerGroupView, HerdPlayerView };

function toPlayerInfo(state: HerdState, playerId: string): HerdPlayerInfo {
    const p = state.players.find((player) => player.id === playerId);
    return p
        ? { id: p.id, name: p.name, score: p.score, hasPinkCow: p.hasPinkCow }
        : { id: playerId, name: "Unknown", score: 0, hasPinkCow: false };
}

function toGroupView(group: AnswerGroup, state: HerdState): AnswerGroupView {
    return {
        id: group.id,
        canonicalAnswer: group.canonicalAnswer,
        count: group.playerIds.length,
        playerNames: group.playerIds.map((id) => {
            const p = state.players.find((player) => player.id === id);
            return p?.name ?? "Unknown";
        }),
        playerIds: [...group.playerIds],
        answers: buildAnswerGroups(group.originalAnswers, 0).groups.map(
            (answer) => ({
                answer: answer.canonicalAnswer,
                count: answer.playerIds.length,
            }),
        ),
    };
}

export function getPlayerViewFromTable(
    state: HerdState,
    playerId: string,
    table: HerdTableView,
): HerdPlayerView {
    const isHost = playerId === state.hostId;
    const answeredCount = Object.keys(state.answers).length;

    let myAnswer: string | null = null;
    let hasAnswered = false;
    if (!isHost && state.answers[playerId] !== undefined) {
        myAnswer = state.answers[playerId];
        hasAnswered = true;
    }

    const answerGroups: AnswerGroupView[] =
        state.phase === "reveal" ||
        state.phase === "scored" ||
        state.phase === "game_over"
            ? table.answerGroups.map((group) => ({
                  ...group,
                  playerNames: [...group.playerNames],
                  playerIds: [...group.playerIds],
                  answers: group.answers.map((entry) => ({ ...entry })),
              }))
            : [];

    return {
        myId: playerId,
        isHost,
        phase: table.phase,
        roundNumber: table.roundNumber,
        currentQuestion: state.currentQuestion,
        players: table.players.map((p) => ({
            id: p.id,
            name: p.name,
            score: p.score,
            hasPinkCow: p.hasPinkCow,
        })),
        pinkCowEnabled: table.pinkCowEnabled,
        pinkCowHolderId: table.pinkCowHolderId,
        winnerId: table.winnerId,
        winScore: table.winScore,
        myAnswer,
        hasAnswered,
        answeredCount,
        totalPlayers: state.players.length,
        answerGroups,
        lastRoundResult: state.lastRoundResult,
        previewRoundResult:
            state.phase === "reveal" ? calculateScoring(state) : null,
        leaderboard: table.leaderboard.map((p) => ({ ...p })),
    };
}

export function getPlayerView(
    state: HerdState,
    playerId: string,
): HerdPlayerView {
    const isHost = playerId === state.hostId;
    const answeredCount = Object.keys(state.answers).length;

    let myAnswer: string | null = null;
    let hasAnswered = false;
    if (!isHost && state.answers[playerId] !== undefined) {
        myAnswer = state.answers[playerId];
        hasAnswered = true;
    }

    let answerGroups: AnswerGroupView[] = [];
    if (
        state.phase === "reveal" ||
        state.phase === "scored" ||
        state.phase === "game_over"
    ) {
        answerGroups = state.answerGroups.map((g) => toGroupView(g, state));
    }

    const leaderboard = state.players
        .map((p) => ({
            id: p.id,
            name: p.name,
            score: p.score,
            hasPinkCow: p.hasPinkCow,
        }))
        .sort((a, b) => b.score - a.score);

    return {
        myId: playerId,
        isHost,
        phase: state.phase,
        roundNumber: state.roundNumber,
        currentQuestion: state.currentQuestion,
        players: state.players.map((p) => ({
            id: p.id,
            name: p.name,
            score: p.score,
            hasPinkCow: p.hasPinkCow,
        })),
        pinkCowEnabled: state.pinkCowEnabled,
        pinkCowHolderId: state.pinkCowHolder,
        winnerId: state.winnerId,
        winScore: state.winScore,
        myAnswer,
        hasAnswered,
        answeredCount,
        totalPlayers: state.players.length,
        answerGroups,
        lastRoundResult: state.lastRoundResult,
        previewRoundResult:
            state.phase === "reveal" ? calculateScoring(state) : null,
        leaderboard,
    };
}
