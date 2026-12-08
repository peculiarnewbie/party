import { describe, expect, it } from "vitest";

import { simulateBotGame } from "~/game/shared/define-game";
import { cockroachPokerModule } from "./adapter";

function makePlayers(count: number) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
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
});
