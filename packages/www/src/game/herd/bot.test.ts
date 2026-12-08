import { describe, expect, it } from "vitest";
import { simulateBotGame } from "~/game/shared/define-game";
import { herdModule } from "./adapter";

function makePlayers(count: number) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
    }));
}

describe("herd bot simulation", () => {
    it("completes 15 seeded full games across 3 to 6 players without getting stuck", () => {
        for (let seed = 1; seed <= 15; seed++) {
            const playerCount = 3 + ((seed - 1) % 4);
            const players = makePlayers(playerCount);
            const result = simulateBotGame(herdModule, players, {
                seed,
                maxSteps: 1500,
            });

            expect(result.finished).toBe(true);
            expect(result.state.phase).toBe("game_over");
            expect(result.state.winnerId).not.toBeNull();
            expect(result.gameOver).toEqual({
                winnerId: result.state.winnerId,
            });
            expect(result.steps).toBeGreaterThan(0);
            expect(result.steps).toBeLessThan(1500);
        }
    });

    it("is deterministic for the same seed", () => {
        const players = makePlayers(5);
        const first = simulateBotGame(herdModule, players, { seed: 42 });
        const second = simulateBotGame(herdModule, players, { seed: 42 });

        expect(first.steps).toBe(second.steps);
        expect(first.state).toEqual(second.state);
    });
});
