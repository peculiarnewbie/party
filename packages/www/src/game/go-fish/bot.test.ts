import { describe, expect, it } from "vitest";

import type { Card, Rank } from "~/assets/card-deck/types";
import { resolveBotProfile, type BotDifficulty } from "~/game/shared/bot-profile";
import { simulateBotGame } from "~/game/shared/define-game";
import { createSeededRng } from "~/game/shared/rng";
import { goFishModule } from "./adapter";
import type { GoFishPlayerView } from "./schemas";

function makePlayers(count: number, botDifficulty: BotDifficulty) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
        botDifficulty,
    }));
}

function card(rank: Rank): Card {
    return { suit: "spade", rank };
}

function makeGoFishView(overrides: Partial<GoFishPlayerView>): GoFishPlayerView {
    return {
        myHand: [card(1), card(1), card(1), card(7), card(13)],
        drawPileCount: 20,
        currentPlayerId: "bot-1",
        turnPhase: "awaiting_ask",
        players: [
            { id: "bot-1", name: "Bot 1", cardCount: 5, books: [] },
            { id: "bot-2", name: "Bot 2", cardCount: 6, books: [] },
            { id: "bot-3", name: "Bot 3", cardCount: 6, books: [] },
        ],
        lastAction: null,
        lastResult: null,
        gameOver: false,
        winner: null,
        ...overrides,
    };
}

function goFishBotAction(view: GoFishPlayerView, difficulty: BotDifficulty, seed: number) {
    const profile = resolveBotProfile(difficulty);
    return goFishModule.spec.botAction!(view, {
        playerId: "bot-1",
        gameType: "go_fish",
        isHost: false,
        rng: createSeededRng(seed),
        difficulty: profile.difficulty,
        tuning: profile.tuning,
    });
}

describe("goFishModule bots", () => {
    it("completes 20 seeded full games across 2 to 6 players", () => {
        for (let i = 0; i < 20; i++) {
            const playerCount = 2 + (i % 5);
            const seed = 2000 + i;
            const result = simulateBotGame(
                goFishModule,
                makePlayers(playerCount, "medium"),
                { seed, maxSteps: 2000 },
            );

            expect(result.finished).toBe(true);
            expect(result.state.gameOver).toBe(true);
            expect(result.state.winner).not.toBeNull();
            expect(result.state.winner!.length).toBeGreaterThan(0);
            expect(result.gameOver).toEqual({ winners: result.state.winner });
            expect(result.steps).toBeGreaterThan(0);

            const totalBooks = result.state.players.reduce(
                (sum, player) => sum + player.books.length,
                0,
            );
            expect(totalBooks).toBe(13);
        }
    });

    it("is deterministic for a given seed", () => {
        const players = makePlayers(4, "medium");
        const first = simulateBotGame(goFishModule, players, {
            seed: 5150,
            maxSteps: 2000,
        });
        const second = simulateBotGame(goFishModule, players, {
            seed: 5150,
            maxSteps: 2000,
        });

        expect(first.steps).toBe(second.steps);
        expect(first.state).toEqual(second.state);
    });
});

describe("goFishModule bot difficulty", () => {
    it("completes full games at easy, medium, and hard", () => {
        for (const botDifficulty of ["easy", "medium", "hard"] as const) {
            const result = simulateBotGame(
                goFishModule,
                makePlayers(4, botDifficulty),
                { seed: 4242, maxSteps: 2000 },
            );
            expect(result.finished).toBe(true);
            expect(result.state.gameOver).toBe(true);
            expect(result.state.winner).not.toBeNull();
            expect(result.steps).toBeGreaterThan(0);
        }
    });

    it("is deterministic per difficulty", () => {
        for (const botDifficulty of ["easy", "medium", "hard"] as const) {
            const players = makePlayers(4, botDifficulty);
            const first = simulateBotGame(goFishModule, players, {
                seed: 31337,
                maxSteps: 2000,
            });
            const second = simulateBotGame(goFishModule, players, {
                seed: 31337,
                maxSteps: 2000,
            });
            expect(first.steps).toBe(second.steps);
            expect(first.state).toEqual(second.state);
        }
    });

    it("hard always requests the three-of-a-kind while easy picks randomly", () => {
        const view = makeGoFishView({});
        let hardAces = 0;
        let easyAces = 0;
        let mediumAces = 0;
        const trials = 300;
        const askedRank = (difficulty: BotDifficulty, seed: number): Rank | undefined => {
            const action = goFishBotAction(view, difficulty, seed);
            return action?.type === "ask" ? action.data.rank : undefined;
        };
        for (let seed = 1; seed <= trials; seed++) {
            if (askedRank("hard", seed) === 1) {
                hardAces += 1;
            }
            if (askedRank("medium", seed) === 1) {
                mediumAces += 1;
            }
            if (askedRank("easy", seed) === 1) {
                easyAces += 1;
            }
        }
        expect(hardAces).toBeGreaterThanOrEqual(trials * 0.95);
        expect(mediumAces).toBeGreaterThanOrEqual(trials * 0.75);
        expect(mediumAces).toBeLessThan(hardAces);
        expect(easyAces).toBeGreaterThan(0);
        expect(easyAces).toBeLessThan(trials * 0.6);
    });

    it("hard uses the last exchange to target the player who just received cards", () => {
        const view = makeGoFishView({
            myHand: [card(7), card(7), card(2), card(2)],
            players: [
                { id: "bot-1", name: "Bot 1", cardCount: 4, books: [] },
                { id: "bot-2", name: "Bot 2", cardCount: 7, books: [] },
                { id: "bot-3", name: "Bot 3", cardCount: 3, books: [] },
            ],
            lastAction: {
                type: "ask",
                askerId: "bot-3",
                targetId: "bot-2",
                rank: 2 as Rank,
            },
            lastResult: {
                type: "cards_given",
                fromId: "bot-2",
                toId: "bot-3",
                rank: 2 as Rank,
                count: 2,
                bookMade: false,
            },
        });
        let hardBot3 = 0;
        let mediumBot2 = 0;
        const trials = 200;
        for (let seed = 1; seed <= trials; seed++) {
            const hardAction = goFishBotAction(view, "hard", seed);
            if (hardAction?.type === "ask" && hardAction.data.targetId === "bot-3" && hardAction.data.rank === 2) {
                hardBot3 += 1;
            }
            const mediumAction = goFishBotAction(view, "medium", seed);
            if (mediumAction?.type === "ask" && mediumAction.data.targetId === "bot-2") {
                mediumBot2 += 1;
            }
        }
        expect(hardBot3).toBeGreaterThanOrEqual(trials * 0.95);
        expect(mediumBot2).toBeGreaterThan(trials * 0.6);
    });

    it("never targets a player with zero cards at any difficulty when others hold cards", () => {
        const view = makeGoFishView({
            players: [
                { id: "bot-1", name: "Bot 1", cardCount: 5, books: [] },
                { id: "bot-2", name: "Bot 2", cardCount: 0, books: [] },
                { id: "bot-3", name: "Bot 3", cardCount: 4, books: [] },
            ],
        });
        for (const difficulty of ["easy", "medium", "hard"] as const) {
            for (let seed = 1; seed <= 100; seed++) {
                const action = goFishBotAction(view, difficulty, seed);
                const targetId = action?.type === "ask" ? action.data.targetId : undefined;
                expect(targetId).not.toBe("bot-2");
            }
        }
    });
});
