import type { GoFishState } from "./types";
import type { GoFishPlayerView } from "./schemas";
import { getGoFishTableView, type GoFishTableView } from "./table-view";

export type { GoFishPlayerView };

export function getPlayerView(
    state: GoFishState,
    playerId: string,
    tableView?: GoFishTableView,
): GoFishPlayerView {
    const me = state.players.find((p) => p.id === playerId);
    const pub = tableView ?? getGoFishTableView(state);

    return {
        myHand: me ? [...me.hand] : [],
        drawPileCount: pub.drawPileCount,
        currentPlayerId: pub.currentPlayerId,
        turnPhase: pub.turnPhase,
        players: pub.players,
        lastAction: pub.lastAction,
        lastResult: pub.lastResult,
        gameOver: pub.gameOver,
        winner: pub.winner,
    };
}
