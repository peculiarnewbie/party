import { Schema } from "effect";
import { goFishPlayerViewSchema } from "./schemas";
import type { GoFishState } from "./types";

export const goFishTableViewSchema = Schema.Struct({
    drawPileCount: goFishPlayerViewSchema.fields.drawPileCount,
    currentPlayerId: goFishPlayerViewSchema.fields.currentPlayerId,
    turnPhase: goFishPlayerViewSchema.fields.turnPhase,
    players: goFishPlayerViewSchema.fields.players,
    lastAction: goFishPlayerViewSchema.fields.lastAction,
    lastResult: goFishPlayerViewSchema.fields.lastResult,
    gameOver: goFishPlayerViewSchema.fields.gameOver,
    winner: goFishPlayerViewSchema.fields.winner,
});

export type GoFishTableView = typeof goFishTableViewSchema.Type;

export function getGoFishTableView(state: GoFishState): GoFishTableView {
    return {
        drawPileCount: state.drawPile.length,
        currentPlayerId: state.players[state.currentPlayerIndex]?.id ?? "",
        turnPhase: state.turnPhase,
        players: state.players.map((p) => ({
            id: p.id,
            name: p.name,
            cardCount: p.hand.length,
            books: [...p.books],
        })),
        lastAction: state.lastAction,
        lastResult: state.lastResult,
        gameOver: state.gameOver,
        winner: state.winner,
    };
}
