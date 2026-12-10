import { describe, expect, it } from "vitest";

import type { Card, Rank } from "~/assets/card-deck/types";
import { resolveBotProfile, type BotDifficulty } from "~/game/shared/bot-profile";
import { simulateBotGame } from "~/game/shared/define-game";
import { createSeededRng } from "~/game/shared/rng";
import { pokerModule } from "./adapter";
import { POKER_STARTING_STACK } from "./engine";
import type { PokerPlayerView } from "./views";

function makePlayers(count: number, botDifficulty: BotDifficulty) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
        botDifficulty,
    }));
}

function makePokerView(overrides: Partial<PokerPlayerView>): PokerPlayerView {
    return {
        myHoleCards: [],
        myHoleCardCount: 2,
        myStack: 1000,
        myStatus: "active",
        isSpectator: false,
        legalActions: ["check", "bet", "fold", "all_in"],
        canShowHand: false,
        callAmount: 0,
        minBetOrRaise: 20,
        maxBet: 1000,
        players: [
            {
                id: "bot-1",
                name: "Bot 1",
                stack: 1000,
                status: "active",
                connected: true,
                committedThisStreet: 0,
                committedThisHand: 0,
                holeCardCount: 2,
                visibleHoleCards: [],
                isDealer: true,
                isSmallBlind: false,
                isBigBlind: false,
                isActing: true,
            },
        ],
        board: [],
        pots: [{ amount: 40, eligiblePlayerIds: ["bot-1"] }],
        actingPlayerId: "bot-1",
        street: "preflop",
        handNumber: 1,
        eventLog: [],
        spectators: [],
        endedByHost: false,
        winnerIds: null,
        ...overrides,
    };
}

function pokerBotAction(view: PokerPlayerView, difficulty: BotDifficulty, seed: number) {
    const profile = resolveBotProfile(difficulty);
    return pokerModule.spec.botAction!(view, {
        playerId: "bot-1",
        gameType: "poker",
        isHost: false,
        rng: createSeededRng(seed),
        difficulty: profile.difficulty,
        tuning: profile.tuning,
    });
}

describe("poker bot simulation", () => {
    it("runs 10 seeded multi-hand standard poker games across 2-6 players without stalls", () => {
        for (let seed = 1; seed <= 10; seed++) {
            const playerCount = 2 + ((seed - 1) % 5);
            const result = simulateBotGame(
                pokerModule,
                makePlayers(playerCount, "medium"),
                {
                    seed,
                    maxSteps: 150,
                    gameType: "poker",
                },
            );

            expect(result.steps).toBeGreaterThan(0);
            expect(
                result.steps === 150 ||
                    result.state.street === "tournament_over",
            ).toBe(true);
            expect(
                result.state.handNumber >= 2 ||
                    result.state.street === "tournament_over",
            ).toBe(true);

            const totalChips = result.state.players.reduce(
                (sum, player) => sum + player.stack + player.committedThisHand,
                0,
            );
            expect(totalChips).toBe(playerCount * POKER_STARTING_STACK);
        }
    });

    it("runs 10 seeded multi-hand backwards poker games across 2-6 players without stalls", () => {
        for (let seed = 1; seed <= 10; seed++) {
            const playerCount = 2 + ((seed - 1) % 5);
            const result = simulateBotGame(
                pokerModule,
                makePlayers(playerCount, "medium"),
                {
                    seed,
                    maxSteps: 150,
                    gameType: "backwards_poker",
                },
            );

            expect(result.steps).toBeGreaterThan(0);
            expect(
                result.steps === 150 ||
                    result.state.street === "tournament_over",
            ).toBe(true);
            expect(
                result.state.handNumber >= 2 ||
                    result.state.street === "tournament_over",
            ).toBe(true);

            const totalChips = result.state.players.reduce(
                (sum, player) => sum + player.stack + player.committedThisHand,
                0,
            );
            expect(totalChips).toBe(playerCount * POKER_STARTING_STACK);
        }
    });

    it("is deterministic for a given seed in both variants", () => {
        const players = makePlayers(4, "medium");
        for (const gameType of ["poker", "backwards_poker"] as const) {
            const first = simulateBotGame(pokerModule, players, {
                seed: 42,
                maxSteps: 150,
                gameType,
            });
            const second = simulateBotGame(pokerModule, players, {
                seed: 42,
                maxSteps: 150,
                gameType,
            });

            expect(first.steps).toBe(second.steps);
            expect(first.state.handNumber).toBe(second.state.handNumber);
            expect(first.state.street).toBe(second.state.street);
            expect(first.state.players.map((player) => player.stack)).toEqual(
                second.state.players.map((player) => player.stack),
            );
        }
    });
});

describe("poker bot difficulty", () => {
    it("runs simulations for easy, medium, and hard without rejected actions", () => {
        for (const botDifficulty of ["easy", "medium", "hard"] as const) {
            for (const gameType of ["poker", "backwards_poker"] as const) {
                const result = simulateBotGame(
                    pokerModule,
                    makePlayers(4, botDifficulty),
                    { seed: 7, maxSteps: 150, gameType },
                );
                expect(result.steps).toBeGreaterThan(0);
            }
        }
    });

    it("is deterministic per difficulty", () => {
        for (const botDifficulty of ["easy", "medium", "hard"] as const) {
            const players = makePlayers(4, botDifficulty);
            const first = simulateBotGame(pokerModule, players, {
                seed: 99,
                maxSteps: 150,
                gameType: "poker",
            });
            const second = simulateBotGame(pokerModule, players, {
                seed: 99,
                maxSteps: 150,
                gameType: "poker",
            });
            expect(first.steps).toBe(second.steps);
            expect(first.state.players.map((player) => player.stack)).toEqual(
                second.state.players.map((player) => player.stack),
            );
        }
    });

    it("value bets pocket aces more often at hard than at easy", () => {
        const view = makePokerView({
            myHoleCards: [
                { suit: "spade", rank: 1 as Rank },
                { suit: "heart", rank: 1 as Rank },
            ] satisfies Card[],
            legalActions: ["check", "bet", "fold", "all_in"],
        });
        expect(pokerBotAction(view, "hard", 3)?.data.type).not.toBe("check");
        let hardAggressive = 0;
        let easyAggressive = 0;
        const trials = 200;
        for (let seed = 1; seed <= trials; seed++) {
            const hardType = pokerBotAction(view, "hard", seed)?.data.type;
            const easyType = pokerBotAction(view, "easy", seed)?.data.type;
            if (hardType === "bet" || hardType === "all_in") {
                hardAggressive += 1;
            }
            if (easyType === "bet" || easyType === "all_in") {
                easyAggressive += 1;
            }
        }
        expect(hardAggressive).toBeGreaterThanOrEqual(trials * 0.95);
        expect(easyAggressive).toBeGreaterThan(0);
        expect(easyAggressive).toBeLessThan(trials * 0.9);
        expect(easyAggressive).toBeLessThan(hardAggressive);
    });

    it("folds a weak made hand against a large bet at hard but sometimes calls at easy", () => {
        const view = makePokerView({
            myHoleCards: [
                { suit: "spade", rank: 9 as Rank },
                { suit: "diamond", rank: 13 as Rank },
            ] satisfies Card[],
            board: [
                { suit: "heart", rank: 9 as Rank },
                { suit: "club", rank: 2 as Rank },
                { suit: "diamond", rank: 3 as Rank },
                { suit: "spade", rank: 5 as Rank },
                { suit: "heart", rank: 7 as Rank },
            ] satisfies Card[],
            legalActions: ["call", "fold", "raise", "all_in"],
            callAmount: 140,
            minBetOrRaise: 140,
            street: "river",
            pots: [{ amount: 60, eligiblePlayerIds: ["bot-1"] }],
        });
        let hardCalls = 0;
        let easyCalls = 0;
        let hardFolds = 0;
        const trials = 200;
        for (let seed = 1; seed <= trials; seed++) {
            const hardType = pokerBotAction(view, "hard", seed)?.data.type;
            const easyType = pokerBotAction(view, "easy", seed)?.data.type;
            if (hardType === "call") {
                hardCalls += 1;
            }
            if (hardType === "fold") {
                hardFolds += 1;
            }
            if (easyType === "call") {
                easyCalls += 1;
            }
        }
        expect(hardCalls).toBeLessThan(trials * 0.03);
        expect(hardFolds).toBeGreaterThanOrEqual(trials * 0.95);
        expect(easyCalls).toBeGreaterThan(trials * 0.08);
        expect(easyCalls).toBeLessThan(trials);
    });
});
