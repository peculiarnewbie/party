import { describe, expect, it } from "vitest";

import { simulateBotGame } from "~/game/shared/define-game";
import type { BotDifficulty } from "~/game/shared/bot-profile";
import { yahtzeeModule } from "./adapter";
import { getFilledCount, getTotalScore } from "./engine";

const DIFFICULTIES: BotDifficulty[] = ["easy", "medium", "hard"];

function makePlayers(count: number, botDifficulty?: BotDifficulty) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
        botDifficulty,
    }));
}

describe("yahtzeeModule bots", () => {
    it("completes 15 seeded full standard yahtzee games across 2 to 6 players", () => {
        for (let i = 0; i < 15; i++) {
            const playerCount = 2 + (i % 5);
            const seed = 3000 + i;
            const result = simulateBotGame(
                yahtzeeModule,
                makePlayers(playerCount),
                {
                    seed,
                    maxSteps: 2000,
                    gameType: "yahtzee",
                },
            );

            expect(result.finished).toBe(true);
            expect(result.state.mode).toBe("standard");
            expect(result.state.phase).toBe("game_over");
            expect(result.state.winners).not.toBeNull();
            expect(result.state.winners!.length).toBeGreaterThan(0);
            expect(result.gameOver).toBeDefined();
            expect(result.steps).toBeGreaterThan(0);

            for (const player of result.state.players) {
                expect(getFilledCount(player)).toBe(13);
            }
        }
    });

    it("completes 15 seeded full lying yahtzee games with 2 players", () => {
        for (let i = 0; i < 15; i++) {
            const seed = 4000 + i;
            const result = simulateBotGame(yahtzeeModule, makePlayers(2), {
                seed,
                maxSteps: 1000,
                gameType: "lying_yahtzee",
            });

            expect(result.finished).toBe(true);
            expect(result.state.mode).toBe("lying");
            expect(result.state.phase).toBe("game_over");
            expect(result.state.winners).not.toBeNull();
            expect(result.state.winners!.length).toBeGreaterThan(0);
            expect(result.gameOver).toBeDefined();
            expect(result.steps).toBeGreaterThan(0);

            for (const player of result.state.players) {
                expect(getFilledCount(player)).toBe(13);
            }
        }
    });

    it("completes easy, medium, and hard games in both modes", () => {
        for (const difficulty of DIFFICULTIES) {
            for (let seed = 1; seed <= 5; seed++) {
                const standard = simulateBotGame(
                    yahtzeeModule,
                    makePlayers(3, difficulty),
                    {
                        seed: 1100 + seed,
                        maxSteps: 2000,
                        gameType: "yahtzee",
                    },
                );
                expect(standard.finished).toBe(true);
                expect(standard.state.phase).toBe("game_over");
                for (const player of standard.state.players) {
                    expect(getFilledCount(player)).toBe(13);
                }

                const lying = simulateBotGame(
                    yahtzeeModule,
                    makePlayers(2, difficulty),
                    {
                        seed: 1200 + seed,
                        maxSteps: 1000,
                        gameType: "lying_yahtzee",
                    },
                );
                expect(lying.finished).toBe(true);
                expect(lying.state.phase).toBe("game_over");
                for (const player of lying.state.players) {
                    expect(getFilledCount(player)).toBe(13);
                }
            }
        }
    });

    it("is deterministic for a given seed in both modes", () => {
        const standardPlayers = makePlayers(4);
        const stdFirst = simulateBotGame(yahtzeeModule, standardPlayers, {
            seed: 7777,
            maxSteps: 2000,
            gameType: "yahtzee",
        });
        const stdSecond = simulateBotGame(yahtzeeModule, standardPlayers, {
            seed: 7777,
            maxSteps: 2000,
            gameType: "yahtzee",
        });

        expect(stdFirst.steps).toBe(stdSecond.steps);
        expect(stdFirst.state).toEqual(stdSecond.state);

        const lyingPlayers = makePlayers(2);
        const lyingFirst = simulateBotGame(yahtzeeModule, lyingPlayers, {
            seed: 8888,
            maxSteps: 1000,
            gameType: "lying_yahtzee",
        });
        const lyingSecond = simulateBotGame(yahtzeeModule, lyingPlayers, {
            seed: 8888,
            maxSteps: 1000,
            gameType: "lying_yahtzee",
        });

        expect(lyingFirst.steps).toBe(lyingSecond.steps);
        expect(lyingFirst.state).toEqual(lyingSecond.state);
    });

    it("is deterministic for each difficulty", () => {
        for (const difficulty of DIFFICULTIES) {
            const players = makePlayers(3, difficulty);
            const first = simulateBotGame(yahtzeeModule, players, {
                seed: 1234,
                maxSteps: 2000,
                gameType: "yahtzee",
            });
            const second = simulateBotGame(yahtzeeModule, players, {
                seed: 1234,
                maxSteps: 2000,
                gameType: "yahtzee",
            });
            expect(first.steps).toBe(second.steps);
            expect(first.state).toEqual(second.state);
        }
    });

    it("hard bots score higher than medium and easy bots on average", () => {
        const meanTotal = (difficulty: BotDifficulty): number => {
            let total = 0;
            let count = 0;
            for (let seed = 1; seed <= 10; seed++) {
                const result = simulateBotGame(
                    yahtzeeModule,
                    makePlayers(2, difficulty),
                    {
                        seed: 5000 + seed,
                        maxSteps: 2000,
                        gameType: "yahtzee",
                    },
                );
                expect(result.finished).toBe(true);
                for (const player of result.state.players) {
                    total += getTotalScore(player);
                    count += 1;
                }
            }
            return total / count;
        };

        const hard = meanTotal("hard");
        const medium = meanTotal("medium");
        const easy = meanTotal("easy");
        expect(hard).toBeGreaterThan(medium);
        expect(medium).toBeGreaterThan(easy);
    });

    it("hard lying bots bluff more ambitiously and are caught more often", () => {
        const caughtRate = (difficulty: BotDifficulty): number => {
            let claims = 0;
            let caught = 0;
            for (let seed = 1; seed <= 10; seed++) {
                const result = simulateBotGame(
                    yahtzeeModule,
                    makePlayers(2, difficulty),
                    {
                        seed: 5000 + seed,
                        maxSteps: 1000,
                        gameType: "lying_yahtzee",
                    },
                );
                expect(result.finished).toBe(true);
                for (const effect of result.effects) {
                    if (effect.type === "claim_resolved") {
                        claims += 1;
                        if (effect.outcome === "caught_lying") {
                            caught += 1;
                        }
                    }
                }
            }
            return claims > 0 ? caught / claims : 0;
        };

        expect(caughtRate("hard")).toBeGreaterThan(caughtRate("easy"));
    });
});
