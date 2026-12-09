import { describe, expect, it } from "vitest";
import { resolveBotProfile, type BotDifficulty } from "~/game/shared/bot-profile";
import { simulateBotGame } from "~/game/shared/define-game";
import { createSeededRng } from "~/game/shared/rng";
import { funFactsModule } from "./adapter";
import { makePlacedArrow, makeView } from "./test-helpers";
import type { FunFactsPlayerView } from "./views";

function makePlayers(count: number, botDifficulty?: BotDifficulty) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
        botDifficulty,
    }));
}

function callBot(view: FunFactsPlayerView, difficulty: BotDifficulty, seed: number) {
    const action = funFactsModule.spec.botAction;
    if (!action) throw new Error("missing botAction");
    const profile = resolveBotProfile(difficulty);
    return action(view, {
        playerId: view.myId,
        gameType: "fun_facts",
        isHost: false,
        rng: createSeededRng(seed),
        difficulty: profile.difficulty,
        tuning: profile.tuning,
    });
}

function placingView(myAnswer: number): FunFactsPlayerView {
    const placedArrows = [
        makePlacedArrow({ playerId: "p1" }),
        makePlacedArrow({ playerId: "p2" }),
        makePlacedArrow({ playerId: "p3" }),
        makePlacedArrow({ playerId: "p4" }),
    ];
    return makeView({
        phase: "placing",
        isMyTurn: true,
        myAnswer,
        hasAnswered: true,
        placedArrows,
        totalPlayers: 5,
    });
}

function idealRate(difficulty: BotDifficulty, trials = 300) {
    let ideal = 0;
    for (let seed = 1; seed <= trials; seed++) {
        const action = callBot(placingView(80), difficulty, seed);
        if (action?.type === "place_arrow" && action.data.position === 3) ideal++;
    }
    return ideal / trials;
}

function extremeRate(difficulty: BotDifficulty, trials = 300) {
    let extreme = 0;
    for (let seed = 1; seed <= trials; seed++) {
        const action = callBot(
            makeView({
                phase: "answering",
                hasAnswered: false,
                currentQuestion: "How many times a day do you check your phone?",
            }),
            difficulty,
            seed,
        );
        if (action?.type === "submit_answer") {
            const value = action.data.answer;
            if (value < 15 || value > 85) extreme++;
        }
    }
    return extreme / trials;
}

describe("fun-facts bot simulation", () => {
    it("completes 15 seeded full games across 3 to 6 players without getting stuck", () => {
        for (let seed = 1; seed <= 15; seed++) {
            const playerCount = 3 + ((seed - 1) % 4);
            const players = makePlayers(playerCount);
            const result = simulateBotGame(funFactsModule, players, {
                seed,
                maxSteps: 1000,
            });

            expect(result.finished).toBe(true);
            expect(result.state.phase).toBe("game_over");
            expect(result.state.roundScores).toHaveLength(
                result.state.totalRounds,
            );
            expect(result.gameOver).toEqual({
                teamScore: result.state.teamScore,
                maxScore: result.state.totalRounds * playerCount,
            });
            expect(result.steps).toBeGreaterThan(0);
            expect(result.steps).toBeLessThan(1000);
        }
    });

    it("is deterministic for the same seed", () => {
        const players = makePlayers(4);
        const first = simulateBotGame(funFactsModule, players, { seed: 42 });
        const second = simulateBotGame(funFactsModule, players, { seed: 42 });

        expect(first.steps).toBe(second.steps);
        expect(first.state).toEqual(second.state);
    });

    it("completes easy, medium and hard simulations deterministically", () => {
        for (const difficulty of ["easy", "medium", "hard"] as const) {
            const players = makePlayers(4, difficulty);
            const first = simulateBotGame(funFactsModule, players, { seed: 11 });
            const second = simulateBotGame(funFactsModule, players, { seed: 11 });
            expect(first.finished).toBe(true);
            expect(first.state.phase).toBe("game_over");
            expect(first.state).toEqual(second.state);
        }
    });

    it("hard places arrows accurately while easy jitters more and submits wider numbers", () => {
        expect(idealRate("hard")).toBeGreaterThan(0.9);
        expect(idealRate("easy")).toBeLessThan(idealRate("medium"));
        expect(idealRate("medium")).toBeLessThan(idealRate("hard"));
        expect(extremeRate("easy")).toBeGreaterThan(extremeRate("hard"));
    });
});
