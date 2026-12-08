import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { yahtzeeModule } from "./adapter";
import {
    decodeYahtzeeClientMessage,
    decodeYahtzeeServerMessage,
    encodeYahtzeeServerMessage,
} from "./messages";
import type { YahtzeeClientMessage } from "./messages";
import { makeState, makeView } from "./test-helpers";

const PLAYERS = [
    { id: "p1", name: "Alice" },
    { id: "p2", name: "Bob" },
];

function createHarness(mode: "standard" | "lying" = "standard") {
    const stateRef = { current: null as ReturnType<typeof makeState> | null };
    const broadcastLog: unknown[] = [];
    const sendLogByPlayer: Record<string, unknown[]> = {
        p1: [],
        p2: [],
    };

    const gameType = mode === "lying" ? "lying_yahtzee" : "yahtzee";
    const adapter = yahtzeeModule.createAdapter(gameType, stateRef);
    const broadcast = (message: string) => {
        broadcastLog.push(JSON.parse(message));
    };
    const sendTo = (playerId: string, message: string) => {
        sendLogByPlayer[playerId] ??= [];
        sendLogByPlayer[playerId].push(JSON.parse(message));
    };

    return {
        stateRef,
        broadcastLog,
        sendLogByPlayer,
        adapter,
        broadcast,
        sendTo,
        initGame(players = PLAYERS) {
            adapter.initGame(players, players[0]?.id ?? null, broadcast, sendTo);
        },
        async processMessage(message: YahtzeeClientMessage) {
            const decoded = await Effect.runPromise(
                adapter.decodeMessage(
                    message as unknown as Record<string, unknown>,
                ),
            );
            expect(decoded).not.toBeNull();
            adapter.processMessage(decoded!, broadcast, sendTo);
        },
    };
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("yahtzeeModule adapter", () => {
    it("decodes valid client messages for each discriminant", async () => {
        const messages: YahtzeeClientMessage[] = [
            {
                type: "yahtzee:roll",
                playerId: "p1",
                playerName: "Alice",
                data: {},
            },
            {
                type: "yahtzee:toggle_hold",
                playerId: "p1",
                playerName: "Alice",
                data: { diceIndex: 2 },
            },
            {
                type: "yahtzee:score",
                playerId: "p1",
                playerName: "Alice",
                data: { category: "chance" },
            },
            {
                type: "yahtzee:claim",
                playerId: "p1",
                playerName: "Alice",
                data: {
                    category: "chance",
                    claimedDice: [1, 2, 3, 4, 5] as [1, 2, 3, 4, 5],
                },
            },
            {
                type: "yahtzee:accept_claim",
                playerId: "p2",
                playerName: "Bob",
                data: {},
            },
            {
                type: "yahtzee:challenge_claim",
                playerId: "p2",
                playerName: "Bob",
                data: {},
            },
        ];

        for (const message of messages) {
            const decoded = await Effect.runPromise(
                decodeYahtzeeClientMessage(message),
            );
            expect(decoded).toEqual(message);
        }
    });

    it("returns a typed decode error for invalid yahtzee messages", async () => {
        await expect(
            Effect.runPromise(
                decodeYahtzeeClientMessage({
                    type: "yahtzee:claim",
                    playerId: "p1",
                    playerName: "Alice",
                    data: {
                        category: "chance",
                        claimedDice: [1, 2, 3, 4],
                    },
                }),
            ),
        ).rejects.toMatchObject({
            _tag: "YahtzeeMessageDecodeError",
        });
    });

    it("round-trips typed yahtzee server messages", async () => {
        const message = {
            type: "yahtzee:error" as const,
            data: { message: "Must roll first" },
        };

        const encoded = encodeYahtzeeServerMessage(message);
        const decoded = await Effect.runPromise(
            decodeYahtzeeServerMessage(JSON.parse(encoded)),
        );

        expect(decoded).toEqual(message);
    });

    it("round-trips yahtzee state views on the wire", async () => {
        const view = makeView({ canRoll: true, isMyTurn: true });
        const message = {
            type: "yahtzee:state" as const,
            data: view,
        };

        const encoded = encodeYahtzeeServerMessage(message);
        const decoded = await Effect.runPromise(
            decodeYahtzeeServerMessage(JSON.parse(encoded)),
        );

        expect(decoded).toEqual(message);
    });

    it("sends personalized initial state to every player", () => {
        const harness = createHarness();

        harness.initGame();

        expect(harness.broadcastLog).toEqual([]);
        expect(harness.sendLogByPlayer.p1).toHaveLength(1);
        expect(harness.sendLogByPlayer.p2).toHaveLength(1);
        expect(harness.sendLogByPlayer.p1[0]).toMatchObject({
            type: "yahtzee:state",
            data: { myId: "p1", isMyTurn: true, canRoll: true },
        });
        expect(harness.sendLogByPlayer.p2[0]).toMatchObject({
            type: "yahtzee:state",
            data: { myId: "p2", isMyTurn: false, canRoll: false },
        });
    });

    it("broadcasts a roll action and refreshes all player views", async () => {
        vi.spyOn(Math, "random")
            .mockReturnValueOnce(0)
            .mockReturnValueOnce(1 / 6)
            .mockReturnValueOnce(2 / 6)
            .mockReturnValueOnce(3 / 6)
            .mockReturnValueOnce(4 / 6);
        const harness = createHarness();

        harness.initGame();
        harness.broadcastLog.length = 0;
        harness.sendLogByPlayer.p1.length = 0;
        harness.sendLogByPlayer.p2.length = 0;

        await harness.processMessage({
            type: "yahtzee:roll",
            playerId: "p1",
            playerName: "Alice",
            data: {},
        });

        expect(harness.broadcastLog).toEqual([
            {
                type: "yahtzee:action",
                data: {
                    type: "rolled",
                    playerId: "p1",
                    dice: [1, 2, 3, 4, 5],
                },
            },
        ]);
        expect(harness.sendLogByPlayer.p1[0]).toMatchObject({
            type: "yahtzee:state",
            data: {
                myId: "p1",
                isMyTurn: true,
                canScore: true,
                dice: [1, 2, 3, 4, 5],
            },
        });
        expect(harness.sendLogByPlayer.p2[0]).toMatchObject({
            type: "yahtzee:state",
            data: {
                myId: "p2",
                isMyTurn: false,
                canScore: false,
            },
        });
    });

    it("handles claim submission and challenge resolution in lying mode", async () => {
        vi.spyOn(Math, "random")
            .mockReturnValueOnce(1 / 6)
            .mockReturnValueOnce(1 / 6)
            .mockReturnValueOnce(1 / 6)
            .mockReturnValueOnce(4 / 6)
            .mockReturnValueOnce(4 / 6);
        const harness = createHarness("lying");

        harness.initGame();
        harness.broadcastLog.length = 0;
        harness.sendLogByPlayer.p1.length = 0;
        harness.sendLogByPlayer.p2.length = 0;

        await harness.processMessage({
            type: "yahtzee:roll",
            playerId: "p1",
            playerName: "Alice",
            data: {},
        });
        await harness.processMessage({
            type: "yahtzee:claim",
            playerId: "p1",
            playerName: "Alice",
            data: {
                category: "full_house",
                claimedDice: [2, 2, 5, 5, 5],
            },
        });

        expect(harness.broadcastLog[0]).toEqual({
            type: "yahtzee:action",
            data: {
                type: "claim_submitted",
                playerId: "p1",
                category: "full_house",
                claimedDice: [2, 2, 5, 5, 5],
                claimedPoints: 25,
            },
        });
        expect(harness.sendLogByPlayer.p2[1]).toMatchObject({
            type: "yahtzee:state",
            data: {
                myId: "p2",
                canAcceptClaim: true,
                canChallengeClaim: true,
                pendingClaim: {
                    playerId: "p1",
                    category: "full_house",
                    claimedPoints: 25,
                },
            },
        });

        harness.broadcastLog.length = 0;
        harness.sendLogByPlayer.p1.length = 0;
        harness.sendLogByPlayer.p2.length = 0;

        await harness.processMessage({
            type: "yahtzee:challenge_claim",
            playerId: "p2",
            playerName: "Bob",
            data: {},
        });

        expect(harness.broadcastLog[0]).toMatchObject({
            type: "yahtzee:action",
            data: {
                type: "claim_resolved",
                playerId: "p1",
                category: "full_house",
                points: -25,
                outcome: "caught_lying",
            },
        });
        expect(harness.sendLogByPlayer.p2[0]).toMatchObject({
            type: "yahtzee:state",
            data: {
                myId: "p2",
                canRoll: true,
                lastTurnReveal: {
                    outcome: "caught_lying",
                    penaltyPlayerId: "p1",
                    penaltyPoints: 25,
                },
            },
        });
    });

    it("does not broadcast private dice on roll or hold in lying mode", async () => {
        vi.spyOn(Math, "random")
            .mockReturnValueOnce(1 / 6)
            .mockReturnValueOnce(1 / 6)
            .mockReturnValueOnce(1 / 6)
            .mockReturnValueOnce(4 / 6)
            .mockReturnValueOnce(4 / 6);
        const harness = createHarness("lying");

        harness.initGame();
        harness.broadcastLog.length = 0;
        harness.sendLogByPlayer.p1.length = 0;
        harness.sendLogByPlayer.p2.length = 0;

        await harness.processMessage({
            type: "yahtzee:roll",
            playerId: "p1",
            playerName: "Alice",
            data: {},
        });

        expect(harness.broadcastLog).toEqual([]);
        expect(harness.sendLogByPlayer.p1[0]).toMatchObject({
            type: "yahtzee:state",
            data: { dice: [2, 2, 2, 5, 5] },
        });
        expect(harness.sendLogByPlayer.p2[0]).not.toMatchObject({
            data: { dice: [2, 2, 2, 5, 5] },
        });

        await harness.processMessage({
            type: "yahtzee:toggle_hold",
            playerId: "p1",
            playerName: "Alice",
            data: { diceIndex: 0 },
        });

        expect(harness.broadcastLog).toEqual([]);
    });

    it("returns errors only to the acting player for invalid messages", async () => {
        const harness = createHarness();

        harness.initGame();
        harness.broadcastLog.length = 0;
        harness.sendLogByPlayer.p1.length = 0;
        harness.sendLogByPlayer.p2.length = 0;

        await harness.processMessage({
            type: "yahtzee:score",
            playerId: "p1",
            playerName: "Alice",
            data: { category: "chance" },
        });

        expect(harness.broadcastLog).toEqual([]);
        expect(harness.sendLogByPlayer.p1).toEqual([
            {
                type: "yahtzee:error",
                data: { message: "Must roll first" },
            },
        ]);
        expect(harness.sendLogByPlayer.p2).toEqual([]);
    });

    it("emits final state and game over when the host ends the game", () => {
        const harness = createHarness();
        harness.initGame();
        harness.stateRef.current!.players[0].scorecard.chance = 24;
        harness.stateRef.current!.players[1].scorecard.chance = 10;
        harness.broadcastLog.length = 0;
        harness.sendLogByPlayer.p1.length = 0;
        harness.sendLogByPlayer.p2.length = 0;

        harness.adapter.endGame(harness.broadcast, harness.sendTo);

        expect(harness.sendLogByPlayer.p1[0]).toMatchObject({
            type: "yahtzee:state",
            data: { phase: "game_over", winners: ["p1"] },
        });
        expect(harness.sendLogByPlayer.p2[0]).toMatchObject({
            type: "yahtzee:state",
            data: { phase: "game_over", winners: ["p1"] },
        });
        expect(harness.broadcastLog[0]).toEqual({
            type: "yahtzee:game_over",
            data: {
                winners: ["p1"],
                finalScores: [
                    { playerId: "p1", playerName: "Alice", total: 24 },
                    { playerId: "p2", playerName: "Bob", total: 10 },
                ],
            },
        });
    });

    it("emits game over when removing a player leaves a single winner", () => {
        const harness = createHarness();
        harness.initGame();
        harness.broadcastLog.length = 0;
        harness.sendLogByPlayer.p1.length = 0;
        harness.sendLogByPlayer.p2.length = 0;

        harness.adapter.removePlayer("p2", harness.broadcast, harness.sendTo);

        expect(harness.sendLogByPlayer.p1[0]).toMatchObject({
            type: "yahtzee:state",
            data: { phase: "game_over", winners: ["p1"] },
        });
        expect(harness.broadcastLog[0]).toEqual({
            type: "yahtzee:game_over",
            data: {
                winners: ["p1"],
                finalScores: [{ playerId: "p1", playerName: "Alice", total: 0 }],
            },
        });
    });

    it("projects public display game for standard yahtzee and null for lying yahtzee", () => {
        const standardState = makeState({ mode: "standard" });
        const lyingState = makeState({ mode: "lying" });

        expect(
            yahtzeeModule.getDisplayGame?.(standardState, "yahtzee"),
        ).toMatchObject({
            type: "yahtzee",
            view: { phase: standardState.phase, round: standardState.round },
        });
        expect(
            yahtzeeModule.getDisplayGame?.(lyingState, "lying_yahtzee"),
        ).toBeNull();
    });
});
