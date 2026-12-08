import { describe, expect, it } from "vitest";

import { simulateBotGame } from "~/game/shared/define-game";
import { blackjackModule } from "./adapter";

function makePlayers(count: number) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
    }));
}

describe("blackjack bot simulation", () => {
    it("plays 20 seeded multi-round games across 2-5 players cleanly", () => {
        for (let seed = 1; seed <= 20; seed++) {
            const playerCount = 2 + ((seed - 1) % 4);
            const result = simulateBotGame(
                blackjackModule,
                makePlayers(playerCount),
                {
                    seed,
                    maxSteps: 120,
                },
            );

            expect(result.steps).toBeGreaterThan(0);
            expect(result.state.roundNumber).toBeGreaterThan(1);
            expect(
                result.effects.some((effect) => effect.type === "new_round"),
            ).toBe(true);
            for (const player of result.state.players) {
                expect(player.chips).toBeGreaterThanOrEqual(0);
            }
        }
    });

    it("is deterministic for a given seed", () => {
        const players = makePlayers(4);
        const first = simulateBotGame(blackjackModule, players, {
            seed: 42,
            maxSteps: 120,
        });
        const second = simulateBotGame(blackjackModule, players, {
            seed: 42,
            maxSteps: 120,
        });

        expect(first.steps).toBe(second.steps);
        expect(first.state).toEqual(second.state);
        expect(first.effects).toEqual(second.effects);
    });
});
