import { describe, expect, it } from "vitest";
import { simulateBotGame } from "~/game/shared/define-game";
import { cheeseThiefModule } from "./adapter";

function makePlayers(count: number) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
    }));
}

describe("cheese-thief bot simulation", () => {
    it("completes 15 seeded full games across 4 to 8 players without getting stuck", () => {
        for (let seed = 1; seed <= 15; seed++) {
            const playerCount = 4 + ((seed - 1) % 5);
            const players = makePlayers(playerCount);
            const result = simulateBotGame(cheeseThiefModule, players, {
                seed,
                maxSteps: 500,
            });

            expect(result.finished).toBe(true);
            expect(result.state.phase).toBe("reveal");
            expect(result.state.round).toBe(3);
            expect(result.state.voteResult).not.toBeNull();
            expect(
                Object.keys(result.state.voteResult?.votes ?? {}),
            ).toHaveLength(playerCount);
            expect(result.steps).toBeGreaterThan(0);
            expect(result.steps).toBeLessThan(500);
        }
    });

    it("is deterministic for the same seed", () => {
        const players = makePlayers(6);
        const first = simulateBotGame(cheeseThiefModule, players, { seed: 42 });
        const second = simulateBotGame(cheeseThiefModule, players, {
            seed: 42,
        });

        expect(first.steps).toBe(second.steps);
        expect(first.state).toEqual(second.state);
    });
});
