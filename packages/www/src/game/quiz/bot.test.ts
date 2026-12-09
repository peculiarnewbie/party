import { describe, expect, it } from "vitest";

import { resolveBotProfile, type BotDifficulty } from "~/game/shared/bot-profile";
import { simulateBotGame } from "~/game/shared/define-game";
import { createSeededRng } from "~/game/shared/rng";
import { quizModule } from "./adapter";

function makePlayers(count: number, botDifficulty?: BotDifficulty) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
        botDifficulty,
    }));
}

function favouredRate(difficulty: BotDifficulty, trials = 300) {
    const action = quizModule.spec.botAction;
    if (!action) throw new Error("missing botAction");
    const profile = resolveBotProfile(difficulty);
    let favoured = 0;
    for (let seed = 1; seed <= trials; seed++) {
        const result = action(
            {
                players: [{ id: "bot-1", name: "Bot 1" }],
                answers: {},
                myAnswer: null,
            },
            {
                playerId: "bot-1",
                gameType: "quiz",
                isHost: false,
                rng: createSeededRng(seed),
                difficulty: profile.difficulty,
                tuning: profile.tuning,
            },
        );
        if (result?.type === "answer" && result.data.answer === "c") favoured++;
    }
    return favoured / trials;
}

describe("quiz bot simulation", () => {
    it("has all bots submit valid answers across 20 seeded runs", () => {
        for (let seed = 1; seed <= 20; seed++) {
            const playerCount = 2 + ((seed - 1) % 5);
            const players = makePlayers(playerCount);
            const result = simulateBotGame(quizModule, players, {
                seed,
                maxSteps: 50,
            });

            expect(result.finished).toBe(true);
            expect(result.steps).toBe(playerCount);
            for (const player of players) {
                expect(["a", "b", "c"]).toContain(
                    result.state.answers[player.id],
                );
            }
        }
    });

    it("is deterministic for a given seed", () => {
        const players = makePlayers(4);
        const first = simulateBotGame(quizModule, players, {
            seed: 42,
            maxSteps: 50,
        });
        const second = simulateBotGame(quizModule, players, {
            seed: 42,
            maxSteps: 50,
        });

        expect(first.steps).toBe(second.steps);
        expect(first.state).toEqual(second.state);
    });

    it("completes easy, medium and hard simulations deterministically", () => {
        for (const difficulty of ["easy", "medium", "hard"] as const) {
            const players = makePlayers(4, difficulty);
            const first = simulateBotGame(quizModule, players, { seed: 5, maxSteps: 50 });
            const second = simulateBotGame(quizModule, players, { seed: 5, maxSteps: 50 });
            expect(first.finished).toBe(true);
            expect(first.steps).toBe(4);
            expect(first.state).toEqual(second.state);
            for (const player of players) {
                expect(["a", "b", "c"]).toContain(first.state.answers[player.id]);
            }
        }
    });

    it("easy is more predictable than medium and hard without leaking answers", () => {
        expect(favouredRate("easy")).toBeGreaterThan(favouredRate("medium"));
        expect(favouredRate("medium")).toBeGreaterThan(favouredRate("hard"));
        expect(favouredRate("hard")).toBeLessThan(0.7);
    });
});
