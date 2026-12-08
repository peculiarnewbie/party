import { describe, expect, it } from "vitest";
import { simulateBotGame } from "~/game/shared/define-game";
import { rpsModule } from "./adapter";

function makePlayers(count: number) {
    return Array.from({ length: count }, (_, i) => ({
        id: `bot-${i + 1}`,
        name: `Bot ${i + 1}`,
        isBot: true,
    }));
}

describe("rps bot simulation", () => {
    it("completes 20 seeded full tournaments across 2-8 players cleanly", () => {
        for (let seed = 1; seed <= 20; seed++) {
            const playerCount = 2 + ((seed - 1) % 7);
            const players = makePlayers(playerCount);
            const result = simulateBotGame(rpsModule, players, {
                seed,
                maxSteps: 1000,
            });

            expect(result.finished).toBe(true);
            expect(result.state.phase).toBe("tournament_over");
            expect(result.state.winnerId).not.toBeNull();
            expect(
                players.some((p) => p.id === result.state.winnerId),
            ).toBe(true);
            expect(result.gameOver).toEqual({
                winnerId: result.state.winnerId,
            });
        }
    });

    it("is deterministic for a given seed", () => {
        const players = makePlayers(6);
        const first = simulateBotGame(rpsModule, players, {
            seed: 99,
            maxSteps: 1000,
        });
        const second = simulateBotGame(rpsModule, players, {
            seed: 99,
            maxSteps: 1000,
        });

        expect(first.steps).toBe(second.steps);
        expect(first.state).toEqual(second.state);
        expect(first.effects).toEqual(second.effects);
        expect(first.gameOver).toEqual(second.gameOver);
    });
});
