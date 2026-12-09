import { describe, expect, it } from "vitest";

import { simulateBotGame } from "~/game/shared/define-game";
import type { BotDifficulty } from "~/game/shared/bot-profile";
import { perudoModule } from "./adapter";

const DIFFICULTIES: BotDifficulty[] = ["easy", "medium", "hard"];

function makePlayers(count: number, botDifficulty?: BotDifficulty) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
        botDifficulty,
    }));
}

describe("perudo bot simulation", () => {
    it("completes 20 seeded games across 2-6 players cleanly", () => {
        for (let seed = 1; seed <= 20; seed++) {
            const playerCount = 2 + ((seed - 1) % 5);
            const result = simulateBotGame(
                perudoModule,
                makePlayers(playerCount),
                {
                    seed,
                    maxSteps: 5_000,
                },
            );

            expect(result.finished).toBe(true);
            expect(result.state.phase).toBe("game_over");
            expect(result.state.winners).not.toBeNull();
            expect(result.state.winners?.length).toBe(1);
            expect(result.gameOver).toBeDefined();
        }
    });

    it("completes easy, medium, and hard games without rejected actions", () => {
        for (const difficulty of DIFFICULTIES) {
            for (let seed = 1; seed <= 8; seed++) {
                const playerCount = 2 + (seed % 5);
                const result = simulateBotGame(
                    perudoModule,
                    makePlayers(playerCount, difficulty),
                    {
                        seed: 2100 + seed,
                        maxSteps: 5_000,
                    },
                );
                expect(result.finished).toBe(true);
                expect(result.state.phase).toBe("game_over");
                expect(result.state.winners?.length).toBe(1);
            }
        }
    });

    it("is deterministic for a given seed", () => {
        const players = makePlayers(4);
        const first = simulateBotGame(perudoModule, players, {
            seed: 42,
            maxSteps: 5_000,
        });
        const second = simulateBotGame(perudoModule, players, {
            seed: 42,
            maxSteps: 5_000,
        });

        expect(first.steps).toBe(second.steps);
        expect(first.state.winners).toEqual(second.state.winners);
        expect(first.state.roundNumber).toBe(second.state.roundNumber);
    });

    it("is deterministic for each difficulty", () => {
        for (const difficulty of DIFFICULTIES) {
            const players = makePlayers(4, difficulty);
            const first = simulateBotGame(perudoModule, players, {
                seed: 777,
                maxSteps: 5_000,
            });
            const second = simulateBotGame(perudoModule, players, {
                seed: 777,
                maxSteps: 5_000,
            });
            expect(first.steps).toBe(second.steps);
            expect(first.state).toEqual(second.state);
        }
    });

    it("hard bots resolve rounds in fewer steps than easy bots", () => {
        const meanSteps = (difficulty: BotDifficulty): number => {
            let total = 0;
            const games = 10;
            for (let seed = 1; seed <= games; seed++) {
                const result = simulateBotGame(
                    perudoModule,
                    makePlayers(4, difficulty),
                    {
                        seed: 6000 + seed,
                        maxSteps: 5_000,
                    },
                );
                expect(result.finished).toBe(true);
                total += result.steps;
            }
            return total / games;
        };

        expect(meanSteps("hard")).toBeLessThan(meanSteps("easy"));
        expect(meanSteps("hard")).toBeLessThan(meanSteps("medium"));
    });

    it("hard bots place fewer bids per game than noisy easy bots", () => {
        const meanBids = (difficulty: BotDifficulty): number => {
            let total = 0;
            const games = 10;
            for (let seed = 1; seed <= games; seed++) {
                const result = simulateBotGame(
                    perudoModule,
                    makePlayers(4, difficulty),
                    {
                        seed: 6000 + seed,
                        maxSteps: 5_000,
                    },
                );
                expect(result.finished).toBe(true);
                total += result.effects.filter(
                    (effect) => effect.type === "bid_placed",
                ).length;
            }
            return total / games;
        };

        expect(meanBids("hard")).toBeLessThan(meanBids("easy"));
    });
});
