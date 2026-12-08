import type { PerudoState, FaceValue } from "./types";
import type { PerudoPlayerInfo, PerudoPlayerView } from "./schemas";
import type { PerudoTableView } from "./table-view";

export type { PerudoPlayerInfo, PerudoPlayerView };

function computeNextHigherBid(
    phase: PerudoState["phase"],
    currentBid: PerudoState["currentBid"],
    totalDiceInPlay: number,
): { quantity: number; faceValue: FaceValue } | null {
    if (phase === "bidding" && currentBid) {
        if (currentBid.quantity < totalDiceInPlay) {
            return {
                quantity: currentBid.quantity + 1,
                faceValue: currentBid.faceValue,
            };
        }
        if (currentBid.faceValue < 6) {
            return {
                quantity: currentBid.quantity,
                faceValue: (currentBid.faceValue + 1) as FaceValue,
            };
        }
        return null;
    }
    if (phase === "round_start" || phase === "bidding") {
        return { quantity: 1, faceValue: 1 as FaceValue };
    }
    return null;
}

export function getPlayerView(
    state: PerudoState,
    playerId: string | null,
    publicView?: PerudoTableView,
): PerudoPlayerView {
    if (publicView) {
        const isMyTurn =
            playerId !== null && publicView.currentPlayerId === playerId;
        const players: PerudoPlayerInfo[] =
            publicView.phase === "revealing" ||
            (publicView.phase === "game_over" &&
                publicView.lastChallengeResult !== null) ||
            playerId === null
                ? publicView.players
                : publicView.players.map((p) => {
                      if (p.id !== playerId || p.eliminated) {
                          return p;
                      }
                      const rawPlayer = state.players.find(
                          (candidate) => candidate.id === playerId,
                      );
                      return {
                          ...p,
                          dice: rawPlayer ? [...rawPlayer.dice] : null,
                      };
                  });

        const canChallenge =
            isMyTurn &&
            publicView.phase === "bidding" &&
            publicView.currentBid !== null;
        const mustBet = isMyTurn && publicView.phase === "round_start";
        const canBid =
            isMyTurn &&
            (publicView.phase === "bidding" ||
                publicView.phase === "round_start");

        return {
            myId: playerId ?? "",
            phase: publicView.phase,
            roundNumber: publicView.roundNumber,
            currentBid: publicView.currentBid,
            bidHistory: publicView.bidHistory,
            palificoRound: publicView.palificoRound,
            lastChallengeResult: publicView.lastChallengeResult,
            winners: publicView.winners,
            totalDiceInPlay: publicView.totalDiceInPlay,
            revealTimerActive: publicView.revealTimerActive,
            isMyTurn,
            currentPlayerId: publicView.currentPlayerId,
            players,
            canBid,
            canChallenge,
            mustBet,
            nextHigherBid: computeNextHigherBid(
                publicView.phase,
                publicView.currentBid,
                publicView.totalDiceInPlay,
            ),
        };
    }

    const activePlayers = state.players.filter((p) => !p.eliminated);
    const currentPlayer =
        activePlayers[
            state.currentPlayerIndex % Math.max(1, activePlayers.length)
        ];
    const startingPlayer =
        activePlayers[
            state.startingPlayerIndex % Math.max(1, activePlayers.length)
        ];
    const isMyTurn = currentPlayer?.id === playerId;

    const revealedPhase =
        state.phase === "revealing" || state.phase === "game_over";
    const revealedDiceByPlayer = revealedPhase
        ? state.lastChallengeResult?.revealedDiceByPlayer
        : undefined;

    const players: PerudoPlayerInfo[] = state.players.map((p) => {
        const isCurrent = currentPlayer?.id === p.id;
        const isStarting = startingPlayer?.id === p.id;
        const snapshotDice = revealedDiceByPlayer?.[p.id];
        return {
            id: p.id,
            name: p.name,
            diceCount: p.dice.length,
            eliminated: p.eliminated,
            isCurrentPlayer: isCurrent,
            isStartingPlayer: isStarting,
            dice:
                snapshotDice !== undefined
                    ? [...snapshotDice]
                    : revealedPhase && state.lastChallengeResult !== null
                      ? [...p.dice]
                      : p.id === playerId && !p.eliminated
                        ? [...p.dice]
                        : null,
        };
    });

    const canChallenge =
        isMyTurn && state.phase === "bidding" && state.currentBid !== null;

    let mustBet = false;
    if (
        isMyTurn &&
        state.phase === "round_start" &&
        currentPlayer?.id === playerId
    ) {
        mustBet = true;
    }

    let nextHigherBid: { quantity: number; faceValue: FaceValue } | null = null;
    if (state.phase === "bidding" && state.currentBid) {
        const cb = state.currentBid;
        if (cb.quantity < state.totalDiceInPlay) {
            nextHigherBid = {
                quantity: cb.quantity + 1,
                faceValue: cb.faceValue,
            };
        } else if (cb.faceValue < 6) {
            nextHigherBid = {
                quantity: cb.quantity,
                faceValue: (cb.faceValue + 1) as FaceValue,
            };
        }
    } else if (state.phase === "round_start" || state.phase === "bidding") {
        nextHigherBid = { quantity: 1, faceValue: 1 as FaceValue };
    }

    const canBid =
        isMyTurn &&
        (state.phase === "bidding" || state.phase === "round_start");

    return {
        myId: playerId ?? "",
        phase: state.phase,
        roundNumber: state.roundNumber,
        currentBid: state.currentBid,
        bidHistory: [...state.bidHistory],
        palificoRound: state.palificoRound,
        lastChallengeResult: state.lastChallengeResult,
        winners: state.winners,
        totalDiceInPlay: state.totalDiceInPlay,
        revealTimerActive: state.revealTimerActive,
        isMyTurn,
        currentPlayerId: currentPlayer?.id ?? "",
        players,
        canBid,
        canChallenge,
        mustBet,
        nextHigherBid,
    };
}
