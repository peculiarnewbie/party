import { Schema } from "effect";
import { spicyPlayerViewSchema } from "./schemas";
import type { SpicyPlayerView, SpicyResult, SpicyState } from "./schemas";

export const spicyTableViewSchema = Schema.Struct({
    phase: spicyPlayerViewSchema.fields.phase,
    currentPlayerId: spicyPlayerViewSchema.fields.currentPlayerId,
    pendingLastCardPlayerId:
        spicyPlayerViewSchema.fields.pendingLastCardPlayerId,
    safePassPlayerIds: spicyPlayerViewSchema.fields.safePassPlayerIds,
    trophiesRemaining: spicyPlayerViewSchema.fields.trophiesRemaining,
    players: spicyPlayerViewSchema.fields.players,
    stackTop: spicyPlayerViewSchema.fields.stackTop,
    winners: spicyPlayerViewSchema.fields.winners,
    endReason: spicyPlayerViewSchema.fields.endReason,
    finalScores: spicyPlayerViewSchema.fields.finalScores,
    lastPublicResult: spicyPlayerViewSchema.fields.lastPublicResult,
    log: spicyPlayerViewSchema.fields.log,
    drawPileCount: spicyPlayerViewSchema.fields.drawPileCount,
});

export type SpicyTableView = typeof spicyTableViewSchema.Type;

export function spicyTableViewFromPlayer(
    view: SpicyPlayerView,
): SpicyTableView {
    return {
        phase: view.phase,
        currentPlayerId: view.currentPlayerId,
        pendingLastCardPlayerId: view.pendingLastCardPlayerId,
        safePassPlayerIds: view.safePassPlayerIds,
        trophiesRemaining: view.trophiesRemaining,
        players: view.players,
        stackTop: view.stackTop,
        winners: view.winners,
        endReason: view.endReason,
        finalScores: view.finalScores,
        lastPublicResult: view.lastPublicResult,
        log: view.log,
        drawPileCount: view.drawPileCount,
    };
}

function cloneLastPublicResult(
    result: SpicyResult | null,
): SpicyResult | null {
    if (!result) return null;
    if (result.type === "challenge_resolved") {
        return { ...result, actualCard: { ...result.actualCard } };
    }
    return { ...result };
}

export function getSpicyTableView(
    state: SpicyState,
    lastPublicResult: SpicyResult | null = state.lastPublicResult ?? null,
): SpicyTableView {
    const stackTop = state.stack[state.stack.length - 1] ?? null;

    return {
        phase: state.phase,
        currentPlayerId: state.currentPlayerId,
        pendingLastCardPlayerId: state.pendingLastCardPlayerId,
        safePassPlayerIds: [...state.safePassPlayerIds],
        trophiesRemaining: state.trophiesRemaining,
        players: state.players.map((player) => ({
            id: player.id,
            name: player.name,
            handCount: player.hand.length,
            wonCardCount: player.wonCardCount,
            trophies: player.trophies,
            isCurrentPlayer: player.id === state.currentPlayerId,
            isPendingLastCard: player.id === state.pendingLastCardPlayerId,
        })),
        stackTop: stackTop
            ? {
                  ownerId: stackTop.playerId,
                  declaredNumber: stackTop.declaredNumber,
                  declaredSpice: stackTop.declaredSpice,
                  stackSize: state.stack.length,
              }
            : null,
        winners: state.winners,
        endReason: state.endReason,
        finalScores: state.finalScores,
        lastPublicResult: cloneLastPublicResult(lastPublicResult),
        log: (state.log ?? []).map((entry) => ({
            seq: entry.seq,
            event: cloneLastPublicResult(entry.event)!,
        })),
        drawPileCount: state.drawPile.length,
    };
}
