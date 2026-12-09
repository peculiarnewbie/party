import { describe, expect, it } from "vitest";
import { resolveBotProfile, type BotDifficulty } from "~/game/shared/bot-profile";
import { simulateBotGame } from "~/game/shared/define-game";
import { createSeededRng } from "~/game/shared/rng";
import { sixNimmtModule } from "./adapter";
import type { SixNimmtPlayerView } from "./schemas";

function makePlayers(count: number, botDifficulty: BotDifficulty) {
    return Array.from({ length: count }, (_, i) => ({
        id: `bot-${i + 1}`,
        name: `Bot ${i + 1}`,
        isBot: true,
        botDifficulty,
    }));
}

function makeSixNimmtView(overrides: Partial<SixNimmtPlayerView>): SixNimmtPlayerView {
    return {
        round: 1,
        turn: 1,
        stage: { type: "selecting" },
        rows: [
            [10, 20, 30, 40],
            [5, 6, 7, 8, 9],
            [55],
            [80],
        ],
        revealed: [],
        placements: [],
        winners: [],
        players: [
            {
                id: "bot-1",
                name: "Bot 1",
                score: 0,
                roundScore: 0,
                active: true,
                ready: false,
                cardCount: 3,
            },
        ],
        myHand: [12, 41, 61],
        selected: null,
        ...overrides,
    };
}

function sixNimmtBotAction(view: SixNimmtPlayerView, difficulty: BotDifficulty, seed: number) {
    const profile = resolveBotProfile(difficulty);
    return sixNimmtModule.spec.botAction!(view, {
        playerId: "bot-1",
        gameType: "six_nimmt",
        isHost: true,
        rng: createSeededRng(seed),
        difficulty: profile.difficulty,
        tuning: profile.tuning,
    });
}

describe("six-nimmt bot simulation", () => {
    it("completes 20 seeded full games across 2-6 players cleanly", () => {
        for (let seed = 1; seed <= 20; seed++) {
            const playerCount = 2 + ((seed - 1) % 5);
            const players = makePlayers(playerCount, "medium");
            const result = simulateBotGame(sixNimmtModule, players, {
                seed,
                maxSteps: 4000,
            });

            expect(result.finished).toBe(true);
            expect(result.state.stage.type).toBe("game_over");
            expect(result.state.winners.length).toBeGreaterThanOrEqual(1);
            expect(
                result.state.players.some((player) => player.score >= 66),
            ).toBe(true);
            for (const winnerId of result.state.winners) {
                expect(players.some((p) => p.id === winnerId)).toBe(true);
            }
        }
    });

    it("is deterministic for a given seed", () => {
        const players = makePlayers(4, "medium");
        const first = simulateBotGame(sixNimmtModule, players, {
            seed: 42,
            maxSteps: 4000,
        });
        const second = simulateBotGame(sixNimmtModule, players, {
            seed: 42,
            maxSteps: 4000,
        });

        expect(first.steps).toBe(second.steps);
        expect(first.state).toEqual(second.state);
    });
});

describe("six-nimmt bot difficulty", () => {
    it("completes full games at easy, medium, and hard", () => {
        for (const botDifficulty of ["easy", "medium", "hard"] as const) {
            const players = makePlayers(4, botDifficulty);
            const result = simulateBotGame(sixNimmtModule, players, {
                seed: 9,
                maxSteps: 4000,
            });
            expect(result.finished).toBe(true);
            expect(result.state.stage.type).toBe("game_over");
            expect(result.state.winners.length).toBeGreaterThanOrEqual(1);
        }
    });

    it("is deterministic per difficulty", () => {
        for (const botDifficulty of ["easy", "medium", "hard"] as const) {
            const players = makePlayers(4, botDifficulty);
            const first = simulateBotGame(sixNimmtModule, players, {
                seed: 1234,
                maxSteps: 4000,
            });
            const second = simulateBotGame(sixNimmtModule, players, {
                seed: 1234,
                maxSteps: 4000,
            });
            expect(first.steps).toBe(second.steps);
            expect(first.state).toEqual(second.state);
        }
    });

    it("hard avoids the sixth-card trap and the near-full row while medium hugs the tightest gap", () => {
        const view = makeSixNimmtView({});
        let hard61 = 0;
        let medium41 = 0;
        let easy12 = 0;
        const trials = 300;
        const lockedCard = (difficulty: BotDifficulty, seed: number): number | undefined => {
            const action = sixNimmtBotAction(view, difficulty, seed);
            return action?.type === "lock" ? action.data.card : undefined;
        };
        for (let seed = 1; seed <= trials; seed++) {
            if (lockedCard("hard", seed) === 61) {
                hard61 += 1;
            }
            if (lockedCard("medium", seed) === 41) {
                medium41 += 1;
            }
            if (lockedCard("easy", seed) === 12) {
                easy12 += 1;
            }
        }
        expect(hard61).toBeGreaterThan(trials * 0.9);
        expect(medium41).toBeGreaterThan(trials * 0.6);
        expect(easy12).toBeGreaterThan(trials * 0.12);
        expect(easy12).toBeLessThan(trials * 0.55);
    });

    it("easy picks rows at random while medium and hard avoid the costliest row", () => {
        const view = makeSixNimmtView({
            stage: { type: "choosing", playerId: "bot-1", card: 10 },
            rows: [
                [10, 20, 30, 40],
                [5, 6, 7, 8, 9],
                [55],
                [80],
            ],
        });
        let hardRow0 = 0;
        let easyRow0 = 0;
        const trials = 300;
        const chosenRow = (difficulty: BotDifficulty, seed: number): number | undefined => {
            const action = sixNimmtBotAction(view, difficulty, seed);
            return action?.type === "choose_row" ? action.data.row : undefined;
        };
        for (let seed = 1; seed <= trials; seed++) {
            if (chosenRow("hard", seed) === 0) {
                hardRow0 += 1;
            }
            if (chosenRow("easy", seed) === 0) {
                easyRow0 += 1;
            }
        }
        expect(hardRow0).toBeLessThan(trials * 0.1);
        expect(easyRow0).toBeGreaterThan(trials * 0.12);
        expect(easyRow0).toBeLessThan(trials * 0.45);
    });
});
