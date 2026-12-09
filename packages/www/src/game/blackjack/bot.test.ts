import { describe, expect, it } from "vitest";

import type { Card, Rank } from "~/assets/card-deck/types";
import { resolveBotProfile, type BotDifficulty } from "~/game/shared/bot-profile";
import { simulateBotGame } from "~/game/shared/define-game";
import { createSeededRng } from "~/game/shared/rng";
import { blackjackModule } from "./adapter";
import type { BlackjackPlayerView } from "./views";

function makePlayers(count: number, botDifficulty: BotDifficulty) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
        botDifficulty,
    }));
}

function card(suit: Card["suit"], rank: Rank): Card {
    return { suit, rank };
}

function makeBlackjackView(overrides: Partial<BlackjackPlayerView>): BlackjackPlayerView {
    return {
        phase: "playing",
        roundNumber: 1,
        myId: "bot-1",
        dealer: {
            cards: [card("spade", 10), "hidden"],
            value: null,
            upCardValue: 10,
            busted: false,
        },
        players: [
            {
                id: "bot-1",
                name: "Bot 1",
                chips: 1000,
                hands: [
                    {
                        cards: [card("spade", 10), card("heart", 7)],
                        bet: 20,
                        doubled: false,
                        stood: false,
                        busted: false,
                        isBlackjack: false,
                        value: 17,
                        soft: false,
                    },
                ],
                currentHandIndex: 0,
                done: false,
                bet: 20,
                insuranceBet: 0,
                insuranceDecided: false,
            },
        ],
        currentPlayerIndex: 0,
        results: null,
        shoeCount: 100,
        canHit: true,
        canStand: true,
        canDouble: false,
        canSplit: false,
        isMyTurn: true,
        needsBet: false,
        needsInsurance: false,
        ...overrides,
    };
}

function blackjackBotAction(view: BlackjackPlayerView, difficulty: BotDifficulty, seed: number) {
    const profile = resolveBotProfile(difficulty);
    return blackjackModule.spec.botAction!(view, {
        playerId: "bot-1",
        gameType: "blackjack",
        isHost: false,
        rng: createSeededRng(seed),
        difficulty: profile.difficulty,
        tuning: profile.tuning,
    });
}

describe("blackjack bot simulation", () => {
    it("plays 20 seeded multi-round games across 2-5 players cleanly", () => {
        for (let seed = 1; seed <= 20; seed++) {
            const playerCount = 2 + ((seed - 1) % 4);
            const result = simulateBotGame(
                blackjackModule,
                makePlayers(playerCount, "medium"),
                {
                    seed,
                    maxSteps: 120,
                },
            );

            expect(result.steps).toBeGreaterThan(0);
            expect(result.state.roundNumber).toBeGreaterThan(1);
            expect(
                result.effects.some((effect) => effect.type === "new_round"),
            ).toBe(true);
            for (const player of result.state.players) {
                expect(player.chips).toBeGreaterThanOrEqual(0);
            }
        }
    });

    it("is deterministic for a given seed", () => {
        const players = makePlayers(4, "medium");
        const first = simulateBotGame(blackjackModule, players, {
            seed: 42,
            maxSteps: 120,
        });
        const second = simulateBotGame(blackjackModule, players, {
            seed: 42,
            maxSteps: 120,
        });

        expect(first.steps).toBe(second.steps);
        expect(first.state).toEqual(second.state);
        expect(first.effects).toEqual(second.effects);
    });
});

describe("blackjack bot difficulty", () => {
    it("plays multi-round games at easy, medium, and hard without rejected actions", () => {
        for (const botDifficulty of ["easy", "medium", "hard"] as const) {
            const result = simulateBotGame(
                blackjackModule,
                makePlayers(4, botDifficulty),
                { seed: 11, maxSteps: 120 },
            );
            expect(result.steps).toBeGreaterThan(0);
            expect(result.state.roundNumber).toBeGreaterThan(1);
            for (const player of result.state.players) {
                expect(player.chips).toBeGreaterThanOrEqual(0);
            }
        }
    });

    it("is deterministic per difficulty", () => {
        for (const botDifficulty of ["easy", "medium", "hard"] as const) {
            const players = makePlayers(4, botDifficulty);
            const first = simulateBotGame(blackjackModule, players, {
                seed: 7,
                maxSteps: 120,
            });
            const second = simulateBotGame(blackjackModule, players, {
                seed: 7,
                maxSteps: 120,
            });
            expect(first.steps).toBe(second.steps);
            expect(first.state).toEqual(second.state);
        }
    });

    it("hits on 17 at easy but never at hard", () => {
        const view = makeBlackjackView({});
        let easyHits = 0;
        let mediumHits = 0;
        let hardHits = 0;
        const trials = 300;
        for (let seed = 1; seed <= trials; seed++) {
            if (blackjackBotAction(view, "easy", seed)?.type === "hit") {
                easyHits += 1;
            }
            if (blackjackBotAction(view, "medium", seed)?.type === "hit") {
                mediumHits += 1;
            }
            if (blackjackBotAction(view, "hard", seed)?.type === "hit") {
                hardHits += 1;
            }
        }
        expect(hardHits).toBe(0);
        expect(easyHits).toBeGreaterThan(trials * 0.25);
        expect(mediumHits).toBeGreaterThan(0);
        expect(mediumHits).toBeLessThan(easyHits);
    });

    it("doubles 11 against a 9 at hard but rarely at easy", () => {
        const view = makeBlackjackView({
            players: [
                {
                    id: "bot-1",
                    name: "Bot 1",
                    chips: 1000,
                    hands: [
                        {
                            cards: [card("spade", 5), card("heart", 6)],
                            bet: 20,
                            doubled: false,
                            stood: false,
                            busted: false,
                            isBlackjack: false,
                            value: 11,
                            soft: false,
                        },
                    ],
                    currentHandIndex: 0,
                    done: false,
                    bet: 20,
                    insuranceBet: 0,
                    insuranceDecided: false,
                },
            ],
            dealer: {
                cards: [card("club", 9), "hidden"],
                value: null,
                upCardValue: 9,
                busted: false,
            },
            canDouble: true,
        });
        let hardDoubles = 0;
        let easyDoubles = 0;
        const trials = 300;
        for (let seed = 1; seed <= trials; seed++) {
            if (blackjackBotAction(view, "hard", seed)?.type === "double") {
                hardDoubles += 1;
            }
            if (blackjackBotAction(view, "easy", seed)?.type === "double") {
                easyDoubles += 1;
            }
        }
        expect(hardDoubles).toBe(trials);
        expect(easyDoubles).toBeLessThan(trials * 0.5);
    });

    it("never takes insurance at hard and only sometimes at easy", () => {
        const view = makeBlackjackView({
            phase: "insurance",
            needsInsurance: true,
            isMyTurn: false,
            canHit: false,
            canStand: false,
        });
        let easyAccepts = 0;
        let hardAccepts = 0;
        const trials = 300;
        for (let seed = 1; seed <= trials; seed++) {
            const easyAction = blackjackBotAction(view, "easy", seed);
            if (easyAction?.type === "insurance" && easyAction.data.accept) {
                easyAccepts += 1;
            }
            const hardAction = blackjackBotAction(view, "hard", seed);
            if (hardAction?.type === "insurance" && hardAction.data.accept) {
                hardAccepts += 1;
            }
        }
        expect(hardAccepts).toBe(0);
        expect(easyAccepts).toBeGreaterThan(trials * 0.2);
        expect(easyAccepts).toBeLessThan(trials);
    });
});
