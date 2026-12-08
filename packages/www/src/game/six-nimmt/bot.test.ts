import { describe, expect, it } from "vitest";
import { simulateBotGame } from "~/game/shared/define-game";
import { sixNimmtModule } from "./adapter";

function makePlayers(count: number) {
    return Array.from({ length: count }, (_, i) => ({
        id: `bot-${i + 1}`,
        name: `Bot ${i + 1}`,
        isBot: true,
    }));
}

describe("six-nimmt bot simulation", () => {
    it("completes 20 seeded full games across 2-6 players cleanly", () => {
        for (let seed = 1; seed <= 20; seed++) {
            const playerCount = 2 + ((seed - 1) % 5);
            const players = makePlayers(playerCount);
            const result = simulateBotGame(sixNimmtModule, players, {
                seed,
                maxSteps: 4000,
            });

            expect(result.finished).toBe(true);
            expect(result.state.stage.type).toBe("game_over");
            expect(result.state.winners.length).toBeGreaterThanOrEqual(1);
            expect(
                result.state.players.some((player) => player.score >= 66),
            ).toBe(true);
            for (const winnerId of result.state.winners) {
                expect(players.some((p) => p.id === winnerId)).toBe(true);
            }
        }
    });

    it("is deterministic for a given seed", () => {
        const players = makePlayers(4);
        const first = simulateBotGame(sixNimmtModule, players, {
            seed: 42,
            maxSteps: 4000,
        });
        const second = simulateBotGame(sixNimmtModule, players, {
            seed: 42,
            maxSteps: 4000,
        });

        expect(first.steps).toBe(second.steps);
        expect(first.state).toEqual(second.state);
    });
});
