import { describe, expect, it } from "vitest";

import { simulateBotGame } from "~/game/shared/define-game";
import { goFishModule } from "./adapter";

function makePlayers(count: number) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
    }));
}

describe("goFishModule bots", () => {
    it("completes 20 seeded full games across 2 to 6 players", () => {
        for (let i = 0; i < 20; i++) {
            const playerCount = 2 + (i % 5);
            const seed = 2000 + i;
            const result = simulateBotGame(
                goFishModule,
                makePlayers(playerCount),
                { seed, maxSteps: 2000 },
            );

            expect(result.finished).toBe(true);
            expect(result.state.gameOver).toBe(true);
            expect(result.state.winner).not.toBeNull();
            expect(result.state.winner!.length).toBeGreaterThan(0);
            expect(result.gameOver).toEqual({ winners: result.state.winner });
            expect(result.steps).toBeGreaterThan(0);

            const totalBooks = result.state.players.reduce(
                (sum, player) => sum + player.books.length,
                0,
            );
            expect(totalBooks).toBe(13);
        }
    });

    it("is deterministic for a given seed", () => {
        const players = makePlayers(4);
        const first = simulateBotGame(goFishModule, players, {
            seed: 5150,
            maxSteps: 2000,
        });
        const second = simulateBotGame(goFishModule, players, {
            seed: 5150,
            maxSteps: 2000,
        });

        expect(first.steps).toBe(second.steps);
        expect(first.state).toEqual(second.state);
    });
});
