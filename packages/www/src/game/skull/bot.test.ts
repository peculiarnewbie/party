import { describe, expect, it } from "vitest";
import { simulateBotGame } from "~/game/shared/define-game";
import type { BotDifficulty } from "~/game/shared/bot-profile";
import { skullModule } from "./adapter";

const DIFFICULTIES: BotDifficulty[] = ["easy", "medium", "hard"];

function makePlayers(count: number, botDifficulty?: BotDifficulty) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
        botDifficulty,
    }));
}

describe("skull bot simulation", () => {
    it("completes 20 seeded full games across 3 to 6 players without getting stuck", () => {
        for (let seed = 1; seed <= 20; seed++) {
            const playerCount = 3 + ((seed - 1) % 4);
            const players = makePlayers(playerCount);
            const result = simulateBotGame(skullModule, players, {
                seed,
                maxSteps: 1500,
            });

            expect(result.finished).toBe(true);
            expect(result.state.phase).toBe("game_over");
            expect(result.state.winnerId).not.toBeNull();
            expect(result.steps).toBeGreaterThan(0);
            expect(result.steps).toBeLessThan(1500);
        }
    });

    it("completes easy, medium, and hard games without rejected actions", () => {
        for (const difficulty of DIFFICULTIES) {
            for (let seed = 1; seed <= 8; seed++) {
                const playerCount = 3 + ((seed - 1) % 4);
                const result = simulateBotGame(
                    skullModule,
                    makePlayers(playerCount, difficulty),
                    {
                        seed: 4100 + seed,
                        maxSteps: 1500,
                    },
                );
                expect(result.finished).toBe(true);
                expect(result.state.phase).toBe("game_over");
                expect(result.state.winnerId).not.toBeNull();
            }
        }
    });

    it("is deterministic for the same seed", () => {
        const players = makePlayers(4);
        const first = simulateBotGame(skullModule, players, { seed: 42 });
        const second = simulateBotGame(skullModule, players, { seed: 42 });

        expect(first.steps).toBe(second.steps);
        expect(first.state).toEqual(second.state);
    });

    it("is deterministic for each difficulty", () => {
        for (const difficulty of DIFFICULTIES) {
            const players = makePlayers(4, difficulty);
            const first = simulateBotGame(skullModule, players, {
                seed: 555,
                maxSteps: 1500,
            });
            const second = simulateBotGame(skullModule, players, {
                seed: 555,
                maxSteps: 1500,
            });
            expect(first.steps).toBe(second.steps);
            expect(first.state).toEqual(second.state);
        }
    });

    it("noisy easy bots take more rounds and steps than safe medium bots", () => {
        const meanStats = (difficulty: BotDifficulty) => {
            let steps = 0;
            let rounds = 0;
            const games = 10;
            for (let seed = 1; seed <= games; seed++) {
                const result = simulateBotGame(
                    skullModule,
                    makePlayers(4, difficulty),
                    {
                        seed: 8000 + seed,
                        maxSteps: 1500,
                    },
                );
                expect(result.finished).toBe(true);
                steps += result.steps;
                rounds += result.state.roundNumber;
            }
            return { meanSteps: steps / games, meanRounds: rounds / games };
        };

        const easy = meanStats("easy");
        const hard = meanStats("hard");
        const medium = meanStats("medium");
        expect(easy.meanSteps).toBeGreaterThan(medium.meanSteps);
        expect(easy.meanSteps).toBeGreaterThan(hard.meanSteps);
        expect(easy.meanRounds).toBeGreaterThan(medium.meanRounds);
        expect(medium.meanRounds).toBeLessThan(hard.meanRounds);
    });
});
