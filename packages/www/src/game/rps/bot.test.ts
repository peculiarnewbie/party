import { describe, expect, it } from "vitest";
import { resolveBotProfile, type BotDifficulty } from "~/game/shared/bot-profile";
import { simulateBotGame } from "~/game/shared/define-game";
import { createSeededRng } from "~/game/shared/rng";
import { rpsModule } from "./adapter";
import { makeMatch, makeThrow, makeView } from "./test-helpers";
import type { RpsPlayerView } from "./views";

function makePlayers(count: number, botDifficulty?: BotDifficulty) {
    return Array.from({ length: count }, (_, i) => ({
        id: `bot-${i + 1}`,
        name: `Bot ${i + 1}`,
        isBot: true,
        botDifficulty,
    }));
}

function callBot(view: RpsPlayerView, difficulty: BotDifficulty, seed: number) {
    const action = rpsModule.spec.botAction;
    if (!action) throw new Error("missing botAction");
    const profile = resolveBotProfile(difficulty);
    return action(view, {
        playerId: view.myId,
        gameType: "rps",
        isHost: false,
        rng: createSeededRng(seed),
        difficulty: profile.difficulty,
        tuning: profile.tuning,
    });
}

function rockOpponentView(): RpsPlayerView {
    const throws = [
        makeThrow({ player1Choice: "rock", player2Choice: "rock", winnerId: null }),
        makeThrow({ player1Choice: "rock", player2Choice: "rock", winnerId: null }),
        makeThrow({ player1Choice: "rock", player2Choice: "rock", winnerId: null }),
    ];
    return makeView({
        myId: "p1",
        needsToThrow: true,
        myMatch: makeMatch({ player1Wins: 0, player2Wins: 0, throws }),
    });
}

function paperOwnView(): RpsPlayerView {
    const throws = [
        makeThrow({ player1Choice: "paper", player2Choice: "scissors", winnerId: "p2" }),
        makeThrow({ player1Choice: "paper", player2Choice: "scissors", winnerId: "p2" }),
    ];
    return makeView({
        myId: "p1",
        needsToThrow: true,
        myMatch: makeMatch({ player1Wins: 0, player2Wins: 0, throws }),
    });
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

    it("completes easy, medium and hard simulations deterministically", () => {
        for (const difficulty of ["easy", "medium", "hard"] as const) {
            const players = makePlayers(4, difficulty);
            const first = simulateBotGame(rpsModule, players, { seed: 7, maxSteps: 1000 });
            const second = simulateBotGame(rpsModule, players, { seed: 7, maxSteps: 1000 });
            expect(first.finished).toBe(true);
            expect(first.state.phase).toBe("tournament_over");
            expect(first.steps).toBe(second.steps);
            expect(first.state).toEqual(second.state);
        }
    });

    it("hard counters a rock-heavy opponent while easy repeats its own throw", () => {
        const trials = 300;
        let hardPaper = 0;
        let mediumPaper = 0;
        for (let seed = 1; seed <= trials; seed++) {
            const hard = callBot(rockOpponentView(), "hard", seed);
            if (hard?.type === "throw" && hard.data.choice === "paper") hardPaper++;
            const medium = callBot(rockOpponentView(), "medium", seed);
            if (medium?.type === "throw" && medium.data.choice === "paper") mediumPaper++;
        }
        expect(hardPaper / trials).toBeGreaterThan(0.9);
        expect(mediumPaper / trials).toBeLessThan(hardPaper / trials);

        let easyPaper = 0;
        for (let seed = 1; seed <= trials; seed++) {
            const action = callBot(paperOwnView(), "easy", seed);
            if (action?.type === "throw" && action.data.choice === "paper") easyPaper++;
        }
        expect(easyPaper / trials).toBeGreaterThan(0.5);
    });
});
