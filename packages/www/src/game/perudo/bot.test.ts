import { describe, expect, it } from "vitest";

import { simulateBotGame } from "~/game/shared/define-game";
import { perudoModule } from "./adapter";

function makePlayers(count: number) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
    }));
}

describe("perudo bot simulation", () => {
    it("completes 20 seeded games across 2-6 players cleanly", () => {
        for (let seed = 1; seed <= 20; seed++) {
            const playerCount = 2 + ((seed - 1) % 5);
            const result = simulateBotGame(
                perudoModule,
                makePlayers(playerCount),
                {
                    seed,
                    maxSteps: 5_000,
                },
            );

            expect(result.finished).toBe(true);
            expect(result.state.phase).toBe("game_over");
            expect(result.state.winners).not.toBeNull();
            expect(result.state.winners?.length).toBe(1);
            expect(result.gameOver).toBeDefined();
        }
    });

    it("is deterministic for a given seed", () => {
        const players = makePlayers(4);
        const first = simulateBotGame(perudoModule, players, {
            seed: 42,
            maxSteps: 5_000,
        });
        const second = simulateBotGame(perudoModule, players, {
            seed: 42,
            maxSteps: 5_000,
        });

        expect(first.steps).toBe(second.steps);
        expect(first.state.winners).toEqual(second.state.winners);
        expect(first.state.roundNumber).toBe(second.state.roundNumber);
    });
});
