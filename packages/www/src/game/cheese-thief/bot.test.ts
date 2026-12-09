import { describe, expect, it } from "vitest";
import { resolveBotProfile, type BotDifficulty } from "~/game/shared/bot-profile";
import { simulateBotGame } from "~/game/shared/define-game";
import { createSeededRng } from "~/game/shared/rng";
import { cheeseThiefModule } from "./adapter";
import { makeView } from "./test-helpers";
import type { CheeseThiefPlayerView } from "./views";

function makePlayers(count: number, botDifficulty?: BotDifficulty) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
        botDifficulty,
    }));
}

function callBot(view: CheeseThiefPlayerView, difficulty: BotDifficulty, seed: number) {
    const action = cheeseThiefModule.spec.botAction;
    if (!action) throw new Error("missing botAction");
    const profile = resolveBotProfile(difficulty);
    return action(view, {
        playerId: view.myId,
        gameType: "cheese_thief",
        isHost: false,
        rng: createSeededRng(seed),
        difficulty: profile.difficulty,
        tuning: profile.tuning,
    });
}

function voteRate(
    difficulty: BotDifficulty,
    overrides: Partial<CheeseThiefPlayerView>,
    target: string,
    trials = 300,
) {
    let hits = 0;
    for (let seed = 1; seed <= trials; seed++) {
        const action = callBot(
            makeView({ phase: "voting", hasVoted: false, ...overrides }),
            difficulty,
            seed,
        );
        if (action?.type === "cast_vote" && action.data.targetId === target) hits++;
    }
    return hits / trials;
}

const sleepyheadView: Partial<CheeseThiefPlayerView> = {
    myId: "p1",
    myRole: "sleepyhead",
    isFollower: false,
    observedPlayerIds: ["p2"],
};

const followerView: Partial<CheeseThiefPlayerView> = {
    myId: "p1",
    myRole: "sleepyhead",
    isFollower: true,
    observedPlayerIds: ["p2"],
};

const thiefView: Partial<CheeseThiefPlayerView> = {
    myId: "p1",
    myRole: "thief",
    isFollower: false,
    observedPlayerIds: ["p2"],
};

describe("cheese-thief bot simulation", () => {
    it("completes 15 seeded full games across 4 to 8 players without getting stuck", () => {
        for (let seed = 1; seed <= 15; seed++) {
            const playerCount = 4 + ((seed - 1) % 5);
            const players = makePlayers(playerCount);
            const result = simulateBotGame(cheeseThiefModule, players, {
                seed,
                maxSteps: 500,
            });

            expect(result.finished).toBe(true);
            expect(result.state.phase).toBe("reveal");
            expect(result.state.round).toBe(3);
            expect(result.state.voteResult).not.toBeNull();
            expect(
                Object.keys(result.state.voteResult?.votes ?? {}),
            ).toHaveLength(playerCount);
            expect(result.steps).toBeGreaterThan(0);
            expect(result.steps).toBeLessThan(500);
        }
    });

    it("is deterministic for the same seed", () => {
        const players = makePlayers(6);
        const first = simulateBotGame(cheeseThiefModule, players, { seed: 42 });
        const second = simulateBotGame(cheeseThiefModule, players, {
            seed: 42,
        });

        expect(first.steps).toBe(second.steps);
        expect(first.state).toEqual(second.state);
    });

    it("completes easy, medium and hard simulations deterministically", () => {
        for (const difficulty of ["easy", "medium", "hard"] as const) {
            const players = makePlayers(6, difficulty);
            const first = simulateBotGame(cheeseThiefModule, players, { seed: 13 });
            const second = simulateBotGame(cheeseThiefModule, players, { seed: 13 });
            expect(first.finished).toBe(true);
            expect(first.state.phase).toBe("reveal");
            expect(first.state).toEqual(second.state);
        }
    });

    it("hard avoids exonerated observers, follower protects the thief, thief deflects", () => {
        expect(voteRate("hard", sleepyheadView, "p2")).toBeLessThan(0.05);
        expect(voteRate("easy", sleepyheadView, "p2")).toBeGreaterThan(0.1);
        expect(voteRate("hard", followerView, "p2")).toBeLessThan(0.05);
        expect(voteRate("hard", followerView, "p3")).toBeGreaterThan(0.3);
        expect(voteRate("hard", thiefView, "p2")).toBeLessThan(0.05);
        expect(voteRate("hard", thiefView, "p3")).toBeGreaterThan(0.3);
    });
});
