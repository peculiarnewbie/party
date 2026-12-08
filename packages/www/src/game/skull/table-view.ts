import { Schema } from "effect";
import { skullPlayerViewSchema } from "./schemas";
import type { DiscType, SkullPlayerView, SkullResult, SkullState } from "./schemas";

export const skullTableViewSchema = Schema.Struct({
    phase: skullPlayerViewSchema.fields.phase,
    roundNumber: skullPlayerViewSchema.fields.roundNumber,
    currentPlayerId: skullPlayerViewSchema.fields.currentPlayerId,
    starterPlayerId: skullPlayerViewSchema.fields.starterPlayerId,
    highestBid: skullPlayerViewSchema.fields.highestBid,
    highestBidderId: skullPlayerViewSchema.fields.highestBidderId,
    passedBidderIds: skullPlayerViewSchema.fields.passedBidderIds,
    penaltyPlayerId: skullPlayerViewSchema.fields.penaltyPlayerId,
    penaltyChooserId: skullPlayerViewSchema.fields.penaltyChooserId,
    pendingNextStarterChooserId:
        skullPlayerViewSchema.fields.pendingNextStarterChooserId,
    winnerId: skullPlayerViewSchema.fields.winnerId,
    players: skullPlayerViewSchema.fields.players,
    attempt: skullPlayerViewSchema.fields.attempt,
    lastPublicResult: skullPlayerViewSchema.fields.lastPublicResult,
});

export type SkullTableView = typeof skullTableViewSchema.Type;

export function skullTableViewFromPlayer(
    view: SkullPlayerView,
): SkullTableView {
    return {
        phase: view.phase,
        roundNumber: view.roundNumber,
        currentPlayerId: view.currentPlayerId,
        starterPlayerId: view.starterPlayerId,
        highestBid: view.highestBid,
        highestBidderId: view.highestBidderId,
        passedBidderIds: view.passedBidderIds,
        penaltyPlayerId: view.penaltyPlayerId,
        penaltyChooserId: view.penaltyChooserId,
        pendingNextStarterChooserId: view.pendingNextStarterChooserId,
        winnerId: view.winnerId,
        players: view.players,
        attempt: view.attempt,
        lastPublicResult: view.lastPublicResult,
    };
}

function getRevealedDiscs(state: SkullState, ownerId: string): DiscType[] {
    const player = state.players.find((entry) => entry.id === ownerId);
    if (!player || !state.attempt) {
        return [];
    }

    const revealedCount = state.attempt.revealedSteps.filter(
        (step) => step.ownerId === ownerId,
    ).length;

    return player.mat.slice(player.mat.length - revealedCount).reverse();
}

export function getSkullTableView(
    state: SkullState,
    lastPublicResult: SkullResult | null = state.lastPublicResult ?? null,
): SkullTableView {
    return {
        phase: state.phase,
        roundNumber: state.roundNumber,
        currentPlayerId: state.currentPlayerId,
        starterPlayerId: state.starterPlayerId,
        highestBid: state.highestBid,
        highestBidderId: state.highestBidderId,
        passedBidderIds: [...state.passedBidderIds],
        penaltyPlayerId: state.penaltyPlayerId,
        penaltyChooserId: state.penaltyChooserId,
        pendingNextStarterChooserId: state.pendingNextStarterChooserId,
        winnerId: state.winnerId,
        players: state.players.map((player) => {
            const revealedDiscs = getRevealedDiscs(state, player.id);
            return {
                id: player.id,
                name: player.name,
                handCount: player.hand.length,
                matCount: player.mat.length,
                faceDownCount: player.mat.length - revealedDiscs.length,
                successfulChallenges: player.successfulChallenges,
                eliminated: player.eliminated,
                isCurrentPlayer: state.currentPlayerId === player.id,
                isStarter: state.starterPlayerId === player.id,
                isHighestBidder: state.highestBidderId === player.id,
                hasPassed: state.passedBidderIds.includes(player.id),
                revealedDiscs,
            };
        }),
        attempt: state.attempt
            ? {
                  challengerId: state.attempt.challengerId,
                  target: state.attempt.target,
                  revealedCount: state.attempt.revealedCount,
                  autoRevealDone: state.attempt.autoRevealDone,
                  revealedSteps: state.attempt.revealedSteps.map((step) => ({
                      ownerId: step.ownerId,
                      disc: step.disc,
                      automatic: step.automatic,
                  })),
              }
            : null,
        lastPublicResult,
    };
}
