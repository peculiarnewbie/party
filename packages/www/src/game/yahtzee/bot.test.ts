import { describe, expect, it } from "vitest";

import { simulateBotGame } from "~/game/shared/define-game";
import { yahtzeeModule } from "./adapter";
import { getFilledCount } from "./engine";

function makePlayers(count: number) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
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
});
