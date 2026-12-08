import type { SkullResult, SkullState } from "./types";
import type {
    SkullAttemptView,
    SkullPlayerInfo,
    SkullPlayerView,
} from "./schemas";
import { getSkullTableView, type SkullTableView } from "./table-view";

export type { SkullAttemptView, SkullPlayerInfo, SkullPlayerView };

export function getPlayerViewFromTable(
    state: SkullState,
    playerId: string,
    tableView: SkullTableView,
): SkullPlayerView {
    const me = state.players.find((player) => player.id === playerId);
    const myHand = me ? [...me.hand] : [];
    const myMat = me ? [...me.mat] : [];
    const maxBid = tableView.players.reduce(
        (total, player) => total + player.matCount,
        0,
    );
    const minBid = (tableView.highestBid ?? 0) + 1;
    const selectableFlipOwnerIds =
        tableView.phase === "attempt" &&
        tableView.attempt &&
        tableView.attempt.challengerId === playerId &&
        tableView.attempt.autoRevealDone
            ? tableView.players
                  .filter(
                      (player) =>
                          player.id !== playerId &&
                          !player.eliminated &&
                          player.faceDownCount > 0,
                  )
                  .map((player) => player.id)
            : [];

    const penaltyTarget = tableView.penaltyPlayerId
        ? tableView.players.find(
              (player) => player.id === tableView.penaltyPlayerId,
          )
        : null;
    const penaltyTargetHandCount = penaltyTarget?.handCount ?? 0;

    return {
        ...tableView,
        myId: playerId,
        penaltyTargetHandCount,
        myHand,
        myMat,
        isMyTurn: tableView.currentPlayerId === playerId,
        canPlayDisc:
            (tableView.phase === "turn_prep" ||
                tableView.phase === "building") &&
            tableView.currentPlayerId === playerId &&
            myHand.length > 0,
        canStartChallenge:
            tableView.phase === "building" &&
            tableView.currentPlayerId === playerId &&
            maxBid > 0,
        canRaiseBid:
            tableView.phase === "auction" &&
            tableView.currentPlayerId === playerId &&
            tableView.highestBid !== null &&
            minBid <= maxBid &&
            tableView.highestBidderId !== playerId,
        canPassBid:
            tableView.phase === "auction" &&
            tableView.currentPlayerId === playerId &&
            tableView.highestBidderId !== playerId,
        minBid,
        maxBid,
        selectableFlipOwnerIds,
        needsDiscardChoice:
            tableView.phase === "penalty" &&
            tableView.penaltyChooserId === playerId,
        discardableDiscIndices:
            tableView.phase === "penalty" &&
            tableView.penaltyChooserId === playerId
                ? Array.from(
                      { length: penaltyTargetHandCount },
                      (_, index) => index,
                  )
                : [],
        canChooseNextStarter:
            tableView.phase === "next_starter" &&
            tableView.pendingNextStarterChooserId === playerId,
        nextStarterOptions:
            tableView.phase === "next_starter" &&
            tableView.pendingNextStarterChooserId === playerId
                ? tableView.players
                      .filter((player) => !player.eliminated)
                      .map((player) => player.id)
                : [],
    };
}

export function getPlayerView(
    state: SkullState,
    playerId: string,
    lastPublicResult: SkullResult | null = state.lastPublicResult ?? null,
): SkullPlayerView {
    return getPlayerViewFromTable(
        state,
        playerId,
        getSkullTableView(state, lastPublicResult),
    );
}
