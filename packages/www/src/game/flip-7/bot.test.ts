import { describe, expect, it } from "vitest";

import { resolveBotProfile, type BotDifficulty } from "~/game/shared/bot-profile";
import { simulateBotGame } from "~/game/shared/define-game";
import { createSeededRng } from "~/game/shared/rng";
import { flip7Module } from "./adapter";
import type { Flip7PlayerView } from "./views";

function makePlayers(count: number, botDifficulty: BotDifficulty) {
    return Array.from({ length: count }, (_, index) => ({
        id: `bot-${index + 1}`,
        name: `Bot ${index + 1}`,
        isBot: true,
        botDifficulty,
    }));
}

function numberCard(value: number): Flip7PlayerView["players"][number]["cards"][number] {
    return { kind: "number", label: `${value}`, value };
}

function makeFlip7View(overrides: Partial<Flip7PlayerView>): Flip7PlayerView {
    return {
        myId: "bot-1",
        hostId: "bot-1",
        phase: "turn",
        roundNumber: 1,
        targetScore: 200,
        dealerId: "bot-2",
        currentPlayerId: "bot-1",
        deckCount: 80,
        discardCount: 0,
        players: [
            {
                id: "bot-1",
                name: "Bot 1",
                totalScore: 0,
                status: "active",
                roundScore: 50,
                uniqueNumberCount: 6,
                hasSecondChance: false,
                cards: [1, 2, 3, 4, 5, 6].map(numberCard),
            },
            {
                id: "bot-2",
                name: "Bot 2",
                totalScore: 40,
                status: "active",
                roundScore: 10,
                uniqueNumberCount: 2,
                hasSecondChance: false,
                cards: [7, 8].map(numberCard),
            },
        ],
        targetChoice: null,
        canHit: true,
        canStay: true,
        requiresMyTargetChoice: false,
        validTargetIds: [],
        lastRoundResult: null,
        winners: null,
        endedByHost: false,
        ...overrides,
        log: overrides.log ?? [],
    };
}

function flip7BotAction(view: Flip7PlayerView, difficulty: BotDifficulty, seed: number) {
    const profile = resolveBotProfile(difficulty);
    return flip7Module.spec.botAction!(view, {
        playerId: "bot-1",
        gameType: "flip_7",
        isHost: true,
        rng: createSeededRng(seed),
        difficulty: profile.difficulty,
        tuning: profile.tuning,
    });
}

describe("flip-7 bot simulation", () => {
    it("completes 20 seeded games across 3-6 players cleanly", () => {
        for (let seed = 1; seed <= 20; seed++) {
            const playerCount = 3 + ((seed - 1) % 4);
            const result = simulateBotGame(
                flip7Module,
                makePlayers(playerCount, "medium"),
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
        const players = makePlayers(4, "medium");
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

describe("flip-7 bot difficulty", () => {
    it("completes full games at easy, medium, and hard", () => {
        for (const botDifficulty of ["easy", "medium", "hard"] as const) {
            const result = simulateBotGame(
                flip7Module,
                makePlayers(4, botDifficulty),
                { seed: 5, maxSteps: 5_000 },
            );
            expect(result.finished).toBe(true);
            expect(result.state.phase).toBe("game_over");
            expect(result.state.winners).not.toBeNull();
        }
    });

    it("is deterministic per difficulty", () => {
        for (const botDifficulty of ["easy", "medium", "hard"] as const) {
            const players = makePlayers(4, botDifficulty);
            const first = simulateBotGame(flip7Module, players, {
                seed: 21,
                maxSteps: 5_000,
            });
            const second = simulateBotGame(flip7Module, players, {
                seed: 21,
                maxSteps: 5_000,
            });
            expect(first.steps).toBe(second.steps);
            expect(first.state.winners).toEqual(second.state.winners);
            expect(first.state.players.map((p) => p.totalScore)).toEqual(
                second.state.players.map((p) => p.totalScore),
            );
        }
    });

    it("hard chases the Flip 7 bonus at six unique numbers while easy stays too early", () => {
        const view = makeFlip7View({});
        let hardHits = 0;
        let easyHits = 0;
        let mediumHits = 0;
        const trials = 300;
        for (let seed = 1; seed <= trials; seed++) {
            if (flip7BotAction(view, "hard", seed)?.type === "hit") {
                hardHits += 1;
            }
            if (flip7BotAction(view, "easy", seed)?.type === "hit") {
                easyHits += 1;
            }
            if (flip7BotAction(view, "medium", seed)?.type === "hit") {
                mediumHits += 1;
            }
        }
        expect(hardHits).toBe(trials);
        expect(mediumHits).toBeLessThan(trials * 0.4);
        expect(easyHits).toBeGreaterThan(trials * 0.2);
        expect(easyHits).toBeLessThan(trials);
    });

    it("hard freezes the leader while easy chooses a target at random", () => {
        const view = makeFlip7View({
            phase: "awaiting_target",
            requiresMyTargetChoice: true,
            validTargetIds: ["bot-1", "bot-2", "bot-3"],
            targetChoice: {
                chooserPlayerId: "bot-1",
                card: "freeze",
                validTargetIds: ["bot-1", "bot-2", "bot-3"],
            },
            canHit: false,
            canStay: false,
            players: [
                {
                    id: "bot-1",
                    name: "Bot 1",
                    totalScore: 50,
                    status: "active",
                    roundScore: 10,
                    uniqueNumberCount: 2,
                    hasSecondChance: false,
                    cards: [1, 2].map(numberCard),
                },
                {
                    id: "bot-2",
                    name: "Bot 2",
                    totalScore: 100,
                    status: "active",
                    roundScore: 10,
                    uniqueNumberCount: 2,
                    hasSecondChance: false,
                    cards: [3, 4].map(numberCard),
                },
                {
                    id: "bot-3",
                    name: "Bot 3",
                    totalScore: 10,
                    status: "active",
                    roundScore: 5,
                    uniqueNumberCount: 1,
                    hasSecondChance: false,
                    cards: [5].map(numberCard),
                },
            ],
        });
        let hardLeader = 0;
        let easyLeader = 0;
        const trials = 300;
        const chosenTarget = (difficulty: BotDifficulty, seed: number): string | undefined => {
            const action = flip7BotAction(view, difficulty, seed);
            return action?.type === "choose_target" ? action.data.targetId : undefined;
        };
        for (let seed = 1; seed <= trials; seed++) {
            if (chosenTarget("hard", seed) === "bot-2") {
                hardLeader += 1;
            }
            if (chosenTarget("easy", seed) === "bot-2") {
                easyLeader += 1;
            }
        }
        expect(hardLeader).toBeGreaterThanOrEqual(trials * 0.95);
        expect(easyLeader).toBeGreaterThan(0);
        expect(easyLeader).toBeLessThan(trials * 0.6);
    });
});
