import type { Card } from "~/assets/card-deck/types";
import { shouldMakeMistake, type BotDifficulty, type BotTuning } from "~/game/shared/bot-profile";
import { defineGame } from "~/game/shared/define-game";
import type { Rng } from "~/game/shared/rng";
import {
    POKER_BIG_BLIND,
    addSpectator,
    advanceDisconnectedPlayers,
    disconnectPlayer,
    endGameByHost,
    evaluateBestHand,
    expireDisconnect,
    initGame,
    processAction,
    reconnectPlayer,
    startNextHand,
} from "./engine";
import { pokerActionSchema, pokerStateSchema } from "./schemas";
import { getPokerTableView } from "./table-view";
import type { PokerAction, PokerState } from "./types";
import {
    getPlayerView,
    type PokerPlayerView,
    type PokerVisibilityMode,
} from "./views";

const POKER_NEXT_HAND_DELAY_MS = 4500;

function getPokerVisibilityMode(gameType: string): PokerVisibilityMode {
    return gameType === "backwards_poker" ? "backwards" : "standard";
}

function getGameOverPayload(state: PokerState) {
    if (state.street !== "tournament_over") {
        return undefined;
    }
    return {
        winnerIds: state.winnerIds,
        endedByHost: state.endedByHost,
    };
}

function clamp(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
}

function normalizeRank(rank: number): number {
    return rank === 1 ? 14 : rank;
}

function evaluateCardStrength(
    holeCards: readonly Card[],
    board: readonly Card[],
): number {
    const combined = [...holeCards, ...board];
    if (combined.length >= 5) {
        const best = evaluateBestHand(combined);
        const topValue = best.values[0] ?? 2;
        const rankFraction = clamp((topValue - 2) / 12, 0, 1);
        switch (best.category) {
            case 8:
                return 0.99;
            case 7:
                return 0.96;
            case 6:
                return 0.92;
            case 5:
                return 0.85;
            case 4:
                return 0.78;
            case 3:
                return 0.7;
            case 2:
                return 0.6;
            case 1:
                return 0.36 + rankFraction * 0.18;
            default:
                return 0.12 + rankFraction * 0.16;
        }
    }

    if (holeCards.length < 2) {
        return 0.35;
    }

    const r1 = normalizeRank(holeCards[0].rank);
    const r2 = normalizeRank(holeCards[1].rank);
    const hi = Math.max(r1, r2);
    const lo = Math.min(r1, r2);

    if (r1 === r2) {
        return 0.55 + ((hi - 2) / 12) * 0.4;
    }

    const isSuited = holeCards[0].suit === holeCards[1].suit;
    const gap = hi - lo;
    const base = ((hi - 2) / 12) * 0.34 + ((lo - 2) / 12) * 0.18;
    const suitedBonus = isSuited ? 0.08 : 0;
    const connectorBonus = gap === 1 ? 0.07 : gap === 2 ? 0.04 : 0;
    const broadwayBonus = hi >= 13 && lo >= 10 ? 0.08 : 0;

    return clamp(base + suitedBonus + connectorBonus + broadwayBonus, 0.12, 0.85);
}

function estimateBotStrength(
    view: PokerPlayerView,
    playerId: string,
    isBackwards: boolean,
): number {
    if (!isBackwards) {
        return evaluateCardStrength(view.myHoleCards, view.board);
    }

    const opponentStrengths = view.players
        .filter(
            (player) =>
                player.id !== playerId &&
                (player.status === "active" || player.status === "all_in") &&
                player.visibleHoleCards.length > 0,
        )
        .map((player) =>
            evaluateCardStrength(player.visibleHoleCards, view.board),
        );

    if (opponentStrengths.length === 0) {
        return 0.45;
    }

    const maxOpp = Math.max(...opponentStrengths);
    const avgOpp =
        opponentStrengths.reduce((sum, value) => sum + value, 0) /
        opponentStrengths.length;

    return clamp(0.95 - (maxOpp * 0.7 + avgOpp * 0.3), 0.1, 0.85);
}

function choosePokerBotAction(
    view: PokerPlayerView,
    playerId: string,
    gameType: string,
    bot: { rng: Rng; difficulty: BotDifficulty; tuning: BotTuning },
): { type: "act"; data: PokerAction } | null {
    if (view.actingPlayerId !== playerId || view.legalActions.length === 0) {
        return null;
    }

    const { rng, difficulty, tuning } = bot;
    const legal = new Set(view.legalActions);
    const me = view.players.find((player) => player.id === playerId);
    const committed = me?.committedThisStreet ?? 0;
    const pot = view.pots.reduce((sum, entry) => sum + entry.amount, 0);
    const callAmount = view.callAmount;
    const potOdds =
        callAmount > 0 ? callAmount / Math.max(1, pot + callAmount) : 0;
    const isBackwards =
        gameType === "backwards_poker" ||
        (view.myHoleCards.length === 0 && view.myHoleCardCount > 0);

    const baseStrength = estimateBotStrength(view, playerId, isBackwards);
    const noiseHalf = difficulty === "easy" ? 0.3 : difficulty === "medium" ? 0.18 : 0.08;
    const effective = clamp(baseStrength + (rng.next() - 0.5) * 2 * noiseHalf, 0.03, 0.99);

    const bluffProb =
        difficulty === "easy"
            ? tuning.bluffRate * 0.25
            : difficulty === "medium"
              ? tuning.bluffRate * 0.35
              : tuning.bluffRate * 0.5;
    const valueThreshold = difficulty === "easy" ? 0.85 : difficulty === "medium" ? 0.66 : 0.56;
    const callMargin = difficulty === "easy" ? -0.18 : difficulty === "medium" ? -0.03 : 0.02;
    const allInProb =
        difficulty === "easy" ? 0.08 : difficulty === "medium" ? 0.25 : tuning.aggression * 0.5;

    const makeBet = (desired: number): PokerAction | null => {
        if (committed > 0 || !legal.has("bet") || view.minBetOrRaise === null) {
            return null;
        }
        const minBet = Math.max(POKER_BIG_BLIND, view.minBetOrRaise);
        const maxBet = view.maxBet;
        if (maxBet < minBet) {
            return null;
        }
        return {
            type: "bet",
            amount: Math.trunc(clamp(desired, minBet, maxBet)),
        };
    };

    const makeRaise = (desiredAdditional: number): PokerAction | null => {
        if (!legal.has("raise") || view.minBetOrRaise === null) {
            return null;
        }
        const minTotal = committed + view.minBetOrRaise;
        const maxTotal = Math.min(view.maxBet, committed + view.maxBet);
        if (maxTotal < minTotal) {
            return null;
        }
        return {
            type: "raise",
            amount: Math.trunc(
                clamp(committed + desiredAdditional, minTotal, maxTotal),
            ),
        };
    };

    const mistakeAction = (): PokerAction | null => {
        if (!shouldMakeMistake(rng, tuning, 0.6)) {
            return null;
        }
        const pool = view.legalActions.filter(
            (type) => type !== "all_in" || effective >= 0.75,
        );
        if (pool.length <= 1) {
            return null;
        }
        const type = rng.pick(pool);
        if (type === "bet") {
            return makeBet(view.minBetOrRaise ?? POKER_BIG_BLIND);
        }
        if (type === "raise") {
            return makeRaise(view.minBetOrRaise ?? POKER_BIG_BLIND);
        }
        return { type };
    };

    if (legal.has("check")) {
        if (effective >= 0.9 && legal.has("all_in") && rng.next() < allInProb) {
            return { type: "act", data: { type: "all_in" } };
        }
        if (effective >= valueThreshold) {
            const potFraction =
                difficulty === "easy" ? 0.35 : difficulty === "medium" ? 0.5 : 0.5 + effective * 0.25;
            const desired = Math.round(Math.max(POKER_BIG_BLIND, pot * potFraction));
            const aggressive = committed === 0 ? makeBet(desired) : makeRaise(desired);
            if (aggressive) {
                return { type: "act", data: aggressive };
            }
        } else if (effective < 0.42 && rng.next() < bluffProb) {
            const desired = view.minBetOrRaise ?? POKER_BIG_BLIND;
            const bluff = committed === 0 ? makeBet(desired) : makeRaise(desired);
            if (bluff) {
                return { type: "act", data: bluff };
            }
        } else if (effective >= 0.55 && difficulty !== "easy" && rng.next() < tuning.aggression * 0.5) {
            const desired = view.minBetOrRaise ?? POKER_BIG_BLIND;
            const probe = committed === 0 ? makeBet(desired) : makeRaise(desired);
            if (probe) {
                return { type: "act", data: probe };
            }
        }
        const mistake = mistakeAction();
        if (mistake) {
            return { type: "act", data: mistake };
        }
        return { type: "act", data: { type: "check" } };
    }

    if (legal.has("call")) {
        if (effective >= 0.92 && legal.has("all_in") && rng.next() < allInProb) {
            return { type: "act", data: { type: "all_in" } };
        }
        if (effective >= valueThreshold && rng.next() < (difficulty === "easy" ? 0.3 : difficulty === "medium" ? 0.65 : 0.85)) {
            const minInc = view.minBetOrRaise ?? callAmount + POKER_BIG_BLIND;
            const raiseFrac = difficulty === "easy" ? 0.3 : 0.5;
            const raise = makeRaise(Math.round(Math.max(minInc, callAmount + pot * raiseFrac)));
            if (raise) {
                return { type: "act", data: raise };
            }
        }
        if (
            effective >= potOdds + callMargin ||
            (difficulty === "easy" && callAmount <= POKER_BIG_BLIND * 2 && effective >= 0.2)
        ) {
            const mistake = mistakeAction();
            if (mistake && mistake.type !== "call") {
                return { type: "act", data: mistake };
            }
            return { type: "act", data: { type: "call" } };
        }
        const mistake = mistakeAction();
        if (mistake && (mistake.type === "call" || mistake.type === "check")) {
            return { type: "act", data: mistake };
        }
        if (legal.has("fold")) {
            return { type: "act", data: { type: "fold" } };
        }
        return { type: "act", data: { type: "call" } };
    }

    if (legal.has("fold")) {
        return { type: "act", data: { type: "fold" } };
    }
    if (legal.has("all_in")) {
        return { type: "act", data: { type: "all_in" } };
    }
    return null;
}

export const pokerModule = defineGame({
    gameTypes: ["poker", "backwards_poker"],
    prefix: "poker",
    stateSchema: pokerStateSchema,
    actions: {
        act: pokerActionSchema,
    },
    init(players, ctx) {
        return initGame(
            players.map((player) => ({ id: player.id, name: player.name })),
            (items) => ctx.rng.shuffle(items),
        );
    },
    reduce(state, action, ctx) {
        const result = processAction(state, ctx.playerId, action.data);
        if (result.type === "error") {
            return { ok: false, error: result.message };
        }
        advanceDisconnectedPlayers(state);
        return {
            ok: true,
            state,
            gameOver: getGameOverPayload(state),
        };
    },
    publicView: (state) => getPokerTableView(state),
    toDisplayGame: (pub, gameType) => ({
        type: gameType === "backwards_poker" ? "backwards_poker" : "poker",
        view: pub,
    }),
    playerView: (state, playerId, _pub, ctx) =>
        getPlayerView(state, playerId, getPokerVisibilityMode(ctx.gameType)),
    getPlayerIds: (state) => [
        ...state.players.map((player) => player.id),
        ...state.spectators.map((spectator) => spectator.id),
    ],
    nextTickDelayMs: (state) =>
        state.street === "hand_over" ? POKER_NEXT_HAND_DELAY_MS : null,
    onTick(state, ctx) {
        const started = startNextHand(state, (items) => ctx.rng.shuffle(items));
        if (!started && state.street !== "tournament_over") {
            return { ok: false, error: "Waiting for connected players" };
        }
        return {
            ok: true,
            state,
            gameOver: getGameOverPayload(state),
        };
    },
    onPlayerLeave(state, playerId) {
        disconnectPlayer(state, playerId);
        return {
            ok: true,
            state,
            gameOver: getGameOverPayload(state),
        };
    },
    onEnd(state) {
        endGameByHost(state);
        return {
            ok: true,
            state,
            gameOver: getGameOverPayload(state),
        };
    },
    capabilities: {
        customDisconnectExpire: true,
        hasPlayer: (state, playerId) =>
            (state as PokerState | null)?.players?.some(
                (player) => player.id === playerId,
            ) ?? false,
        onPlayerJoin(state, playerId, playerName, isReconnect) {
            if (isReconnect) {
                reconnectPlayer(state, playerId, playerName);
            } else {
                addSpectator(state, { id: playerId, name: playerName });
            }
            return {
                ok: true,
                state,
                gameOver: getGameOverPayload(state),
            };
        },
        expireDisconnect(state, playerId) {
            expireDisconnect(state, playerId);
            return {
                ok: true,
                state,
                gameOver: getGameOverPayload(state),
            };
        },
    },
    botAction: (view, ctx) =>
        choosePokerBotAction(view, ctx.playerId, ctx.gameType, {
            rng: ctx.rng,
            difficulty: ctx.difficulty,
            tuning: ctx.tuning,
        }),
});

export const pokerRegistration = {
    gameTypes: ["poker", "backwards_poker"] as const,
    create: pokerModule.createAdapter,
};
