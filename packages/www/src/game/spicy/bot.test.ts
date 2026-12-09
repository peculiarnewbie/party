import { describe, expect, it } from "vitest";
import { simulateBotGame } from "~/game/shared/define-game";
import type { BotDifficulty } from "~/game/shared/bot-profile";
import { spicyModule } from "./adapter";

const DIFFICULTIES: BotDifficulty[] = ["easy", "medium", "hard"];

function makePlayers(count: number, botDifficulty?: BotDifficulty) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
        botDifficulty,
    }));
}

describe("spicy bot simulation", () => {
    it("completes 20 seeded full games across 3 to 6 players without getting stuck", () => {
        for (let seed = 1; seed <= 20; seed++) {
            const playerCount = 3 + ((seed - 1) % 4);
            const players = makePlayers(playerCount);
            const result = simulateBotGame(spicyModule, players, {
                seed,
                maxSteps: 1000,
            });

            expect(result.finished).toBe(true);
            expect(result.state.phase).toBe("game_over");
            expect(result.state.winners).not.toBeNull();
            expect(result.state.finalScores).toHaveLength(playerCount);
            expect(result.steps).toBeGreaterThan(0);
            expect(result.steps).toBeLessThan(1000);
        }
    });

    it("completes easy, medium, and hard games without rejected actions", () => {
        for (const difficulty of DIFFICULTIES) {
            for (let seed = 1; seed <= 8; seed++) {
                const playerCount = 3 + ((seed - 1) % 4);
                const result = simulateBotGame(
                    spicyModule,
                    makePlayers(playerCount, difficulty),
                    {
                        seed: 5100 + seed,
                        maxSteps: 1000,
                    },
                );
                expect(result.finished).toBe(true);
                expect(result.state.phase).toBe("game_over");
                expect(result.state.finalScores).toHaveLength(playerCount);
            }
        }
    });

    it("is deterministic for the same seed", () => {
        const players = makePlayers(4);
        const first = simulateBotGame(spicyModule, players, { seed: 42 });
        const second = simulateBotGame(spicyModule, players, { seed: 42 });

        expect(first.steps).toBe(second.steps);
        expect(first.state).toEqual(second.state);
    });

    it("is deterministic for each difficulty", () => {
        for (const difficulty of DIFFICULTIES) {
            const players = makePlayers(4, difficulty);
            const first = simulateBotGame(spicyModule, players, {
                seed: 606,
                maxSteps: 1000,
            });
            const second = simulateBotGame(spicyModule, players, {
                seed: 606,
                maxSteps: 1000,
            });
            expect(first.steps).toBe(second.steps);
            expect(first.state).toEqual(second.state);
        }
    });

    it("clean hard play finishes in fewer steps than noisy easy and medium play", () => {
        const meanSteps = (difficulty: BotDifficulty): number => {
            let total = 0;
            const games = 10;
            for (let seed = 1; seed <= games; seed++) {
                const result = simulateBotGame(
                    spicyModule,
                    makePlayers(4, difficulty),
                    {
                        seed: 9000 + seed,
                        maxSteps: 1000,
                    },
                );
                expect(result.finished).toBe(true);
                total += result.steps;
            }
            return total / games;
        };

        const hard = meanSteps("hard");
        expect(hard).toBeLessThan(meanSteps("easy"));
        expect(hard).toBeLessThan(meanSteps("medium"));
    });
});
