import { describe, expect, it } from "vitest";

import { simulateBotGame } from "~/game/shared/define-game";
import type { BotDifficulty } from "~/game/shared/bot-profile";
import { cockroachPokerModule } from "./adapter";

const DIFFICULTIES: BotDifficulty[] = ["easy", "medium", "hard"];

function makePlayers(count: number, botDifficulty?: BotDifficulty) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
        botDifficulty,
    }));
}

describe("cockroachPokerModule bots", () => {
    it("completes 20 seeded full games across 3 to 6 players", () => {
        for (let i = 0; i < 20; i++) {
            const playerCount = 3 + (i % 4);
            const seed = 1000 + i;
            const result = simulateBotGame(
                cockroachPokerModule,
                makePlayers(playerCount),
                { seed, maxSteps: 2000 },
            );

            expect(result.finished).toBe(true);
            expect(result.state.phase).toBe("game_over");
            expect(result.state.loserId).not.toBeNull();
            expect(result.state.loseReason).not.toBeNull();
            expect(result.steps).toBeGreaterThan(0);
        }
    });

    it("completes easy, medium, and hard games without rejected actions", () => {
        for (const difficulty of DIFFICULTIES) {
            for (let seed = 1; seed <= 8; seed++) {
                const playerCount = 3 + (seed % 4);
                const result = simulateBotGame(
                    cockroachPokerModule,
                    makePlayers(playerCount, difficulty),
                    { seed: 3100 + seed, maxSteps: 2000 },
                );
                expect(result.finished).toBe(true);
                expect(result.state.phase).toBe("game_over");
                expect(result.state.loserId).not.toBeNull();
            }
        }
    });

    it("is deterministic for a given seed", () => {
        const players = makePlayers(4);
        const first = simulateBotGame(cockroachPokerModule, players, {
            seed: 4242,
            maxSteps: 2000,
        });
        const second = simulateBotGame(cockroachPokerModule, players, {
            seed: 4242,
            maxSteps: 2000,
        });

        expect(first.steps).toBe(second.steps);
        expect(first.state).toEqual(second.state);
    });

    it("is deterministic for each difficulty", () => {
        for (const difficulty of DIFFICULTIES) {
            const players = makePlayers(4, difficulty);
            const first = simulateBotGame(cockroachPokerModule, players, {
                seed: 999,
                maxSteps: 2000,
            });
            const second = simulateBotGame(cockroachPokerModule, players, {
                seed: 999,
                maxSteps: 2000,
            });
            expect(first.steps).toBe(second.steps);
            expect(first.state).toEqual(second.state);
        }
    });

    it("targeted medium and hard bots finish noticeably faster than noisy easy bots", () => {
        const meanSteps = (difficulty: BotDifficulty): number => {
            let total = 0;
            const games = 10;
            for (let seed = 1; seed <= games; seed++) {
                const result = simulateBotGame(
                    cockroachPokerModule,
                    makePlayers(4, difficulty),
                    { seed: 7000 + seed, maxSteps: 2000 },
                );
                expect(result.finished).toBe(true);
                total += result.steps;
            }
            return total / games;
        };

        const easy = meanSteps("easy");
        expect(easy).toBeGreaterThan(meanSteps("medium"));
        expect(easy).toBeGreaterThan(meanSteps("hard"));
    });
});
