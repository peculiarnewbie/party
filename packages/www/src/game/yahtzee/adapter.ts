import { Schema } from "effect";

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
):
    | { type: "toggle_hold"; data: { diceIndex: number } }
    | { type: "roll"; data: Record<string, never> }
    | null {
    const desired = computeDesiredHolds(view.dice);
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

function getChallengeProbability(claimedPoints: number, category: ScoringCategory): number {
    if (category === "yahtzee" && claimedPoints >= 50) return 0.65;
    if (claimedPoints >= 40) return 0.5;
    if (claimedPoints >= 30) return 0.42;
    if (claimedPoints >= 22) return 0.32;
    if (claimedPoints >= 15) return 0.22;
    return 0.12;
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

        if (view.mode === "lying") {
            if (
                view.phase === "awaiting_response" &&
                view.canAcceptClaim &&
                view.canChallengeClaim &&
                view.pendingClaim
            ) {
                const prob = getChallengeProbability(
                    view.pendingClaim.claimedPoints,
                    view.pendingClaim.category,
                );
                return ctx.rng.next() < prob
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

            let bestCategory = openCategories[0];
            let bestScore = calculateScore(view.dice, bestCategory);
            for (let i = 1; i < openCategories.length; i++) {
                const cat = openCategories[i];
                const score = calculateScore(view.dice, cat);
                if (score > bestScore) {
                    bestScore = score;
                    bestCategory = cat;
                }
            }

            if (view.rollsLeft > 0 && bestScore < 15) {
                const rollStep = getNextHoldOrRollAction(view);
                if (rollStep) {
                    return rollStep;
                }
            }

            const isHonest = ctx.rng.next() < 0.65;
            if (isHonest) {
                return {
                    type: "claim",
                    data: {
                        category: bestCategory,
                        claimedDice: [...view.dice] as RolledDice,
                    },
                };
            }

            const bluffCategory = ctx.rng.pick(openCategories);
            const bluffDice = buildBluffDice(bluffCategory, view.dice, ctx.rng);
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

        let [bestCategory, bestScore] = openEntries[0];
        for (let i = 1; i < openEntries.length; i++) {
            const [cat, score] = openEntries[i];
            if (score > bestScore) {
                bestCategory = cat;
                bestScore = score;
            }
        }

        if (view.rollsLeft > 0 && bestScore < 15) {
            const rollStep = getNextHoldOrRollAction(view);
            if (rollStep) {
                return rollStep;
            }
        }

        return {
            type: "score",
            data: { category: bestCategory },
        };
    },
});

export const yahtzeeRegistration = {
    gameTypes: ["yahtzee", "lying_yahtzee"] as const,
    create: yahtzeeModule.createAdapter,
};
