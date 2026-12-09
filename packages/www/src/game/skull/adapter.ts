import { Schema } from "effect";

import {
    chooseRankedOption,
    type BotDifficulty,
    type BotTuning,
} from "~/game/shared/bot-profile";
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
        const { difficulty, tuning, rng } = ctx;
        const ownFlowers = view.myMat.filter(
            (disc) => disc === "flower",
        ).length;
        const hasOwnSkullOnMat = view.myMat.includes("skull");
        const safeEstimate = (): number => {
            let safe = ownFlowers;
            for (const player of view.players) {
                if (player.id === view.myId) continue;
                const denom = player.matCount + player.handCount;
                const skullOnMatProbability = denom > 0 ? player.matCount / denom : 0;
                safe += Math.max(0, player.matCount - skullOnMatProbability);
            }
            return Math.floor(safe);
        };
        const aggressiveBid = (
            minimum: number,
            maximum: number,
        ): number => {
            const safe = safeEstimate();
            if (difficulty === "easy") {
                return rng.int(minimum, maximum);
            }
            if (difficulty === "medium") {
                return minimum;
            }
            const ambitious = Math.floor(
                safe * (0.8 + tuning.aggression * 0.4),
            );
            return Math.max(minimum, Math.min(maximum, ambitious));
        };

        if (view.canPlayDisc && view.myHand.length > 0) {
            if (view.canStartChallenge && !hasOwnSkullOnMat) {
                if (difficulty === "easy") {
                    if (view.maxBid >= 2 && rng.next() < 0.35) {
                        return {
                            type: "start_challenge",
                            data: { bid: aggressiveBid(view.minBid, view.maxBid) },
                        };
                    }
                } else if (difficulty === "medium") {
                    if (
                        view.maxBid >= 3 &&
                        ownFlowers >= 1 &&
                        rng.next() < 0.3
                    ) {
                        return {
                            type: "start_challenge",
                            data: { bid: view.minBid },
                        };
                    }
                } else if (
                    view.maxBid >= 2 &&
                    safeEstimate() >= view.minBid
                ) {
                    return {
                        type: "start_challenge",
                        data: { bid: aggressiveBid(view.minBid, view.maxBid) },
                    };
                }
            }

            const hasFlower = view.myHand.includes("flower");
            const hasSkull = view.myHand.includes("skull");
            let disc: "flower" | "skull";
            if (hasFlower && hasSkull) {
                if (difficulty === "easy") {
                    disc = rng.next() < 0.4 ? "flower" : "skull";
                } else if (difficulty === "medium") {
                    disc = rng.next() < 0.85 ? "flower" : "skull";
                } else {
                    disc = rng.next() < tuning.bluffRate ? "skull" : "flower";
                }
            } else {
                disc = view.myHand[0]!;
            }
            return { type: "play_disc", data: { disc } };
        }

        if (view.canStartChallenge) {
            return {
                type: "start_challenge",
                data: {
                    bid:
                        difficulty === "hard" && !hasOwnSkullOnMat
                            ? aggressiveBid(view.minBid, view.maxBid)
                            : view.minBid,
                },
            };
        }

        if (view.canRaiseBid || view.canPassBid) {
            if (difficulty === "easy") {
                if (view.canRaiseBid && rng.next() < 0.55) {
                    return {
                        type: "raise_bid",
                        data: { bid: aggressiveBid(view.minBid, view.maxBid) },
                    };
                }
                if (view.canPassBid) {
                    return { type: "pass_bid", data: {} };
                }
            } else if (difficulty === "medium") {
                if (
                    view.canRaiseBid &&
                    !hasOwnSkullOnMat &&
                    view.minBid <= Math.ceil(view.maxBid * 0.6) &&
                    rng.next() < 0.45
                ) {
                    return { type: "raise_bid", data: { bid: view.minBid } };
                }
                if (view.canPassBid) {
                    return { type: "pass_bid", data: {} };
                }
            } else if (
                view.canRaiseBid &&
                !hasOwnSkullOnMat &&
                safeEstimate() >= view.minBid
            ) {
                return {
                    type: "raise_bid",
                    data: { bid: aggressiveBid(view.minBid, view.maxBid) },
                };
            } else if (view.canPassBid) {
                return { type: "pass_bid", data: {} };
            }
        }

        if (view.selectableFlipOwnerIds.length > 0) {
            if (difficulty === "hard") {
                const ranked = view.selectableFlipOwnerIds
                    .map((ownerId) => {
                        const player = view.players.find(
                            (entry) => entry.id === ownerId,
                        );
                        const score =
                            (player?.handCount ?? 0) * 2 -
                            (player?.faceDownCount ?? 0);
                        return { ownerId, score };
                    })
                    .sort((a, b) => b.score - a.score)
                    .map((entry) => entry.ownerId);
                const ownerId = chooseRankedOption(ranked, rng, tuning);
                return { type: "flip_disc", data: { ownerId } };
            }
            return {
                type: "flip_disc",
                data: { ownerId: rng.pick(view.selectableFlipOwnerIds) },
            };
        }

        if (
            view.needsDiscardChoice &&
            view.discardableDiscIndices.length > 0
        ) {
            return {
                type: "discard_lost_disc",
                data: {
                    discIndex: rng.pick(view.discardableDiscIndices),
                },
            };
        }

        if (view.canChooseNextStarter && view.nextStarterOptions.length > 0) {
            if (difficulty === "hard") {
                const ranked = view.nextStarterOptions
                    .map((playerId) => {
                        const player = view.players.find(
                            (entry) => entry.id === playerId,
                        );
                        return {
                            playerId,
                            score: -(player?.successfulChallenges ?? 0),
                        };
                    })
                    .sort((a, b) => b.score - a.score)
                    .map((entry) => entry.playerId);
                const playerId = chooseRankedOption(ranked, rng, tuning);
                return { type: "choose_next_starter", data: { playerId } };
            }
            return {
                type: "choose_next_starter",
                data: { playerId: rng.pick(view.nextStarterOptions) },
            };
        }

        return null;
    },
});

export const skullRegistration = {
    gameTypes: skullModule.gameTypes,
    create: skullModule.createAdapter,
};
