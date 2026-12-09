import { describe, expect, it } from "vitest";
import { resolveBotProfile, type BotDifficulty } from "~/game/shared/bot-profile";
import { simulateBotGame } from "~/game/shared/define-game";
import { createSeededRng } from "~/game/shared/rng";
import { herdModule } from "./adapter";
import { makeView } from "./test-helpers";
import type { HerdPlayerView } from "./views";

function makePlayers(count: number, botDifficulty?: BotDifficulty) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
        botDifficulty,
    }));
}

function herdView(): HerdPlayerView {
    return makeView({
        phase: "answering",
        currentQuestion: "Name a type of pizza topping",
        hasAnswered: false,
        answeredCount: 0,
        totalPlayers: 2,
    });
}

function topRate(difficulty: BotDifficulty, trials = 300) {
    const action = herdModule.spec.botAction;
    if (!action) throw new Error("missing botAction");
    const profile = resolveBotProfile(difficulty);
    let top = 0;
    let tail = 0;
    for (let seed = 1; seed <= trials; seed++) {
        const result = action(herdView(), {
            playerId: "p1",
            gameType: "herd",
            isHost: false,
            rng: createSeededRng(seed),
            difficulty: profile.difficulty,
            tuning: profile.tuning,
        });
        if (result?.type === "submit_answer") {
            if (result.data.answer === "Pepperoni") top++;
            if (result.data.answer === "Mushroom") tail++;
        }
    }
    return { top: top / trials, tail: tail / trials };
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

    it("completes easy, medium and hard simulations deterministically", () => {
        for (const difficulty of ["easy", "medium", "hard"] as const) {
            const players = makePlayers(4, difficulty);
            const first = simulateBotGame(herdModule, players, { seed: 9 });
            const second = simulateBotGame(herdModule, players, { seed: 9 });
            expect(first.finished).toBe(true);
            expect(first.state.phase).toBe("game_over");
            expect(first.state).toEqual(second.state);
        }
    });

    it("hard favours consensus answers while easy favours outliers", () => {
        const hard = topRate("hard");
        const medium = topRate("medium");
        const easy = topRate("easy");
        expect(hard.top).toBeGreaterThan(0.9);
        expect(easy.tail).toBeGreaterThan(0.5);
        expect(medium.top).toBeGreaterThan(easy.top);
        expect(medium.top).toBeLessThan(hard.top);
    });
});
