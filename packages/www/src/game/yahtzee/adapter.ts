import { Schema } from "effect";

import {
    chooseRankedOption,
    shouldMakeMistake,
    type BotDifficulty,
    type BotTuning,
} from "~/game/shared/bot-profile";
import { defineGame, type DefineGameResult } from "~/game/shared/define-game";
import type { Rng } from "~/game/shared/rng";
import { emptyDataSchema } from "~/game/shared/wire-schemas";
import {
    calculateScore,
    endGameByHost,
    initGame,
    processAction,
    removePlayer as removeYahtzeePlayer,
} from "./engine";
import {
    rolledDiceSchema,
    SCORING_CATEGORIES,
    scoringCategorySchema,
    yahtzeeStateSchema,
    type Dice,
    type HeldDice,
    type RolledDice,
    type ScoringCategory,
    type YahtzeeActionPayload,
    type YahtzeeGameOverPayload,
    type YahtzeePlayerView,
    type YahtzeeState,
} from "./schemas";
import { getYahtzeeTableView, type YahtzeeTableView } from "./table-view";
import type { YahtzeeMode } from "./types";
import { getPlayerView } from "./views";

function getYahtzeeMode(gameType: string): YahtzeeMode {
    return gameType === "lying_yahtzee" ? "lying" : "standard";
}

const yahtzeeActions = {
    roll: emptyDataSchema,
    toggle_hold: Schema.Struct({
        diceIndex: Schema.Number.check(
            Schema.isGreaterThanOrEqualTo(0),
            Schema.isLessThanOrEqualTo(4),
        ),
    }),
    score: Schema.Struct({
        category: scoringCategorySchema,
    }),
    claim: Schema.Struct({
        category: scoringCategorySchema,
        claimedDice: rolledDiceSchema,
    }),
    accept_claim: emptyDataSchema,
    challenge_claim: emptyDataSchema,
};

function computeDesiredHolds(dice: Dice): HeldDice {
    const counts = [0, 0, 0, 0, 0, 0, 0];
    for (const die of dice) {
        if (die >= 1 && die <= 6) {
            counts[die] += 1;
        }
    }

    let bestFace = 1;
    let bestCount = 0;
    for (let face = 1; face <= 6; face++) {
        if (counts[face] >= bestCount) {
            bestCount = counts[face];
            bestFace = face;
        }
    }

    if (bestCount >= 2) {
        return dice.map((die) => die === bestFace) as HeldDice;
    }

    const sequences = [
        [3, 4, 5, 6],
        [2, 3, 4, 5],
        [1, 2, 3, 4],
    ];
    const unique = new Set(dice);
    for (const seq of sequences) {
        const matches = seq.filter((face) => unique.has(face)).length;
        if (matches >= 3) {
            const needed = new Set(seq);
            return dice.map((die) => {
                if (needed.has(die)) {
                    needed.delete(die);
                    return true;
                }
                return false;
            }) as HeldDice;
        }
    }

    let maxIdx = 0;
    for (let i = 1; i < dice.length; i++) {
        if (dice[i] > dice[maxIdx]) {
            maxIdx = i;
        }
    }
    return dice.map((_, idx) => idx === maxIdx) as HeldDice;
}

function getNextHoldOrRollAction(
    view: YahtzeePlayerView,
    desired: HeldDice,
):
    | { type: "toggle_hold"; data: { diceIndex: number } }
    | { type: "roll"; data: Record<string, never> }
    | null {
    if (desired.every(Boolean)) {
        return null;
    }
    for (let i = 0; i < 5; i++) {
        if (view.held[i] !== desired[i]) {
            return { type: "toggle_hold", data: { diceIndex: i } };
        }
    }
    return { type: "roll", data: {} };
}

function buildBluffDice(
    category: ScoringCategory,
    actualDice: Dice,
    rng: Rng,
): RolledDice {
    switch (category) {
        case "ones":
        case "twos":
        case "threes":
        case "fours":
        case "fives":
        case "sixes": {
            const upperFace =
                category === "ones"
                    ? 1
                    : category === "twos"
                      ? 2
                      : category === "threes"
                        ? 3
                        : category === "fours"
                          ? 4
                          : category === "fives"
                            ? 5
                            : 6;
            const count = rng.int(3, 4);
            const result: number[] = [];
            for (let i = 0; i < count; i++) result.push(upperFace);
            while (result.length < 5) {
                result.push(rng.rollDie(6));
            }
            return result as RolledDice;
        }
        case "three_of_a_kind": {
            const face = rng.int(4, 6);
            return [face, face, face, rng.int(4, 6), rng.int(3, 6)];
        }
        case "four_of_a_kind": {
            const face = rng.int(4, 6);
            return [face, face, face, face, rng.int(3, 6)];
        }
        case "full_house": {
            const triple = rng.int(3, 6);
            const pair = triple === 6 ? rng.int(2, 5) : 6;
            return [triple, triple, triple, pair, pair];
        }
        case "small_straight": {
            const start = rng.int(1, 3);
            return [start, start + 1, start + 2, start + 3, rng.rollDie(6)];
        }
        case "large_straight":
            return rng.next() < 0.5 ? [1, 2, 3, 4, 5] : [2, 3, 4, 5, 6];
        case "yahtzee": {
            const face = rng.rollDie(6);
            return [face, face, face, face, face];
        }
        case "chance": {
            return actualDice.map((die) =>
                die >= 4 ? die : rng.int(5, 6),
            ) as RolledDice;
        }
    }
}

const UPPER_FACE: Partial<Record<ScoringCategory, number>> = {
    ones: 1,
    twos: 2,
    threes: 3,
    fours: 4,
    fives: 5,
    sixes: 6,
};

const CATEGORY_OPPORTUNITY: Record<ScoringCategory, number> = {
    ones: 3,
    twos: 6,
    threes: 9,
    fours: 12,
    fives: 15,
    sixes: 18,
    three_of_a_kind: 10,
    four_of_a_kind: 20,
    full_house: 25,
    small_straight: 30,
    large_straight: 40,
    yahtzee: 50,
    chance: 10,
};

function isUpperCategory(category: ScoringCategory): boolean {
    return category in UPPER_FACE;
}

function hardCategoryValue(
    category: ScoringCategory,
    score: number,
    upperTotal: number,
): number {
    if (score <= 0) {
        return -CATEGORY_OPPORTUNITY[category];
    }
    let value = score;
    if (isUpperCategory(category)) {
        value +=
            upperTotal + score >= 63 ? 35 : score * 0.25;
    }
    if (category === "yahtzee") {
        value += 15;
    }
    return value;
}

function evaluateHoldMask(
    dice: Dice,
    mask: number,
    openCategories: readonly ScoringCategory[],
    rng: Rng,
    samples: number,
): number {
    let total = 0;
    for (let sample = 0; sample < samples; sample++) {
        const completion: number[] = [];
        for (let i = 0; i < 5; i++) {
            completion.push(
                (mask & (1 << i)) !== 0 ? dice[i]! : rng.rollDie(6),
            );
        }
        let best = 0;
        for (const category of openCategories) {
            const score = calculateScore(
                completion as Dice,
                category,
            );
            if (score > best) {
                best = score;
            }
        }
        total += best;
    }
    return total / samples;
}

function chooseHardDesiredHolds(
    dice: Dice,
    openCategories: readonly ScoringCategory[],
    rng: Rng,
): HeldDice {
    let bestMask = 31;
    let bestValue = -Infinity;
    for (let mask = 0; mask < 32; mask++) {
        const heldCount = [0, 1, 2, 3, 4].filter(
            (i) => (mask & (1 << i)) !== 0,
        ).length;
        const value =
            evaluateHoldMask(dice, mask, openCategories, rng, 12) +
            heldCount * 0.05;
        if (value > bestValue + 1e-9) {
            bestValue = value;
            bestMask = mask;
        }
    }
    return [0, 1, 2, 3, 4].map((i) => (bestMask & (1 << i)) !== 0) as HeldDice;
}

function getDesiredHolds(
    view: YahtzeePlayerView,
    difficulty: BotDifficulty,
    tuning: BotTuning,
    rng: Rng,
    openCategories: readonly ScoringCategory[],
): HeldDice {
    if (difficulty === "hard") {
        return chooseHardDesiredHolds(view.dice, openCategories, rng);
    }
    const base = computeDesiredHolds(view.dice);
    if (difficulty === "easy") {
        if (!shouldMakeMistake(rng, tuning, 1.5)) {
            return base;
        }
        const noisy = [...base] as HeldDice;
        const indices = rng.shuffle([0, 1, 2, 3, 4]);
        const flips = rng.int(1, 2);
        for (let i = 0; i < flips; i++) {
            const index = indices[i]!;
            noisy[index] = !noisy[index];
        }
        return noisy;
    }
    return base;
}

function getScoreThreshold(difficulty: BotDifficulty): number {
    if (difficulty === "easy") return 10;
    if (difficulty === "hard") return 20;
    return 15;
}

function lyingChallengeDecision(
    claimedPoints: number,
    category: ScoringCategory,
    difficulty: BotDifficulty,
    tuning: BotTuning,
    rng: Rng,
): boolean {
    let suspicion: number;
    if (category === "yahtzee") {
        suspicion = claimedPoints >= 50 ? 0.8 : 0.4;
    } else if (category === "large_straight") {
        suspicion = claimedPoints >= 40 ? 0.7 : 0.45;
    } else if (category === "small_straight") {
        suspicion = claimedPoints >= 30 ? 0.55 : 0.3;
    } else if (category === "full_house") {
        suspicion = claimedPoints >= 25 ? 0.5 : 0.3;
    } else if (category === "four_of_a_kind") {
        suspicion = claimedPoints >= 20 ? 0.5 : 0.3;
    } else if (category in UPPER_FACE) {
        const face = UPPER_FACE[category]!;
        suspicion =
            claimedPoints >= face * 3 ? 0.55 : claimedPoints > 0 ? 0.3 : 0.15;
    } else if (category === "three_of_a_kind") {
        suspicion = claimedPoints >= 20 ? 0.5 : 0.3;
    } else {
        suspicion = Math.min(0.6, claimedPoints / 50);
    }

    let probability: number;
    if (difficulty === "easy") {
        probability = 0.35 + (suspicion - 0.5) * 0.2;
    } else if (difficulty === "hard") {
        probability =
            suspicion <= 0.5
                ? suspicion * 0.6
                : 0.5 + (suspicion - 0.5) * 1.6;
    } else {
        probability = suspicion;
    }
    probability =
        probability * (1 - tuning.mistakeRate) +
        0.5 * tuning.mistakeRate;
    if (probability < 0) probability = 0;
    if (probability > 1) probability = 1;
    return rng.next() < probability;
}

export const yahtzeeModule = defineGame({
    gameTypes: ["yahtzee", "lying_yahtzee"],
    prefix: "yahtzee",
    stateSchema: yahtzeeStateSchema,
    actions: yahtzeeActions,
    init: (players, ctx) =>
        initGame([...players], { mode: getYahtzeeMode(ctx.gameType) }),
    reduce: (
        state,
        action,
        ctx,
    ): DefineGameResult<
        YahtzeeState,
        YahtzeeActionPayload,
        YahtzeeGameOverPayload
    > => {
        const rollFn = () => ctx.rng.rollDie(6);
        const engineAction =
            action.type === "roll"
                ? { type: "roll" as const, playerId: ctx.playerId }
                : action.type === "toggle_hold"
                  ? {
                        type: "toggle_hold" as const,
                        playerId: ctx.playerId,
                        diceIndex: action.data.diceIndex,
                    }
                  : action.type === "score"
                    ? {
                          type: "score" as const,
                          playerId: ctx.playerId,
                          category: action.data.category,
                      }
                    : action.type === "claim"
                      ? {
                            type: "claim" as const,
                            playerId: ctx.playerId,
                            category: action.data.category,
                            claimedDice: action.data.claimedDice,
                        }
                      : action.type === "accept_claim"
                        ? {
                              type: "accept_claim" as const,
                              playerId: ctx.playerId,
                          }
                        : {
                              type: "challenge_claim" as const,
                              playerId: ctx.playerId,
                          };

        const result = processAction(state, engineAction, rollFn);

        if (result.type === "error") {
            return { ok: false, error: result.message };
        }

        if (result.type === "game_over") {
            return {
                ok: true,
                state,
                effects: [result],
                gameOver: {
                    winners: result.winners,
                    finalScores: result.finalScores,
                },
            };
        }

        if (
            state.mode === "lying" &&
            (result.type === "rolled" || result.type === "held_toggled")
        ) {
            return { ok: true, state };
        }

        return { ok: true, state, effects: [result] };
    },
    publicView: (state): YahtzeeTableView | null => getYahtzeeTableView(state),
    toDisplayGame: (pub) => (pub ? { type: "yahtzee", view: pub } : null),
    playerView: (state, playerId, pub): YahtzeePlayerView =>
        getPlayerView(state, playerId, pub),
    onPlayerLeave: (state, playerId) => {
        const result = removeYahtzeePlayer(state, playerId);
        if (result?.type === "game_over") {
            return {
                ok: true,
                state,
                gameOver: {
                    winners: result.winners,
                    finalScores: result.finalScores,
                },
            };
        }
        return state;
    },
    onEnd: (state) => {
        const result = endGameByHost(state);
        if (result.type === "game_over") {
            return {
                ok: true,
                state,
                gameOver: {
                    winners: result.winners,
                    finalScores: result.finalScores,
                },
            };
        }
        return state;
    },
    botAction: (view, ctx) => {
        if (view.phase === "game_over") {
            return null;
        }

        const { difficulty, tuning, rng } = ctx;
        const threshold = getScoreThreshold(difficulty);

        if (view.mode === "lying") {
            if (
                view.phase === "awaiting_response" &&
                view.canAcceptClaim &&
                view.canChallengeClaim &&
                view.pendingClaim
            ) {
                const challenge = lyingChallengeDecision(
                    view.pendingClaim.claimedPoints,
                    view.pendingClaim.category,
                    difficulty,
                    tuning,
                    rng,
                );
                return challenge
                    ? { type: "challenge_claim", data: {} }
                    : { type: "accept_claim", data: {} };
            }

            if (!view.isMyTurn) {
                return null;
            }

            if (view.phase === "pre_roll" || view.rollsLeft === 3) {
                return { type: "roll", data: {} };
            }

            if (!view.canClaim) {
                return null;
            }

            const me = view.players.find((p) => p.id === view.myId);
            const openCategories = SCORING_CATEGORIES.filter(
                (cat) => me?.scorecard[cat] === undefined,
            );
            if (openCategories.length === 0) {
                return null;
            }

            const scored = openCategories.map((cat) => ({
                cat,
                score: calculateScore(view.dice, cat),
            }));
            const bestScore = Math.max(...scored.map((entry) => entry.score));
            const honestCategory = chooseRankedOption(
                [...scored]
                    .sort((a, b) => b.score - a.score)
                    .map((entry) => entry.cat),
                rng,
                tuning,
            );

            if (view.rollsLeft > 0 && bestScore < threshold) {
                const desired = getDesiredHolds(
                    view,
                    difficulty,
                    tuning,
                    rng,
                    openCategories,
                );
                const rollStep = getNextHoldOrRollAction(view, desired);
                if (rollStep) {
                    return rollStep;
                }
            }

            const bluffProbability = Math.min(
                0.9,
                tuning.bluffRate * (bestScore < 15 ? 1.25 : 0.5),
            );
            if (rng.next() >= bluffProbability) {
                return {
                    type: "claim",
                    data: {
                        category: honestCategory,
                        claimedDice: [...view.dice] as RolledDice,
                    },
                };
            }

            let bluffCategory: ScoringCategory;
            let bluffDice: RolledDice;
            if (difficulty === "easy") {
                bluffCategory = rng.pick(openCategories);
                bluffDice = buildBluffDice(bluffCategory, view.dice, rng);
            } else {
                const bluffOptions = openCategories.map((cat) => {
                    const diceForCat = buildBluffDice(cat, view.dice, rng);
                    return {
                        cat,
                        diceForCat,
                        points: calculateScore(diceForCat, cat),
                    };
                });
                const rankedBluffs = [...bluffOptions].sort(
                    (a, b) => b.points - a.points,
                );
                let chosen = rankedBluffs[0]!;
                if (difficulty === "medium") {
                    const picked =
                        rankedBluffs.length > 1 &&
                        shouldMakeMistake(rng, tuning)
                            ? rankedBluffs[rng.int(1, rankedBluffs.length - 1)]!
                            : rankedBluffs[0]!;
                    chosen = picked;
                } else {
                    const ambitious = rankedBluffs.filter(
                        (option) =>
                            option.points >=
                            Math.max(
                                0,
                                rankedBluffs[0]!.points * tuning.aggression,
                            ),
                    );
                    chosen = chooseRankedOption(ambitious, rng, tuning);
                }
                bluffCategory = chosen.cat;
                bluffDice = chosen.diceForCat;
            }
            return {
                type: "claim",
                data: {
                    category: bluffCategory,
                    claimedDice: bluffDice,
                },
            };
        }

        if (!view.isMyTurn) {
            return null;
        }

        if (view.phase === "pre_roll" || view.rollsLeft === 3) {
            return { type: "roll", data: {} };
        }

        if (!view.canScore || !view.potentialScores) {
            return null;
        }

        const openEntries = Object.entries(view.potentialScores).filter(
            (entry): entry is [ScoringCategory, number] =>
                entry[1] !== undefined,
        );
        if (openEntries.length === 0) {
            return null;
        }

        const bestScore = Math.max(...openEntries.map(([, score]) => score));
        const me = view.players.find((p) => p.id === view.myId);
        const upperTotal = me?.upperTotal ?? 0;
        let rankedCategories: ScoringCategory[];
        if (difficulty === "hard") {
            rankedCategories = openEntries
                .map(([cat, score]) => ({
                    cat,
                    value: hardCategoryValue(cat, score, upperTotal),
                    score,
                }))
                .sort((a, b) => b.value - a.value || b.score - a.score)
                .map((entry) => entry.cat);
        } else {
            rankedCategories = [...openEntries]
                .sort((a, b) => b[1] - a[1])
                .map(([cat]) => cat);
        }
        const chosenCategory = chooseRankedOption(
            rankedCategories,
            rng,
            tuning,
        );

        if (view.rollsLeft > 0 && bestScore < threshold) {
            const desired = getDesiredHolds(
                view,
                difficulty,
                tuning,
                rng,
                openEntries.map(([cat]) => cat),
            );
            const rollStep = getNextHoldOrRollAction(view, desired);
            if (rollStep) {
                return rollStep;
            }
        }

        return {
            type: "score",
            data: { category: chosenCategory },
        };
    },
});

export const yahtzeeRegistration = {
    gameTypes: ["yahtzee", "lying_yahtzee"] as const,
    create: yahtzeeModule.createAdapter,
};
