import type { SpicyResult, SpicyState } from "./types";
import type {
    SpicyPlayerInfo,
    SpicyPlayerView,
    SpicyStackTopView,
} from "./schemas";
import { getAllowedDeclarations } from "./engine";
import { getSpicyTableView, type SpicyTableView } from "./table-view";

export type { SpicyPlayerInfo, SpicyPlayerView, SpicyStackTopView };

export function getPlayerViewFromTable(
    state: SpicyState,
    playerId: string,
    tableView: SpicyTableView,
): SpicyPlayerView {
    const me = state.players.find((player) => player.id === playerId);
    const allowed = getAllowedDeclarations(state);
    const isPendingLastCard =
        tableView.pendingLastCardPlayerId !== null &&
        tableView.pendingLastCardPlayerId !== playerId;

    return {
        ...tableView,
        myId: playerId,
        myHand: me ? [...me.hand] : [],
        isMyTurn:
            tableView.currentPlayerId === playerId &&
            tableView.phase === "playing",
        canPlayCard:
            tableView.phase === "playing" &&
            tableView.currentPlayerId === playerId,
        canPass:
            tableView.phase === "playing" &&
            tableView.currentPlayerId === playerId,
        canChallenge:
            tableView.phase !== "game_over" &&
            tableView.stackTop !== null &&
            tableView.stackTop.ownerId !== playerId &&
            (!tableView.pendingLastCardPlayerId || isPendingLastCard),
        canConfirmLastCard:
            tableView.phase === "last_card_window" &&
            tableView.pendingLastCardPlayerId !== null &&
            tableView.pendingLastCardPlayerId !== playerId &&
            !tableView.safePassPlayerIds.includes(playerId),
        allowedDeclarationNumbers: allowed.numbers,
        allowedDeclarationSpices: allowed.spices,
    };
}

export function getPlayerView(
    state: SpicyState,
    playerId: string,
    lastPublicResult: SpicyResult | null = state.lastPublicResult ?? null,
): SpicyPlayerView {
    return getPlayerViewFromTable(
        state,
        playerId,
        getSpicyTableView(state, lastPublicResult),
    );
}
