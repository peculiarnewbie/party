import type { RpsClientMessage, RpsServerMessage } from "./messages";
import { encodeRpsServerMessage } from "./schemas";
import type { RpsState } from "./types";
import {
    checkRoundComplete,
    collectRoundWinners,
    createRound,
    getCurrentRound,
    initGame as initRpsGame,
    resolveThrow,
    shuffle,
    validateNextRound,
    validateThrow,
    winsNeeded,
} from "./mechanics";
import { getPlayerView } from "./views";

function sendServerMessage(
    send: (message: string) => void,
    message: RpsServerMessage,
) {
    send(encodeRpsServerMessage(message));
}

function sendStateToAll(
    state: RpsState,
    sendTo: (playerId: string, msg: string) => void,
) {
    for (const player of state.players) {
        sendServerMessage((msg) => sendTo(player.id, msg), {
            type: "rps:state",
            data: getPlayerView(state, player.id),
        });
    }
}

export const rpsServer = (
    stateRef: { current: RpsState | null },
    getHostId?: () => string | null,
) => {
    let fallbackHostId: string | null = null;
    const resolveHostId = () => getHostId?.() ?? fallbackHostId;

    return {
        setHost(playerId: string) {
            fallbackHostId = playerId;
        },

        sendStateToPlayer(
            playerId: string,
            sendTo: (playerId: string, msg: string) => void,
        ) {
            const state = stateRef.current;
            if (!state) return;

            sendServerMessage((msg) => sendTo(playerId, msg), {
                type: "rps:state",
                data: getPlayerView(state, playerId),
            });
        },

        initGame(
            players: { id: string; name: string }[],
            hostId: string | null,
            broadcast: (msg: string) => void,
            sendTo: (playerId: string, msg: string) => void,
        ) {
            fallbackHostId = hostId;
            const state = initRpsGame(players);
            stateRef.current = state;
            sendStateToAll(state, sendTo);

            if (state.phase === "tournament_over") {
                sendServerMessage(broadcast, {
                    type: "rps:game_over",
                    data: { winnerId: state.winnerId },
                });
            }
        },

        processMessage(
            message: RpsClientMessage,
            broadcast: (msg: string) => void,
            sendTo: (playerId: string, msg: string) => void,
        ) {
            const state = stateRef.current;
            if (!state) return;

            if (message.type === "rps:throw") {
                const validation = validateThrow(state, message.playerId);
                if (!validation.ok) {
                    sendServerMessage((msg) => sendTo(message.playerId, msg), {
                        type: "rps:error",
                        data: { message: validation.error.type },
                    });
                    return;
                }

                const { match, position } = validation;
                if (position === "p1") {
                    match.player1Choice = message.data.choice;
                    match.player1HasThrown = true;
                } else {
                    match.player2Choice = message.data.choice;
                    match.player2HasThrown = true;
                }

                let tournamentEnded = false;
                if (
                    match.player1Choice !== null &&
                    match.player2Choice !== null
                ) {
                    const p1Choice = match.player1Choice;
                    const p2Choice = match.player2Choice;
                    const result = resolveThrow(p1Choice, p2Choice);
                    const winnerId =
                        result === "p1"
                            ? match.player1Id
                            : result === "p2"
                              ? match.player2Id
                              : null;

                    match.throws.push({
                        player1Choice: p1Choice,
                        player2Choice: p2Choice,
                        winnerId,
                    });
                    if (result === "p1") match.player1Wins++;
                    if (result === "p2") match.player2Wins++;

                    match.player1Choice = null;
                    match.player2Choice = null;
                    match.player1HasThrown = false;
                    match.player2HasThrown = false;

                    const needed = winsNeeded(state.bestOf);
                    if (
                        match.player1Wins >= needed ||
                        match.player2Wins >= needed
                    ) {
                        match.winnerId =
                            match.player1Wins >= needed
                                ? match.player1Id
                                : match.player2Id;
                        match.status = "complete";

                        const round = getCurrentRound(state);
                        if (round && checkRoundComplete(state)) {
                            const winnerIds = collectRoundWinners(round);
                            if (winnerIds.length <= 1) {
                                state.phase = "tournament_over";
                                state.winnerId = winnerIds[0] ?? null;
                                tournamentEnded = true;
                            } else {
                                state.phase = "round_results";
                            }
                        }
                    }
                }

                sendStateToAll(state, sendTo);

                if (tournamentEnded) {
                    sendServerMessage(broadcast, {
                        type: "rps:game_over",
                        data: { winnerId: state.winnerId },
                    });
                }
                return;
            }

            if (message.type === "rps:next_round") {
                const hostId = resolveHostId();
                if (hostId && message.playerId !== hostId) {
                    sendServerMessage((msg) => sendTo(message.playerId, msg), {
                        type: "rps:error",
                        data: { message: "host_only" },
                    });
                    return;
                }

                const validation = validateNextRound(state);
                if (!validation.ok) {
                    sendServerMessage((msg) => sendTo(message.playerId, msg), {
                        type: "rps:error",
                        data: { message: validation.error.type },
                    });
                    return;
                }

                const round = getCurrentRound(state);
                if (!round) {
                    sendServerMessage((msg) => sendTo(message.playerId, msg), {
                        type: "rps:error",
                        data: { message: "no_current_round" },
                    });
                    return;
                }

                const winnerIds = collectRoundWinners(round);
                if (winnerIds.length <= 1) {
                    state.phase = "tournament_over";
                    state.winnerId = winnerIds[0] ?? null;
                    sendStateToAll(state, sendTo);
                    sendServerMessage(broadcast, {
                        type: "rps:game_over",
                        data: { winnerId: state.winnerId },
                    });
                    return;
                }

                for (const player of state.players) {
                    player.eliminated = !winnerIds.includes(player.id);
                }

                const nextRoundNumber = state.currentRound + 1;
                const shuffled = shuffle(winnerIds);
                state.rounds.push(createRound(shuffled, nextRoundNumber));
                state.currentRound = nextRoundNumber;
                state.phase = "throwing";

                sendServerMessage(broadcast, {
                    type: "rps:action",
                    data: {
                        type: "round_advanced",
                        roundNumber: nextRoundNumber,
                    },
                });
                sendStateToAll(state, sendTo);
                return;
            }

            if (message.type === "rps:set_best_of") {
                const hostId = resolveHostId();
                if (hostId && message.playerId !== hostId) {
                    sendServerMessage((msg) => sendTo(message.playerId, msg), {
                        type: "rps:error",
                        data: { message: "host_only" },
                    });
                    return;
                }

                state.bestOf = message.data.bestOf;
                sendServerMessage(broadcast, {
                    type: "rps:action",
                    data: {
                        type: "best_of_changed",
                        bestOf: message.data.bestOf,
                    },
                });
                sendStateToAll(state, sendTo);
            }
        },

        removePlayer(
            playerId: string,
            broadcast: (msg: string) => void,
            sendTo: (playerId: string, msg: string) => void,
        ) {
            const state = stateRef.current;
            if (!state) return;

            const player = state.players.find((p) => p.id === playerId);
            if (!player || player.eliminated) return;

            player.eliminated = true;

            const round = getCurrentRound(state);
            if (round) {
                for (const match of round.matches) {
                    if (match.status !== "active") continue;
                    if (
                        match.player1Id === playerId ||
                        match.player2Id === playerId
                    ) {
                        match.winnerId =
                            match.player1Id === playerId
                                ? match.player2Id
                                : match.player1Id;
                        match.status = "complete";
                        match.player1Choice = null;
                        match.player2Choice = null;
                        match.player1HasThrown = false;
                        match.player2HasThrown = false;
                        break;
                    }
                }
                if (
                    state.phase === "throwing" &&
                    checkRoundComplete(state)
                ) {
                    state.phase = "round_results";
                }
            }

            let tournamentEnded = false;
            const active = state.players.filter((p) => !p.eliminated);
            if (active.length <= 1 && state.phase !== "tournament_over") {
                state.phase = "tournament_over";
                state.winnerId = active[0]?.id ?? null;
                tournamentEnded = true;
            }

            sendStateToAll(state, sendTo);

            if (tournamentEnded) {
                sendServerMessage(broadcast, {
                    type: "rps:game_over",
                    data: { winnerId: state.winnerId },
                });
            }
        },

        endGame(
            broadcast: (msg: string) => void,
            sendTo: (playerId: string, msg: string) => void,
        ) {
            const state = stateRef.current;
            if (!state) return;

            state.phase = "tournament_over";
            sendStateToAll(state, sendTo);
            sendServerMessage(broadcast, {
                type: "rps:game_over",
                data: { winnerId: state.winnerId },
            });
        },
    };
};
