import { describe, expect, it } from "vitest";

import { simulateBotGame } from "~/game/shared/define-game";
import { flip7Module } from "./adapter";

function makePlayers(count: number) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
    }));
}

describe("flip-7 bot simulation", () => {
    it("completes 20 seeded games across 3-6 players cleanly", () => {
        for (let seed = 1; seed <= 20; seed++) {
            const playerCount = 3 + ((seed - 1) % 4);
            const result = simulateBotGame(
                flip7Module,
                makePlayers(playerCount),
                {
                    seed,
                    maxSteps: 5_000,
                },
            );

            expect(result.finished).toBe(true);
            expect(result.state.phase).toBe("game_over");
            expect(result.state.winners).not.toBeNull();
            expect(result.state.winners?.length).toBeGreaterThan(0);
            expect(result.gameOver).toBeDefined();
        }
    });

    it("is deterministic for a given seed", () => {
        const players = makePlayers(4);
        const first = simulateBotGame(flip7Module, players, {
            seed: 42,
            maxSteps: 5_000,
        });
        const second = simulateBotGame(flip7Module, players, {
            seed: 42,
            maxSteps: 5_000,
        });

        expect(first.steps).toBe(second.steps);
        expect(first.state.winners).toEqual(second.state.winners);
        expect(first.state.players.map((p) => p.totalScore)).toEqual(
            second.state.players.map((p) => p.totalScore),
        );
    });
});
