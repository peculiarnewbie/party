import { describe, expect, it } from "vitest";

import { simulateBotGame } from "~/game/shared/define-game";
import { pokerModule } from "./adapter";
import { POKER_STARTING_STACK } from "./engine";

function makePlayers(count: number) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
    }));
}

describe("poker bot simulation", () => {
    it("runs 10 seeded multi-hand standard poker games across 2-6 players without stalls", () => {
        for (let seed = 1; seed <= 10; seed++) {
            const playerCount = 2 + ((seed - 1) % 5);
            const result = simulateBotGame(
                pokerModule,
                makePlayers(playerCount),
                {
                    seed,
                    maxSteps: 150,
                    gameType: "poker",
                },
            );

            expect(result.steps).toBeGreaterThan(0);
            expect(
                result.steps === 150 ||
                    result.state.street === "tournament_over",
            ).toBe(true);
            expect(
                result.state.handNumber >= 2 ||
                    result.state.street === "tournament_over",
            ).toBe(true);

            const totalChips = result.state.players.reduce(
                (sum, player) => sum + player.stack + player.committedThisHand,
                0,
            );
            expect(totalChips).toBe(playerCount * POKER_STARTING_STACK);
        }
    });

    it("runs 10 seeded multi-hand backwards poker games across 2-6 players without stalls", () => {
        for (let seed = 1; seed <= 10; seed++) {
            const playerCount = 2 + ((seed - 1) % 5);
            const result = simulateBotGame(
                pokerModule,
                makePlayers(playerCount),
                {
                    seed,
                    maxSteps: 150,
                    gameType: "backwards_poker",
                },
            );

            expect(result.steps).toBeGreaterThan(0);
            expect(
                result.steps === 150 ||
                    result.state.street === "tournament_over",
            ).toBe(true);
            expect(
                result.state.handNumber >= 2 ||
                    result.state.street === "tournament_over",
            ).toBe(true);

            const totalChips = result.state.players.reduce(
                (sum, player) => sum + player.stack + player.committedThisHand,
                0,
            );
            expect(totalChips).toBe(playerCount * POKER_STARTING_STACK);
        }
    });

    it("is deterministic for a given seed in both variants", () => {
        const players = makePlayers(4);
        for (const gameType of ["poker", "backwards_poker"] as const) {
            const first = simulateBotGame(pokerModule, players, {
                seed: 42,
                maxSteps: 150,
                gameType,
            });
            const second = simulateBotGame(pokerModule, players, {
                seed: 42,
                maxSteps: 150,
                gameType,
            });

            expect(first.steps).toBe(second.steps);
            expect(first.state.handNumber).toBe(second.state.handNumber);
            expect(first.state.street).toBe(second.state.street);
            expect(first.state.players.map((player) => player.stack)).toEqual(
                second.state.players.map((player) => player.stack),
            );
        }
    });
});
