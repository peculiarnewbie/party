import { describe, expect, it } from "vitest";

import { simulateBotGame } from "~/game/shared/define-game";
import { quizModule } from "./adapter";

function makePlayers(count: number) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
    }));
}

describe("quiz bot simulation", () => {
    it("has all bots submit valid answers across 20 seeded runs", () => {
        for (let seed = 1; seed <= 20; seed++) {
            const playerCount = 2 + ((seed - 1) % 5);
            const players = makePlayers(playerCount);
            const result = simulateBotGame(quizModule, players, {
                seed,
                maxSteps: 50,
            });

            expect(result.finished).toBe(true);
            expect(result.steps).toBe(playerCount);
            for (const player of players) {
                expect(["a", "b", "c"]).toContain(
                    result.state.answers[player.id],
                );
            }
        }
    });

    it("is deterministic for a given seed", () => {
        const players = makePlayers(4);
        const first = simulateBotGame(quizModule, players, {
            seed: 42,
            maxSteps: 50,
        });
        const second = simulateBotGame(quizModule, players, {
            seed: 42,
            maxSteps: 50,
        });

        expect(first.steps).toBe(second.steps);
        expect(first.state).toEqual(second.state);
    });
});
