import { Schema } from "effect";

import {
    chooseRankedOption,
    shouldMakeMistake,
    type BotDifficulty,
    type BotTuning,
} from "~/game/shared/bot-profile";
import { defineGame } from "~/game/shared/define-game";
import type { Rng } from "~/game/shared/rng";
import { emptyDataSchema, positiveIntSchema } from "~/game/shared/wire-schemas";
import {
    endGameByHost,
    finishReveal,
    initGame,
    openBidding,
    processAction,
    removePlayer as removePerudoPlayer,
} from "./engine";
import { perudoFaceValues, perudoStateSchema } from "./schemas";
import { getPerudoTableView } from "./table-view";
import type { FaceValue } from "./types";
import { getPlayerView, type PerudoPlayerView } from "./views";

const PERUDO_REVEAL_DELAY_MS = 4_500;
const FACES: readonly FaceValue[] = [1, 2, 3, 4, 5, 6];
const faceValueSchema = Schema.Literals(perudoFaceValues);

function countMatchingDice(
    dice: readonly FaceValue[],
    faceValue: FaceValue,
    palificoRound: boolean,
): number {
    let count = 0;
    for (const die of dice) {
        if (die === faceValue || (!palificoRound && die === 1)) {
            count += 1;
        }
    }
    return count;
}

function estimateTotalForFace(
    myDice: readonly FaceValue[],
    totalDiceInPlay: number,
    faceValue: FaceValue,
    palificoRound: boolean,
): number {
    const myMatches = countMatchingDice(myDice, faceValue, palificoRound);
    const unknownDice = Math.max(0, totalDiceInPlay - myDice.length);
    const matchProbability = !palificoRound && faceValue !== 1 ? 1 / 3 : 1 / 6;
    return myMatches + unknownDice * matchProbability;
}

function logGammaTable(n: number): number[] {
    const table = [1];
    for (let i = 1; i <= n; i++) {
        table.push(table[i - 1]! * i);
    }
    return table;
}

function binomialNoLessThan(
    n: number,
    p: number,
    k: number,
): number {
    if (k <= 0) return 1;
    if (k > n) return 0;
    const factorials = logGammaTable(n);
    let probability = 0;
    for (let i = k; i <= n; i++) {
        const combinations =
            factorials[n]! / (factorials[i]! * factorials[n - i]!);
        probability +=
            combinations * Math.pow(p, i) * Math.pow(1 - p, n - i);
    }
    return probability;
}

function matchProbability(
    faceValue: FaceValue,
    palificoRound: boolean,
): number {
    return !palificoRound && faceValue !== 1 ? 1 / 3 : 1 / 6;
}

function hardProbabilityOfBid(
    myDice: readonly FaceValue[],
    totalDiceInPlay: number,
    quantity: number,
    faceValue: FaceValue,
    palificoRound: boolean,
): number {
    const myMatches = countMatchingDice(myDice, faceValue, palificoRound);
    const unknownDice = Math.max(0, totalDiceInPlay - myDice.length);
    return binomialNoLessThan(
        unknownDice,
        matchProbability(faceValue, palificoRound),
        quantity - myMatches,
    );
}

function validBidsFor(
    currentBid: PerudoPlayerView["currentBid"],
    totalDiceInPlay: number,
): { quantity: number; faceValue: FaceValue }[] {
    const bids: { quantity: number; faceValue: FaceValue }[] = [];
    if (currentBid === null) {
        for (const faceValue of FACES) {
            for (let quantity = 1; quantity <= totalDiceInPlay; quantity++) {
                bids.push({ quantity, faceValue });
            }
        }
        return bids;
    }
    for (const faceValue of FACES) {
        const minQuantity =
            faceValue > currentBid.faceValue
                ? currentBid.quantity
                : currentBid.quantity + 1;
        for (let quantity = minQuantity; quantity <= totalDiceInPlay; quantity++) {
            bids.push({ quantity, faceValue });
        }
    }
    return bids;
}

function chooseEasyPerudoAction(
    view: PerudoPlayerView,
    rng: Rng,
):
    | { type: "bid"; data: { quantity: number; faceValue: FaceValue } }
    | { type: "challenge"; data: Record<string, never> }
    | null {
    if (!view.canBid) {
        return null;
    }
    if (view.currentBid !== null && rng.next() < 0.3) {
        return { type: "challenge", data: {} };
    }
    const validBids = validBidsFor(view.currentBid, view.totalDiceInPlay);
    if (validBids.length === 0) {
        return view.currentBid !== null
            ? { type: "challenge", data: {} }
            : null;
    }
    const pick = rng.pick(validBids);
    return {
        type: "bid",
        data: { quantity: pick.quantity, faceValue: pick.faceValue },
    };
}

function chooseHardPerudoAction(
    view: PerudoPlayerView,
    rng: Rng,
    tuning: BotTuning,
):
    | { type: "bid"; data: { quantity: number; faceValue: FaceValue } }
    | { type: "challenge"; data: Record<string, never> }
    | null {
    if (!view.canBid) {
        return null;
    }
    const me = view.players.find((player) => player.id === view.myId);
    const myDice: readonly FaceValue[] = me?.dice ?? [];
    const currentBid = view.currentBid;
    const raiseThreshold = 0.65 - tuning.aggression * 0.3;

    if (currentBid !== null) {
        const currentProbability = hardProbabilityOfBid(
            myDice,
            view.totalDiceInPlay,
            currentBid.quantity,
            currentBid.faceValue,
            view.palificoRound,
        );
        const challengeThreshold = 0.25;
        if (
            currentProbability < challengeThreshold ||
            (currentProbability < 0.35 && rng.next() < tuning.aggression * 0.5)
        ) {
            return { type: "challenge", data: {} };
        }
        const candidates = validBidsFor(currentBid, view.totalDiceInPlay).map(
            (bid) => ({
                ...bid,
                probability: hardProbabilityOfBid(
                    myDice,
                    view.totalDiceInPlay,
                    bid.quantity,
                    bid.faceValue,
                    view.palificoRound,
                ),
            }),
        );
        if (candidates.length === 0) {
            return { type: "challenge", data: {} };
        }
        const safe = candidates.filter(
            (candidate) => candidate.probability >= raiseThreshold,
        );
        let chosen: { quantity: number; faceValue: FaceValue; probability: number };
        if (safe.length > 0) {
            safe.sort(
                (a, b) =>
                    b.quantity - a.quantity || b.probability - a.probability,
            );
            chosen = safe[0]!;
        } else {
            candidates.sort(
                (a, b) =>
                    b.probability - a.probability || b.quantity - a.quantity,
            );
            chosen = candidates[0]!;
            if (chosen.probability < 0.2 && !shouldMakeMistake(rng, tuning)) {
                return { type: "challenge", data: {} };
            }
        }
        return {
            type: "bid",
            data: { quantity: chosen.quantity, faceValue: chosen.faceValue },
        };
    }

    const faceOptions = FACES.map((faceValue) => {
        let bestQuantity = 1;
        for (let quantity = 1; quantity <= view.totalDiceInPlay; quantity++) {
            const probability = hardProbabilityOfBid(
                myDice,
                view.totalDiceInPlay,
                quantity,
                faceValue,
                view.palificoRound,
            );
            if (probability >= raiseThreshold) {
                bestQuantity = quantity;
            }
        }
        return { faceValue, quantity: bestQuantity };
    });
    faceOptions.sort(
        (a, b) => b.quantity - a.quantity || a.faceValue - b.faceValue,
    );
    const chosenFace = chooseRankedOption(faceOptions, rng, tuning);
    return {
        type: "bid",
        data: {
            quantity: Math.max(1, chosenFace.quantity),
            faceValue: chosenFace.faceValue,
        },
    };
}

function choosePerudoBotAction(
    view: PerudoPlayerView,
    rng: Rng,
    difficulty: BotDifficulty,
    tuning: BotTuning,
):
    | { type: "bid"; data: { quantity: number; faceValue: FaceValue } }
    | { type: "challenge"; data: Record<string, never> }
    | null {
    if (difficulty === "easy") {
        return chooseEasyPerudoAction(view, rng);
    }
    if (difficulty === "hard") {
        return chooseHardPerudoAction(view, rng, tuning);
    }
    if (!view.canBid) {
        return null;
    }

    const me = view.players.find((player) => player.id === view.myId);
    const myDice: readonly FaceValue[] = me?.dice ?? [];
    const currentBid = view.currentBid;

    if (currentBid !== null) {
        const currentExpected = estimateTotalForFace(
            myDice,
            view.totalDiceInPlay,
            currentBid.faceValue,
            view.palificoRound,
        );

        const candidates: {
            quantity: number;
            faceValue: FaceValue;
            margin: number;
            score: number;
        }[] = [];

        for (const faceValue of FACES) {
            const minQuantity =
                faceValue > currentBid.faceValue
                    ? currentBid.quantity
                    : currentBid.quantity + 1;
            if (minQuantity > view.totalDiceInPlay) {
                continue;
            }
            const expected = estimateTotalForFace(
                myDice,
                view.totalDiceInPlay,
                faceValue,
                view.palificoRound,
            );
            const margin = expected - minQuantity;
            candidates.push({
                quantity: minQuantity,
                faceValue,
                margin,
                score: margin + rng.next() * 0.25,
            });
        }

        if (candidates.length === 0) {
            return { type: "challenge", data: {} };
        }

        if (
            currentBid.quantity > currentExpected + 1.5 ||
            (currentBid.quantity > currentExpected + 0.8 && rng.next() < 0.35)
        ) {
            return { type: "challenge", data: {} };
        }

        candidates.sort((a, b) => b.score - a.score);
        const best = candidates[0];
        if (best.margin < -1.5) {
            return { type: "challenge", data: {} };
        }

        return {
            type: "bid",
            data: { quantity: best.quantity, faceValue: best.faceValue },
        };
    }

    let bestFace: FaceValue = 2;
    let bestExpected = -1;
    let bestScore = -1;

    for (const faceValue of FACES) {
        const expected = estimateTotalForFace(
            myDice,
            view.totalDiceInPlay,
            faceValue,
            view.palificoRound,
        );
        const score = expected + rng.next() * 0.25;
        if (score > bestScore) {
            bestScore = score;
            bestExpected = expected;
            bestFace = faceValue;
        }
    }

    let quantity = Math.max(
        1,
        Math.min(view.totalDiceInPlay, Math.floor(bestExpected)),
    );
    if (quantity > 1 && rng.next() < 0.2) {
        quantity -= 1;
    }

    return {
        type: "bid",
        data: { quantity, faceValue: bestFace },
    };
}

export const perudoModule = defineGame({
    gameTypes: ["perudo"],
    prefix: "perudo",
    stateSchema: perudoStateSchema,
    actions: {
        bid: Schema.Struct({
            quantity: Schema.mutableKey(positiveIntSchema),
            faceValue: Schema.mutableKey(faceValueSchema),
        }),
        challenge: emptyDataSchema,
        start_round: emptyDataSchema,
    },
    staleGuard: true,
    init(players, ctx) {
        return initGame(
            players.map((player) => ({ id: player.id, name: player.name })),
            () => ctx.rng.rollDie(6),
        );
    },
    reduce(state, action, ctx) {
        if (action.type === "start_round") {
            const result = openBidding(state);
            if (result.type === "error") {
                return { ok: false, error: result.message };
            }
            return { ok: true, state, effects: [result] };
        }

        const engineAction =
            action.type === "bid"
                ? {
                      type: "bid" as const,
                      playerId: ctx.playerId,
                      quantity: action.data.quantity,
                      faceValue: action.data.faceValue as FaceValue,
                  }
                : {
                      type: "challenge" as const,
                      playerId: ctx.playerId,
                  };

        const result = processAction(state, engineAction, () =>
            ctx.rng.rollDie(6),
        );
        if (result.type === "error") {
            return { ok: false, error: result.message };
        }

        return {
            ok: true,
            state,
            effects: [result],
            gameOver:
                result.type === "game_over"
                    ? { winners: result.winners }
                    : undefined,
        };
    },
    publicView: (state) => getPerudoTableView(state),
    toDisplayGame: (pub) => ({ type: "perudo", view: pub }),
    playerView: (state, playerId, pub) => getPlayerView(state, playerId, pub),
    nextTickDelayMs: (state) =>
        state.phase === "revealing" ? PERUDO_REVEAL_DELAY_MS : null,
    onTick(state, ctx) {
        const result = finishReveal(state, () => ctx.rng.rollDie(6));
        if (result.type === "error") {
            return { ok: false, error: result.message };
        }
        return { ok: true, state, effects: [result] };
    },
    onPlayerLeave(state, playerId) {
        const result = removePerudoPlayer(state, playerId);
        return {
            ok: true,
            state,
            gameOver:
                result?.type === "game_over"
                    ? { winners: result.winners }
                    : undefined,
        };
    },
    onEnd(state) {
        const result = endGameByHost(state);
        return {
            ok: true,
            state,
            gameOver:
                result.type === "game_over"
                    ? { winners: result.winners }
                    : undefined,
        };
    },
    botAction: (view, ctx) =>
        choosePerudoBotAction(view, ctx.rng, ctx.difficulty, ctx.tuning),
});

export const perudoRegistration = {
    gameTypes: ["perudo"] as const,
    create: perudoModule.createAdapter,
};
