import { Schema } from "effect";

import { defineGame } from "~/game/shared/define-game";
import {
    emptyDataSchema,
    nonNegativeIntSchema,
    positiveIntSchema,
} from "~/game/shared/wire-schemas";
import {
    endGameByHost,
    initGame,
    processAction,
    removePlayer as removeSkullPlayer,
} from "./engine";
import { skullDiscTypes, skullStateSchema } from "./schemas";
import { getSkullTableView } from "./table-view";
import { getPlayerViewFromTable } from "./views";

const discTypeSchema = Schema.Literals(skullDiscTypes);

export const skullModule = defineGame({
    gameTypes: ["skull"],
    prefix: "skull",
    stateSchema: skullStateSchema,
    actions: {
        play_disc: Schema.Struct({
            disc: Schema.mutableKey(discTypeSchema),
        }),
        start_challenge: Schema.Struct({
            bid: Schema.mutableKey(positiveIntSchema),
        }),
        raise_bid: Schema.Struct({
            bid: Schema.mutableKey(positiveIntSchema),
        }),
        pass_bid: emptyDataSchema,
        flip_disc: Schema.Struct({
            ownerId: Schema.mutableKey(Schema.String),
        }),
        discard_lost_disc: Schema.Struct({
            discIndex: Schema.mutableKey(nonNegativeIntSchema),
        }),
        choose_next_starter: Schema.Struct({
            playerId: Schema.mutableKey(Schema.String),
        }),
    },
    staleGuard: true,
    init(players, ctx) {
        return initGame(
            players.map((player) => ({ id: player.id, name: player.name })),
            (ps) => ctx.rng.pick(ps).id,
        );
    },
    reduce(state, action, ctx) {
        const engineAction =
            action.type === "play_disc"
                ? {
                      type: "play_disc" as const,
                      playerId: ctx.playerId,
                      disc: action.data.disc,
                  }
                : action.type === "start_challenge"
                  ? {
                        type: "start_challenge" as const,
                        playerId: ctx.playerId,
                        bid: action.data.bid,
                    }
                  : action.type === "raise_bid"
                    ? {
                          type: "raise_bid" as const,
                          playerId: ctx.playerId,
                          bid: action.data.bid,
                      }
                    : action.type === "pass_bid"
                      ? {
                            type: "pass_bid" as const,
                            playerId: ctx.playerId,
                        }
                      : action.type === "flip_disc"
                        ? {
                              type: "flip_disc" as const,
                              playerId: ctx.playerId,
                              ownerId: action.data.ownerId,
                          }
                        : action.type === "discard_lost_disc"
                          ? {
                                type: "discard_lost_disc" as const,
                                playerId: ctx.playerId,
                                discIndex: action.data.discIndex,
                            }
                          : {
                                type: "choose_next_starter" as const,
                                playerId: ctx.playerId,
                                nextStarterId: action.data.playerId,
                            };

        const result = processAction(state, engineAction, {
            shuffleHand: (hand) => ctx.rng.shuffle(hand),
        });
        if (result.type === "error") {
            return { ok: false, error: result.message };
        }

        const lastPublicResult =
            result.events.find(
                (event) =>
                    event.type === "attempt_succeeded" ||
                    event.type === "attempt_failed",
            ) ??
            result.events.at(-1) ??
            null;
        state.lastPublicResult = lastPublicResult;

        return { ok: true, state };
    },
    publicView: (state) => getSkullTableView(state),
    toDisplayGame: (pub) => ({ type: "skull", view: pub }),
    playerView: (state, playerId, pub) =>
        getPlayerViewFromTable(state, playerId, pub),
    onPlayerLeave(state, playerId) {
        const result = removeSkullPlayer(state, playerId);
        state.lastPublicResult = result;
        return state;
    },
    onEnd(state) {
        const result = endGameByHost(state);
        state.lastPublicResult = result;
        return state;
    },
    botAction(view, ctx) {
        if (view.phase === "game_over") {
            return null;
        }

        if (view.canPlayDisc && view.myHand.length > 0) {
            const hasOwnSkullOnMat = view.myMat.includes("skull");
            if (
                view.canStartChallenge &&
                !hasOwnSkullOnMat &&
                view.maxBid >= 4 &&
                ctx.rng.next() < 0.35
            ) {
                const bid = ctx.rng.int(
                    view.minBid,
                    Math.min(view.maxBid, view.minBid + 1),
                );
                return { type: "start_challenge", data: { bid } };
            }

            const hasFlower = view.myHand.includes("flower");
            const hasSkull = view.myHand.includes("skull");
            const disc =
                hasFlower && hasSkull
                    ? ctx.rng.next() < 0.7
                        ? "flower"
                        : "skull"
                    : view.myHand[0]!;
            return { type: "play_disc", data: { disc } };
        }

        if (view.canStartChallenge) {
            return {
                type: "start_challenge",
                data: { bid: view.minBid },
            };
        }

        if (view.canRaiseBid || view.canPassBid) {
            const hasOwnSkullOnMat = view.myMat.includes("skull");
            if (
                view.canRaiseBid &&
                !hasOwnSkullOnMat &&
                view.minBid <= Math.ceil(view.maxBid * 0.6) &&
                ctx.rng.next() < 0.45
            ) {
                return { type: "raise_bid", data: { bid: view.minBid } };
            }
            if (view.canPassBid) {
                return { type: "pass_bid", data: {} };
            }
        }

        if (view.selectableFlipOwnerIds.length > 0) {
            return {
                type: "flip_disc",
                data: { ownerId: ctx.rng.pick(view.selectableFlipOwnerIds) },
            };
        }

        if (
            view.needsDiscardChoice &&
            view.discardableDiscIndices.length > 0
        ) {
            return {
                type: "discard_lost_disc",
                data: {
                    discIndex: ctx.rng.pick(view.discardableDiscIndices),
                },
            };
        }

        if (view.canChooseNextStarter && view.nextStarterOptions.length > 0) {
            return {
                type: "choose_next_starter",
                data: { playerId: ctx.rng.pick(view.nextStarterOptions) },
            };
        }

        return null;
    },
});

export const skullRegistration = {
    gameTypes: skullModule.gameTypes,
    create: skullModule.createAdapter,
};
