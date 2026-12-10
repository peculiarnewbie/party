import { Effect, Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import type { BroadcastFn, GameAdapterContext, SendToFn } from "./game-adapter-types";
import { defineGame, simulateBotGame } from "./define-game";
import { createSeededRng } from "./rng";

const counterStateSchema = Schema.Struct({
    players: Schema.Array(
        Schema.Struct({
            id: Schema.String,
            name: Schema.String,
            score: Schema.Number,
        }),
    ),
    turnIndex: Schema.Number,
    phase: Schema.Literals(["playing", "cooldown", "game_over"]),
    targetScore: Schema.Number,
    winnerId: Schema.NullOr(Schema.String),
});

type CounterState = typeof counterStateSchema.Type;

interface CounterPublicView {
    phase: CounterState["phase"];
    currentPlayerId: string | null;
    scores: { id: string; score: number }[];
    winnerId: string | null;
}

interface CounterPlayerView extends CounterPublicView {
    myId: string;
    isMyTurn: boolean;
    isHost: boolean;
}

function createCounterGame(opts?: {
    staleGuard?: boolean;
    publicViewSpy?: () => void;
    useTick?: boolean;
}) {
    return defineGame({
        gameTypes: ["rps"],
        prefix: "counter",
        stateSchema: counterStateSchema,
        staleGuard: opts?.staleGuard,
        createRng: () => createSeededRng(123),
        actions: {
            add: Schema.Struct({
                amount: Schema.Number.check(Schema.isInt()),
            }),
            pass: Schema.Struct({}),
        },
        init: (players): CounterState => ({
            players: players.map((p) => ({ id: p.id, name: p.name, score: 0 })),
            turnIndex: 0,
            phase: "playing",
            targetScore: 3,
            winnerId: null,
        }),
        reduce: (state, action, ctx) => {
            if (state.phase !== "playing") {
                return { ok: false, error: "Not accepting moves right now." };
            }
            const current = state.players[state.turnIndex];
            if (!current || current.id !== ctx.playerId) {
                return { ok: false, error: "Not your turn." };
            }
            if (action.type === "add") {
                if (action.data.amount < 1 || action.data.amount > 2) {
                    return { ok: false, error: "Amount must be 1 or 2." };
                }
                const nextPlayers = state.players.map((player) =>
                    player.id === ctx.playerId
                        ? { ...player, score: player.score + action.data.amount }
                        : player,
                );
                const updated = nextPlayers[state.turnIndex];
                if (updated.score >= state.targetScore) {
                    return {
                        ok: true,
                        state: {
                            ...state,
                            players: nextPlayers,
                            phase: "game_over" as const,
                            winnerId: updated.id,
                        },
                        effects: [
                            {
                                type: "scored",
                                playerId: ctx.playerId,
                                amount: action.data.amount,
                            },
                        ],
                        gameOver: { winnerId: updated.id },
                    };
                }
                return {
                    ok: true,
                    state: {
                        ...state,
                        players: nextPlayers,
                        phase: opts?.useTick
                            ? ("cooldown" as const)
                            : ("playing" as const),
                        turnIndex: opts?.useTick
                            ? state.turnIndex
                            : (state.turnIndex + 1) % nextPlayers.length,
                    },
                    effects: [
                        {
                            type: "scored",
                            playerId: ctx.playerId,
                            amount: action.data.amount,
                        },
                    ],
                };
            }
            return {
                ok: true,
                state: {
                    ...state,
                    turnIndex: (state.turnIndex + 1) % state.players.length,
                },
            };
        },
        publicView: (state): CounterPublicView => {
            opts?.publicViewSpy?.();
            return {
                phase: state.phase,
                currentPlayerId:
                    state.phase === "playing"
                        ? (state.players[state.turnIndex]?.id ?? null)
                        : null,
                scores: state.players.map((p) => ({
                    id: p.id,
                    score: p.score,
                })),
                winnerId: state.winnerId,
            };
        },
        playerView: (_state, playerId, pub, ctx): CounterPlayerView => ({
            ...pub,
            myId: playerId,
            isMyTurn: pub.currentPlayerId === playerId,
            isHost: ctx.isHost,
        }),
        onPlayerLeave: (state, playerId) => {
            const remaining = state.players.filter((p) => p.id !== playerId);
            return {
                ...state,
                players: remaining,
                turnIndex: remaining.length
                    ? state.turnIndex % remaining.length
                    : 0,
            };
        },
        onEnd: (state): CounterState => ({
            ...state,
            phase: "game_over",
            winnerId: state.players[0]?.id ?? null,
        }),
        nextTickDelayMs: opts?.useTick
            ? (state) => (state.phase === "cooldown" ? 500 : null)
            : undefined,
        onTick: opts?.useTick
            ? (state): CounterState => ({
                  ...state,
                  phase: "playing",
                  turnIndex: (state.turnIndex + 1) % state.players.length,
              })
            : undefined,
        botAction: (view, { rng }) => {
            if (!view.isMyTurn || view.phase !== "playing") return null;
            return {
                type: "add",
                data: { amount: rng.int(1, 2) },
            };
        },
        botThinkDelayMs: 250,
    });
}

describe("defineGame", () => {
    it("decodes valid actions, rejects invalid payloads, and handles reduce errors", async () => {
        const game = createCounterGame();
        const stateRef: { current: unknown } = { current: null };
        const sent: { playerId: string; msg: Record<string, unknown> }[] = [];
        const broadcasts: Record<string, unknown>[] = [];
        const broadcast: BroadcastFn = (raw) => broadcasts.push(JSON.parse(raw));
        const sendTo: SendToFn = (playerId, raw) =>
            sent.push({ playerId, msg: JSON.parse(raw) });

        const adapter = game.createAdapter("rps", stateRef, {
            persistGameSnapshot: () => {},
            getHostPlayerId: () => "p1",
            setGameTimer: () => {},
        });

        adapter.initGame(
            [
                { id: "p1", name: "Alice" },
                { id: "p2", name: "Bob" },
            ],
            "p1",
            broadcast,
            sendTo,
        );

        const invalid = await Effect.runPromise(
            adapter.decodeMessage({
                type: "counter:add",
                playerId: "p1",
                data: { amount: "not-a-number" },
            }),
        );
        expect(invalid).toBeNull();

        const unknownType = await Effect.runPromise(
            adapter.decodeMessage({
                type: "counter:unknown",
                playerId: "p1",
                data: {},
            }),
        );
        expect(unknownType).toBeNull();

        // Out-of-turn action returns error to sender only
        sent.length = 0;
        const outOfTurn = await Effect.runPromise(
            adapter.decodeMessage({
                type: "counter:add",
                playerId: "p2",
                data: { amount: 1 },
            }),
        );
        expect(outOfTurn).not.toBeNull();
        adapter.processMessage(outOfTurn, broadcast, sendTo);
        expect(sent).toEqual([
            {
                playerId: "p2",
                msg: {
                    type: "counter:error",
                    data: { message: "Not your turn." },
                },
            },
        ]);

        // Valid action updates state and broadcasts effects
        sent.length = 0;
        broadcasts.length = 0;
        const valid = await Effect.runPromise(
            adapter.decodeMessage({
                type: "counter:add",
                playerId: "p1",
                data: { amount: 2 },
            }),
        );
        adapter.processMessage(valid, broadcast, sendTo);
        expect(broadcasts).toEqual([
            {
                type: "counter:action",
                data: { type: "scored", playerId: "p1", amount: 2 },
            },
        ]);
        expect(sent.map((entry) => entry.playerId)).toEqual(["p1", "p2"]);
        expect((sent[0].msg.data as CounterPlayerView).scores).toEqual([
            { id: "p1", score: 2 },
            { id: "p2", score: 0 },
        ]);
    });

    it("computes publicView once per fanout and skips bots and disconnected players", () => {
        const publicViewSpy = vi.fn();
        const game = createCounterGame({ publicViewSpy });
        const stateRef: { current: unknown } = { current: null };
        const sent: string[] = [];

        const adapterCtx: GameAdapterContext = {
            persistGameSnapshot: () => {},
            getHostPlayerId: () => "p1",
            setGameTimer: () => {},
            getBotPlayerIds: () => ["bot_1"],
            isPlayerConnected: (id) => id === "p1",
        };
        const adapter = game.createAdapter("rps", stateRef, adapterCtx);

        adapter.initGame(
            [
                { id: "p1", name: "Alice" },
                { id: "p2", name: "Bob" },
                { id: "bot_1", name: "Ada Bot", isBot: true },
            ],
            "p1",
            () => {},
            (playerId) => sent.push(playerId),
        );

        expect(publicViewSpy).toHaveBeenCalledTimes(1);
        expect(sent).toEqual(["p1"]);
    });

    it("arms durable onTick timers and re-arms on resumeGame", async () => {
        const game = createCounterGame({ useTick: true });
        const stateRef: { current: unknown } = { current: null };
        let scheduledTick:
            | {
                  delayMs: number;
                  onElapsed: (b: BroadcastFn, s: SendToFn) => void;
              }
            | null = null;
        const adapterCtx: GameAdapterContext = {
            persistGameSnapshot: () => {},
            getHostPlayerId: () => "p1",
            setGameTimer: () => {},
            scheduleGameTimer: (delayMs, onElapsed) => {
                scheduledTick = { delayMs, onElapsed };
                return () => {
                    scheduledTick = null;
                };
            },
        };

        const adapter = game.createAdapter("rps", stateRef, adapterCtx);
        const sent: { playerId: string; msg: Record<string, unknown> }[] = [];
        const sendTo: SendToFn = (playerId, raw) =>
            sent.push({ playerId, msg: JSON.parse(raw) });

        adapter.initGame(
            [
                { id: "p1", name: "Alice" },
                { id: "p2", name: "Bob" },
            ],
            "p1",
            () => {},
            sendTo,
        );
        expect(scheduledTick).toBeNull();

        const move = await Effect.runPromise(
            adapter.decodeMessage({
                type: "counter:add",
                playerId: "p1",
                data: { amount: 1 },
            }),
        );
        adapter.processMessage(move, () => {}, sendTo);
        expect(scheduledTick).not.toBeNull();
        expect(scheduledTick!.delayMs).toBe(500);

        // Simulate hibernation + fresh adapter resumeGame
        scheduledTick = null;
        const resumedAdapter = game.createAdapter("rps", stateRef, adapterCtx);
        resumedAdapter.resumeGame?.(() => {}, sendTo);
        expect(scheduledTick).not.toBeNull();
        expect(scheduledTick!.delayMs).toBe(500);

        // Fire the tick
        const tickCallback = scheduledTick!.onElapsed;
        scheduledTick = null;
        tickCallback(() => {}, sendTo);

        const state = stateRef.current as CounterState;
        expect(state.phase).toBe("playing");
        expect(state.turnIndex).toBe(1);
    });

    it("executes multi-step bot actions via scheduleBotTimer and supports simulateBotGame", () => {
        const game = createCounterGame();
        const stateRef: { current: unknown } = { current: null };
        const scheduledBotRef: {
            current: {
                delayMs: number;
                onElapsed: (b: BroadcastFn, s: SendToFn) => void;
            } | null;
        } = { current: null };

        const adapterCtx: GameAdapterContext = {
            persistGameSnapshot: () => {},
            getHostPlayerId: () => "p1",
            setGameTimer: () => {},
            getBotPlayerIds: () => ["bot_1", "bot_2"],
            isPlayerConnected: (id) => id === "p1",
            scheduleBotTimer: (delayMs, onElapsed) => {
                scheduledBotRef.current = { delayMs, onElapsed };
                return () => {
                    scheduledBotRef.current = null;
                };
            },
        };

        const adapter = game.createAdapter("rps", stateRef, adapterCtx);
        const broadcasts: Record<string, unknown>[] = [];
        const broadcast: BroadcastFn = (raw) => broadcasts.push(JSON.parse(raw));

        adapter.initGame(
            [
                { id: "bot_1", name: "Ada Bot", isBot: true },
                { id: "bot_2", name: "Turing Bot", isBot: true },
            ],
            "p1",
            broadcast,
            () => {},
        );

        let steps = 0;
        while (scheduledBotRef.current && steps < 20) {
            const cb = scheduledBotRef.current.onElapsed;
            scheduledBotRef.current = null;
            cb(broadcast, () => {});
            steps += 1;
        }

        const finalState = stateRef.current as CounterState;
        expect(finalState.phase).toBe("game_over");
        expect(finalState.winnerId).not.toBeNull();
        expect(broadcasts.some((b) => b.type === "counter:game_over")).toBe(
            true,
        );

        // Deterministic simulateBotGame
        const sim1 = simulateBotGame(
            game,
            [
                { id: "b1", name: "Bot 1" },
                { id: "b2", name: "Bot 2" },
            ],
            { seed: 999 },
        );
        const sim2 = simulateBotGame(
            game,
            [
                { id: "b1", name: "Bot 1" },
                { id: "b2", name: "Bot 2" },
            ],
            { seed: 999 },
        );
        expect(sim1.finished).toBe(true);
        expect(sim1.gameOver).toBeDefined();
        expect(sim1.state).toEqual(sim2.state);
        expect(sim1.steps).toBe(sim2.steps);
    });

    it("enforces staleGuard version checks when enabled", async () => {
        const game = createCounterGame({ staleGuard: true });
        const stateRef: { current: unknown } = { current: null };
        const sent: { playerId: string; msg: Record<string, unknown> }[] = [];
        const sendTo: SendToFn = (playerId, raw) =>
            sent.push({ playerId, msg: JSON.parse(raw) });

        const adapter = game.createAdapter("rps", stateRef, {
            persistGameSnapshot: () => {},
            getHostPlayerId: () => "p1",
            setGameTimer: () => {},
        });

        adapter.initGame(
            [
                { id: "p1", name: "Alice" },
                { id: "p2", name: "Bob" },
            ],
            "p1",
            () => {},
            sendTo,
        );

        const initialVersion = sent[0].msg._v as number;
        expect(typeof initialVersion).toBe("number");

        sent.length = 0;
        const staleMsg = await Effect.runPromise(
            adapter.decodeMessage({
                type: "counter:add",
                playerId: "p1",
                expectedVersion: initialVersion + 1,
                data: { amount: 1 },
            }),
        );
        adapter.processMessage(staleMsg, () => {}, sendTo);
        expect(sent).toHaveLength(2);
        expect(sent[0]).toMatchObject({
            playerId: "p1",
            msg: {
                type: "counter:state",
                _v: initialVersion,
            },
        });
        expect(sent[1]).toEqual({
            playerId: "p1",
            msg: {
                type: "counter:error",
                data: { message: "The turn has changed. Choose again." },
            },
        });

        sent.length = 0;
        const freshMsg = await Effect.runPromise(
            adapter.decodeMessage({
                type: "counter:add",
                playerId: "p1",
                expectedVersion: initialVersion,
                data: { amount: 1 },
            }),
        );
        adapter.processMessage(freshMsg, () => {}, sendTo);
        expect(sent[0].msg.type).toBe("counter:state");
        const nextVersion = sent[0].msg._v as number;
        expect(nextVersion).not.toBe(initialVersion);

        sent.length = 0;
        const restarted = game.createAdapter("rps", stateRef, {
            persistGameSnapshot: () => {},
            getHostPlayerId: () => "p1",
            setGameTimer: () => {},
        });
        const afterRestart = await Effect.runPromise(
            restarted.decodeMessage({
                type: "counter:add",
                playerId: "p2",
                expectedVersion: nextVersion,
                data: { amount: 1 },
            }),
        );
        restarted.processMessage(afterRestart, () => {}, sendTo);
        expect(sent.map((entry) => entry.msg.type)).not.toContain(
            "counter:error",
        );
        expect(sent[0].msg.type).toBe("counter:state");
    });
});
