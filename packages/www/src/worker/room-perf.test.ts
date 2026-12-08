import { Schema } from "effect";
import { afterAll, describe, expect, it } from "vitest";

import { serverMessageSchema } from "~/game";
import type { PokerActionType, PokerPlayerView } from "~/game/poker/schemas";
import type { RpsPlayerView } from "~/game/rps/schemas";
import type { SpicyPlayerView } from "~/game/spicy/views";
import {
    computeLatencyStats,
    connectFastClient,
    connectFastDisplay,
    formatPerfTable,
    instrumentRoom,
    readRoomCounters,
    resetRoomCounters,
    withPerfRoom,
    type FastDisplayClient,
    type FastRoomClient,
    type ScenarioResult,
} from "./test-utils/perf-harness";

const results: ScenarioResult[] = [];

function round2(value: number): number {
    return Math.round(value * 100) / 100;
}

async function joinPlayer(
    client: FastRoomClient,
    playerId: string,
    playerName = playerId,
): Promise<string> {
    const since = client.cursor();
    client.send({
        type: "join",
        playerId,
        playerName,
        data: {},
    });
    const message = await client.waitForMessage(
        (entry) => entry.type === "room_session",
        { since },
    );
    const session = Schema.decodeUnknownSync(serverMessageSchema)(message);
    if (session.type !== "room_session") {
        throw new Error("Expected room_session");
    }
    return session.data.sessionToken;
}

async function selectGame(
    host: FastRoomClient,
    hostId: string,
    gameType: string,
): Promise<void> {
    const since = host.cursor();
    host.send({
        type: "select_game",
        playerId: hostId,
        playerName: hostId,
        data: { gameType },
    });
    await host.waitForMessage(
        (entry) =>
            entry.type === "room_state" &&
            entry.data.selectedGameType === gameType,
        { since },
    );
}

async function startGame(
    host: FastRoomClient,
    hostId: string,
): Promise<string> {
    const since = host.cursor();
    host.send({
        type: "start",
        playerId: hostId,
        playerName: hostId,
        data: {},
    });
    const message = await host.waitForMessage(
        (entry) =>
            entry.type === "room_state" && entry.data.phase === "playing",
        { since },
    );
    const parsed = Schema.decodeUnknownSync(serverMessageSchema)(message);
    if (parsed.type !== "room_state" || !parsed.data.gameSessionId) {
        throw new Error("Expected active game session after start");
    }
    return parsed.data.gameSessionId;
}

function latestMessageOfType<T>(
    client: FastRoomClient,
    type: string,
): T | null {
    for (let i = client.messages.length - 1; i >= 0; i -= 1) {
        const msg = client.messages[i];
        if (msg.type === type) {
            return msg.data as unknown as T;
        }
    }
    return null;
}

function closeAll(
    players: readonly FastRoomClient[],
    displays: readonly FastDisplayClient[] = [],
) {
    for (const client of players) {
        client.close();
    }
    for (const display of displays) {
        display.close();
    }
}

describe("GameRoom DO performance & cost-counter benchmarks", () => {
    afterAll(() => {
        console.log(formatPerfTable(results));
        console.log("__PERF_JSON_BEGIN__");
        console.log(JSON.stringify({ scenarios: results }));
        console.log("__PERF_JSON_END__");
    });

    it("1. room_lifecycle_8p_display", async () => {
        const roomId = `perf-lifecycle-${crypto.randomUUID()}`;
        await instrumentRoom(roomId);

        const display = await connectFastDisplay(roomId);
        const players: FastRoomClient[] = [];
        const allPlayerSockets: FastRoomClient[] = [];
        const samplesMs: number[] = [];

        try {
            for (let i = 1; i <= 8; i += 1) {
                const client = await connectFastClient(roomId);
                players.push(client);
                allPlayerSockets.push(client);
            }

            const countersBeforeJoins = await readRoomCounters(
                roomId,
                allPlayerSockets,
                [display],
            );

            for (let i = 0; i < 8; i += 1) {
                const playerId = `p${i + 1}`;
                const t0 = performance.now();
                await joinPlayer(players[i], playerId, `Player ${i + 1}`);
                samplesMs.push(performance.now() - t0);
            }

            const countersAfterJoins = await readRoomCounters(
                roomId,
                allPlayerSockets,
                [display],
            );
            const sqlWritesForJoins =
                countersAfterJoins.sqlWrites - countersBeforeJoins.sqlWrites;

            // select_game("six_nimmt") (supports 2-10 players; spicy maxPlayers is 6)
            {
                const t0 = performance.now();
                await selectGame(players[0], "p1", "six_nimmt");
                samplesMs.push(performance.now() - t0);
            }

            // start
            {
                const stateSince = players[0].cursor();
                const t0 = performance.now();
                await startGame(players[0], "p1");
                await players[0].waitForMessage(
                    (msg) => msg.type === "six_nimmt:state",
                    { since: stateSince },
                );
                samplesMs.push(performance.now() - t0);
            }

            // 1 player (p2) disconnects
            {
                const p1Since = players[0].cursor();
                const t0 = performance.now();
                players[1].close(1000, "simulated disconnect");
                await players[0].waitForMessage(
                    (msg) => {
                        if (msg.type !== "room_state") return false;
                        const recovery = msg.data.recovery as
                            | { offline?: Array<{ playerId: string }> }
                            | undefined;
                        return Boolean(
                            recovery?.offline?.some(
                                (entry) => entry.playerId === "p2",
                            ),
                        );
                    },
                    { since: p1Since },
                );
                samplesMs.push(performance.now() - t0);
            }

            // p2 reconnects and identifies
            {
                const t0 = performance.now();
                const reconnected = await connectFastClient(roomId);
                allPlayerSockets.push(reconnected);
                players[1] = reconnected;
                const since = reconnected.cursor();
                reconnected.send({
                    type: "identify",
                    playerId: "p2",
                    playerName: "Player 2",
                    data: {},
                });
                await reconnected.waitForMessage(
                    (msg) => msg.type === "room_ready",
                    { since },
                );
                samplesMs.push(performance.now() - t0);
            }

            // 1 player (p3) leaves
            {
                const p1Since = players[0].cursor();
                const t0 = performance.now();
                players[2].send({
                    type: "leave",
                    playerId: "p3",
                    playerName: "Player 3",
                    data: {},
                });
                await players[0].waitForMessage(
                    (msg) =>
                        msg.type === "room_state" &&
                        Array.isArray(msg.data.players) &&
                        msg.data.players.length === 7,
                    { since: p1Since },
                );
                samplesMs.push(performance.now() - t0);
            }

            // host returns to lobby
            {
                const p1Since = players[0].cursor();
                const t0 = performance.now();
                players[0].send({
                    type: "return_to_lobby",
                    playerId: "p1",
                    playerName: "Player 1",
                    data: {},
                });
                await players[0].waitForMessage(
                    (msg) =>
                        msg.type === "room_state" &&
                        msg.data.phase === "lobby",
                    { since: p1Since },
                );
                samplesMs.push(performance.now() - t0);
            }

            const counters = await readRoomCounters(
                roomId,
                allPlayerSockets,
                [display],
            );
            const latency = computeLatencyStats(samplesMs);

            expect(counters.sqlExecs).toBeGreaterThan(0);
            expect(counters.sqlWrites).toBeGreaterThan(0);
            expect(counters.playerWsFrames).toBeGreaterThan(0);
            expect(counters.displayWsFrames).toBeGreaterThan(0);
            expect(counters.attachmentWrites).toBeGreaterThan(0);

            results.push({
                name: "room_lifecycle_8p_display",
                description:
                    "8p + display: join x8 -> select six_nimmt -> start -> disconnect/identify -> leave -> return_to_lobby",
                counters,
                latency,
                perOpCounters: {
                    sqlWritesPerJoin: round2(sqlWritesForJoins / 8),
                    displayFramesTotal: counters.displayWsFrames,
                    playerFramesTotal: counters.playerWsFrames,
                },
            });
        } finally {
            closeAll(allPlayerSockets, [display]);
        }
    });

    it("2. hotpath_spicy_moves", async () => {
        const roomId = `perf-spicy-${crypto.randomUUID()}`;
        await instrumentRoom(roomId);

        const display = await connectFastDisplay(roomId);
        const players: FastRoomClient[] = [];
        const playerIds = ["p1", "p2", "p3", "p4", "p5", "p6"];

        try {
            for (const id of playerIds) {
                const client = await connectFastClient(roomId);
                await joinPlayer(client, id, id);
                players.push(client);
            }

            const clientById = new Map<string, FastRoomClient>(
                playerIds.map((id, i) => [id, players[i]]),
            );

            await selectGame(players[0], "p1", "spicy");
            const initialCursors = players.map((p) => p.cursor());
            await startGame(players[0], "p1");
            await Promise.all(
                players.map((p, i) =>
                    p.waitForMessage((m) => m.type === "spicy:state", {
                        since: initialCursors[i],
                    }),
                ),
            );

            await resetRoomCounters(roomId, players, [display]);

            const totalMoves = 60;
            const samplesMs: number[] = [];

            for (let move = 0; move < totalMoves; move += 1) {
                const sampleView = latestMessageOfType<SpicyPlayerView>(
                    players[0],
                    "spicy:state",
                );
                if (!sampleView) {
                    throw new Error("Missing spicy:state view");
                }

                if (sampleView.phase === "game_over") {
                    const lobbySince = players[0].cursor();
                    players[0].send({
                        type: "return_to_lobby",
                        playerId: "p1",
                        playerName: "p1",
                        data: {},
                    });
                    await players[0].waitForMessage(
                        (m) =>
                            m.type === "room_state" && m.data.phase === "lobby",
                        { since: lobbySince },
                    );
                    await selectGame(players[0], "p1", "spicy");
                    const cursors = players.map((p) => p.cursor());
                    await startGame(players[0], "p1");
                    await Promise.all(
                        players.map((p, i) =>
                            p.waitForMessage((m) => m.type === "spicy:state", {
                                since: cursors[i],
                            }),
                        ),
                    );
                }

                const views = new Map<string, SpicyPlayerView>();
                for (const id of playerIds) {
                    const view = latestMessageOfType<SpicyPlayerView>(
                        clientById.get(id)!,
                        "spicy:state",
                    );
                    if (view) views.set(id, view);
                }

                const anyView = views.get("p1")!;
                let actorId: string;
                let payload: Record<string, unknown>;

                if (anyView.phase === "last_card_window") {
                    const confirmer = playerIds.find(
                        (id) => views.get(id)?.canConfirmLastCard,
                    );
                    const challenger = playerIds.find(
                        (id) => views.get(id)?.canChallenge,
                    );
                    if (confirmer) {
                        actorId = confirmer;
                        payload = {
                            type: "spicy:confirm_last_card",
                            playerId: actorId,
                            playerName: actorId,
                            data: {},
                        };
                    } else if (challenger) {
                        actorId = challenger;
                        payload = {
                            type: "spicy:challenge",
                            playerId: actorId,
                            playerName: actorId,
                            data: { trait: "number" },
                        };
                    } else {
                        throw new Error(
                            "No valid actor in spicy last_card_window",
                        );
                    }
                } else if (anyView.stackTop !== null && move % 4 === 3) {
                    const challenger = playerIds.find(
                        (id) => views.get(id)?.canChallenge,
                    );
                    if (!challenger) {
                        throw new Error("Expected an eligible spicy challenger");
                    }
                    actorId = challenger;
                    payload = {
                        type: "spicy:challenge",
                        playerId: actorId,
                        playerName: actorId,
                        data: { trait: move % 8 === 3 ? "number" : "spice" },
                    };
                } else {
                    actorId = anyView.currentPlayerId;
                    const actorView = views.get(actorId)!;
                    const card = actorView.myHand[0];
                    const number = actorView.allowedDeclarationNumbers[0];
                    const spice = actorView.allowedDeclarationSpices[0];

                    if (
                        actorView.canPlayCard &&
                        card &&
                        number !== undefined &&
                        spice !== undefined &&
                        move % 5 !== 4
                    ) {
                        payload = {
                            type: "spicy:play_card",
                            playerId: actorId,
                            playerName: actorId,
                            data: {
                                cardId: card.id,
                                declaredNumber: number,
                                declaredSpice: spice,
                            },
                        };
                    } else {
                        payload = {
                            type: "spicy:pass",
                            playerId: actorId,
                            playerName: actorId,
                            data: {},
                        };
                    }
                }

                const cursors = players.map((p) => p.cursor());
                const actorClient = clientById.get(actorId)!;
                const actorIndex = playerIds.indexOf(actorId);

                const t0 = performance.now();
                actorClient.send(payload);
                await actorClient.waitForMessage(
                    (m) => m.type === "spicy:state",
                    { since: cursors[actorIndex] },
                );
                samplesMs.push(performance.now() - t0);

                await Promise.all(
                    players.map((p, i) =>
                        p.waitForMessage((m) => m.type === "spicy:state", {
                            since: cursors[i],
                        }),
                    ),
                );
            }

            const counters = await readRoomCounters(
                roomId,
                players,
                [display],
            );
            const latency = computeLatencyStats(samplesMs);

            expect(latency.count).toBe(totalMoves);
            expect(counters.sqlWrites).toBeGreaterThan(0);
            expect(counters.playerWsFrames).toBeGreaterThan(0);
            expect(counters.displayWsFrames).toBeGreaterThan(0);

            results.push({
                name: "hotpath_spicy_moves",
                description:
                    "6p + display playing Spicy: 60 valid play_card/pass/challenge moves",
                counters,
                latency,
                perOpCounters: {
                    sqlExecsPerMove: round2(counters.sqlExecs / totalMoves),
                    sqlWritesPerMove: round2(counters.sqlWrites / totalMoves),
                    sqlBytesPerMove: round2(
                        counters.sqlBytesWritten / totalMoves,
                    ),
                    playerWsFramesPerMove: round2(
                        counters.playerWsFrames / totalMoves,
                    ),
                    displayWsFramesPerMove: round2(
                        counters.displayWsFrames / totalMoves,
                    ),
                },
            });
        } finally {
            closeAll(players, [display]);
        }
    });

    it("3. hotpath_poker_moves", async () => {
        const roomId = `perf-poker-${crypto.randomUUID()}`;
        await instrumentRoom(roomId);

        const display = await connectFastDisplay(roomId);
        const players: FastRoomClient[] = [];
        const playerIds = ["p1", "p2", "p3", "p4", "p5", "p6"];

        try {
            for (const id of playerIds) {
                const client = await connectFastClient(roomId);
                await joinPlayer(client, id, id);
                players.push(client);
            }

            const clientById = new Map<string, FastRoomClient>(
                playerIds.map((id, i) => [id, players[i]]),
            );

            await selectGame(players[0], "p1", "poker");
            const initialCursors = players.map((p) => p.cursor());
            await startGame(players[0], "p1");
            await Promise.all(
                players.map((p, i) =>
                    p.waitForMessage((m) => m.type === "poker:state", {
                        since: initialCursors[i],
                    }),
                ),
            );

            await resetRoomCounters(roomId, players, [display]);

            const totalMoves = 60;
            const samplesMs: number[] = [];

            for (let move = 0; move < totalMoves; move += 1) {
                let currentView = latestMessageOfType<PokerPlayerView>(
                    players[0],
                    "poker:state",
                );
                if (!currentView) {
                    throw new Error("Missing poker:state view");
                }

                if (currentView.street === "hand_over") {
                    const prevHand = currentView.handNumber;
                    const cursors = players.map((p) => p.cursor());
                    await Promise.all(
                        players.map((p, i) =>
                            p.waitForMessage(
                                (m) => {
                                    if (m.type !== "poker:state") return false;
                                    const v =
                                        m.data as unknown as PokerPlayerView;
                                    return (
                                        v.handNumber > prevHand &&
                                        v.street !== "hand_over"
                                    );
                                },
                                { since: cursors[i], timeoutMs: 12_000 },
                            ),
                        ),
                    );
                    currentView = latestMessageOfType<PokerPlayerView>(
                        players[0],
                        "poker:state",
                    )!;
                }

                if (
                    currentView.street === "tournament_over" ||
                    !currentView.actingPlayerId
                ) {
                    const lobbySince = players[0].cursor();
                    players[0].send({
                        type: "return_to_lobby",
                        playerId: "p1",
                        playerName: "p1",
                        data: {},
                    });
                    await players[0].waitForMessage(
                        (m) =>
                            m.type === "room_state" && m.data.phase === "lobby",
                        { since: lobbySince },
                    );
                    await selectGame(players[0], "p1", "poker");
                    const cursors = players.map((p) => p.cursor());
                    await startGame(players[0], "p1");
                    await Promise.all(
                        players.map((p, i) =>
                            p.waitForMessage((m) => m.type === "poker:state", {
                                since: cursors[i],
                            }),
                        ),
                    );
                    currentView = latestMessageOfType<PokerPlayerView>(
                        players[0],
                        "poker:state",
                    )!;
                }

                const actorId = currentView.actingPlayerId;
                if (!actorId) {
                    throw new Error(
                        `No actingPlayerId on street=${currentView.street}`,
                    );
                }

                const actorClient = clientById.get(actorId)!;
                const actorIndex = playerIds.indexOf(actorId);
                const actorView = latestMessageOfType<PokerPlayerView>(
                    actorClient,
                    "poker:state",
                )!;

                const legal = actorView.legalActions;
                let chosen: PokerActionType;
                if (legal.includes("check")) {
                    chosen = "check";
                } else if (legal.includes("call")) {
                    chosen = "call";
                } else if (legal.includes("fold")) {
                    chosen = "fold";
                } else if (legal.includes("all_in")) {
                    chosen = "all_in";
                } else {
                    throw new Error(
                        `Unexpected legal actions for ${actorId}: ${legal.join(",")}`,
                    );
                }

                const cursors = players.map((p) => p.cursor());
                const t0 = performance.now();
                actorClient.send({
                    type: "poker:act",
                    playerId: actorId,
                    playerName: actorId,
                    data: { type: chosen },
                });
                await actorClient.waitForMessage(
                    (m) => m.type === "poker:state",
                    { since: cursors[actorIndex] },
                );
                samplesMs.push(performance.now() - t0);

                await Promise.all(
                    players.map((p, i) =>
                        p.waitForMessage((m) => m.type === "poker:state", {
                            since: cursors[i],
                        }),
                    ),
                );
            }

            const counters = await readRoomCounters(
                roomId,
                players,
                [display],
            );
            const latency = computeLatencyStats(samplesMs);

            expect(latency.count).toBe(totalMoves);
            expect(counters.sqlWrites).toBeGreaterThan(0);
            expect(counters.playerWsFrames).toBeGreaterThan(0);
            expect(counters.displayWsFrames).toBeGreaterThan(0);

            results.push({
                name: "hotpath_poker_moves",
                description:
                    "6p + display playing Texas Hold'em: 60 valid poker:act moves",
                counters,
                latency,
                perOpCounters: {
                    sqlExecsPerMove: round2(counters.sqlExecs / totalMoves),
                    sqlWritesPerMove: round2(counters.sqlWrites / totalMoves),
                    sqlBytesPerMove: round2(
                        counters.sqlBytesWritten / totalMoves,
                    ),
                    playerWsFramesPerMove: round2(
                        counters.playerWsFrames / totalMoves,
                    ),
                    displayWsFramesPerMove: round2(
                        counters.displayWsFrames / totalMoves,
                    ),
                },
            });
        } finally {
            closeAll(players, [display]);
        }
    });

    it("4. hotpath_rps_moves", async () => {
        const roomId = `perf-rps-ws-${crypto.randomUUID()}`;
        await instrumentRoom(roomId);

        const players: FastRoomClient[] = [];
        const playerIds = ["p1", "p2", "p3", "p4"];

        try {
            for (const id of playerIds) {
                const client = await connectFastClient(roomId);
                await joinPlayer(client, id, id);
                players.push(client);
            }

            await selectGame(players[0], "p1", "rps");
            const startCursor = players[0].cursor();
            await startGame(players[0], "p1");
            const initialMsg = await players[0].waitForMessage(
                (msg) => msg.type === "rps:state",
                { since: startCursor },
            );
            const initialView = initialMsg.data as unknown as RpsPlayerView;
            const round1Matches = initialView.rounds[0]?.matches ?? [];
            expect(round1Matches).toHaveLength(2);

            const clientById = new Map(
                playerIds.map((id, i) => [id, players[i]]),
            );

            await resetRoomCounters(roomId, players);

            const samplesMs: number[] = [];

            const sendThrow = async (
                playerId: string,
                choice: "rock" | "paper" | "scissors",
            ) => {
                const client = clientById.get(playerId)!;
                const since = client.cursor();
                const t0 = performance.now();
                client.send({
                    type: "rps:throw",
                    playerId,
                    playerName: playerId,
                    data: { choice },
                });
                await client.waitForMessage(
                    (msg) => msg.type === "rps:state",
                    { since },
                );
                samplesMs.push(performance.now() - t0);
            };

            const sendNextRound = async (hostId: string) => {
                const client = clientById.get(hostId)!;
                const since = client.cursor();
                const t0 = performance.now();
                client.send({
                    type: "rps:next_round",
                    playerId: hostId,
                    playerName: hostId,
                    data: {},
                });
                await client.waitForMessage(
                    (msg) => msg.type === "rps:state",
                    { since },
                );
                samplesMs.push(performance.now() - t0);
            };

            // Round 1: 4 tie throws per match (16 cmds)
            const tieChoices = ["rock", "paper", "scissors", "rock"] as const;
            for (const choice of tieChoices) {
                for (const match of round1Matches) {
                    await sendThrow(match.player1.id, choice);
                    await sendThrow(match.player2.id, choice);
                }
            }

            // Round 1: 2 decisive wins per match for player1 (8 cmds -> round_results)
            for (let win = 0; win < 2; win += 1) {
                for (const match of round1Matches) {
                    await sendThrow(match.player1.id, "rock");
                    await sendThrow(match.player2.id, "scissors");
                }
            }

            // Host advances to Round 2 finals (1 cmd -> 25 total)
            await sendNextRound("p1");

            const finalists = round1Matches.map((match) => match.player1.id);

            // Round 2 finals: 7 tie throws (14 cmds -> 39 total) + 1 throw (40 total)
            for (let i = 0; i < 7; i += 1) {
                const choice = tieChoices[i % tieChoices.length];
                await sendThrow(finalists[0], choice);
                await sendThrow(finalists[1], choice);
            }
            await sendThrow(finalists[0], "rock");

            const counters = await readRoomCounters(roomId, players);
            const latency = computeLatencyStats(samplesMs);
            const totalCmds = samplesMs.length;

            expect(totalCmds).toBe(40);
            expect(counters.sqlWrites).toBeGreaterThan(0);
            expect(counters.playerWsFrames).toBeGreaterThan(0);

            results.push({
                name: "hotpath_rps_moves",
                description:
                    "4p RPS over WS: 40 valid rps:throw + rps:next_round commands",
                counters,
                latency,
                perOpCounters: {
                    sqlExecsPerCmd: round2(counters.sqlExecs / totalCmds),
                    sqlWritesPerCmd: round2(counters.sqlWrites / totalCmds),
                    sqlBytesPerCmd: round2(
                        counters.sqlBytesWritten / totalCmds,
                    ),
                    playerWsFramesPerCmd: round2(
                        counters.playerWsFrames / totalCmds,
                    ),
                },
            });
        } finally {
            closeAll(players);
        }
    });

    it("5. idle_heartbeat_8p", async () => {
        const roomId = `perf-heartbeat-${crypto.randomUUID()}`;
        await instrumentRoom(roomId);

        const players: FastRoomClient[] = [];
        try {
            for (let i = 1; i <= 8; i += 1) {
                const client = await connectFastClient(roomId);
                await joinPlayer(client, `p${i}`, `Player ${i}`);
                players.push(client);
            }

            await resetRoomCounters(roomId, players);

            const samplesMs: number[] = [];
            for (let round = 0; round < 5; round += 1) {
                for (let i = 0; i < players.length; i += 1) {
                    const client = players[i];
                    const since = client.cursor();
                    const t0 = performance.now();
                    client.sendText('{"type":"room_ping"}');
                    await client.waitForMessage(
                        (m) => m.type === "room_pong",
                        { since },
                    );
                    samplesMs.push(performance.now() - t0);
                }
            }

            const counters = await readRoomCounters(roomId, players);
            const latency = computeLatencyStats(samplesMs);

            expect(latency.count).toBe(40);
            expect(counters.attachmentWrites).toBe(0);
            expect(counters.alarmGets + counters.alarmSets).toBe(0);

            results.push({
                name: "idle_heartbeat_8p",
                description:
                    "8 joined players sending room_ping x5 rounds (40 pings)",
                counters,
                latency,
                perOpCounters: {
                    alarmGetsPerPing: round2(counters.alarmGets / 40),
                    alarmSetsPerPing: round2(counters.alarmSets / 40),
                    attachmentWritesPerPing: round2(
                        counters.attachmentWrites / 40,
                    ),
                },
            });
        } finally {
            closeAll(players);
        }
    });

    it("6. disconnect_hibernate_resume", async () => {
        const roomId = `perf-hibernate-${crypto.randomUUID()}`;
        await instrumentRoom(roomId);

        const display = await connectFastDisplay(roomId);
        const players: FastRoomClient[] = [];
        const allPlayerSockets: FastRoomClient[] = [];
        const playerIds = ["p1", "p2", "p3", "p4", "p5", "p6"];

        try {
            for (const id of playerIds) {
                const client = await connectFastClient(roomId);
                await joinPlayer(client, id, id);
                players.push(client);
                allPlayerSockets.push(client);
            }

            await selectGame(players[0], "p1", "spicy");
            const startCursors = players.map((p) => p.cursor());
            await startGame(players[0], "p1");
            await Promise.all(
                players.map((p, i) =>
                    p.waitForMessage((m) => m.type === "spicy:state", {
                        since: startCursors[i],
                    }),
                ),
            );

            await resetRoomCounters(roomId, allPlayerSockets, [display]);

            const samplesMs: number[] = [];

            // Disconnect players 1..5
            for (let i = 0; i < 5; i += 1) {
                const nextPlayer = players[i + 1];
                const since = nextPlayer.cursor();
                const disconnectedId = playerIds[i];
                const t0 = performance.now();
                players[i].close(1000, "player disconnect");
                await nextPlayer.waitForMessage(
                    (msg) => {
                        if (msg.type !== "room_state") return false;
                        const recovery = msg.data.recovery as
                            | { offline?: Array<{ playerId: string }> }
                            | undefined;
                        return Boolean(
                            recovery?.offline?.some(
                                (entry) => entry.playerId === disconnectedId,
                            ),
                        );
                    },
                    { since },
                );
                samplesMs.push(performance.now() - t0);
            }

            // Disconnect last player -> triggers hibernateRoom()
            {
                const displaySince = display.cursor();
                const t0 = performance.now();
                players[5].close(1000, "last player disconnect");
                await display.waitForMessage(
                    (msg) =>
                        msg.type === "display:state" &&
                        msg.data.phase === "hibernated",
                    { since: displaySince },
                );
                samplesMs.push(performance.now() - t0);
            }

            // p1 reconnects and identifies
            let reconnectedP1: FastRoomClient;
            {
                const t0 = performance.now();
                reconnectedP1 = await connectFastClient(roomId);
                allPlayerSockets.push(reconnectedP1);
                const since = reconnectedP1.cursor();
                reconnectedP1.send({
                    type: "identify",
                    playerId: "p1",
                    playerName: "p1",
                    data: {},
                });
                await reconnectedP1.waitForMessage(
                    (msg) => msg.type === "room_ready",
                    { since },
                );
                samplesMs.push(performance.now() - t0);
            }

            // p1 sends resume_room
            {
                const since = reconnectedP1.cursor();
                const t0 = performance.now();
                reconnectedP1.send({
                    type: "resume_room",
                    playerId: "p1",
                    playerName: "p1",
                    data: {},
                });
                await reconnectedP1.waitForMessage(
                    (msg) =>
                        msg.type === "room_state" &&
                        msg.data.phase === "playing",
                    { since },
                );
                samplesMs.push(performance.now() - t0);
            }

            const counters = await readRoomCounters(
                roomId,
                allPlayerSockets,
                [display],
            );
            const latency = computeLatencyStats(samplesMs);

            expect(latency.count).toBe(8);
            expect(counters.sqlWrites).toBeGreaterThan(0);
            expect(counters.displayWsFrames).toBeGreaterThan(0);
            expect(counters.alarmSets).toBeGreaterThan(0);

            results.push({
                name: "disconnect_hibernate_resume",
                description:
                    "6p + display active game -> 6 disconnects (hibernate) -> identify -> resume_room",
                counters,
                latency,
                perOpCounters: {
                    sqlWritesTotal: counters.sqlWrites,
                    displayFramesTotal: counters.displayWsFrames,
                    alarmOpsTotal:
                        counters.alarmGets +
                        counters.alarmSets +
                        counters.alarmDeletes,
                },
            });
        } finally {
            closeAll(allPlayerSockets, [display]);
        }
    });

    it("7. cold_reload_50x", async () => {
        const roomId = `perf-cold-reload-${crypto.randomUUID()}`;
        await instrumentRoom(roomId);

        const players: FastRoomClient[] = [];
        const playerIds = ["p1", "p2", "p3", "p4", "p5", "p6"];

        try {
            for (const id of playerIds) {
                const client = await connectFastClient(roomId);
                await joinPlayer(client, id, id);
                players.push(client);
            }

            await selectGame(players[0], "p1", "spicy");
            const startCursors = players.map((p) => p.cursor());
            await startGame(players[0], "p1");
            await Promise.all(
                players.map((p, i) =>
                    p.waitForMessage((m) => m.type === "spicy:state", {
                        since: startCursors[i],
                    }),
                ),
            );

            await resetRoomCounters(roomId, players);

            const iterations = 50;
            const samplesMs = await withPerfRoom(roomId, (_ctx, room) => {
                const samples: number[] = [];
                for (let i = 0; i < iterations; i += 1) {
                    const t0 = performance.now();
                    room.clearCachedAdapter();
                    room.gameStateHolder.current = null;
                    room.loadPersistedState();
                    samples.push(performance.now() - t0);
                }
                return samples;
            });

            const counters = await readRoomCounters(roomId, players);
            const latency = computeLatencyStats(samplesMs);

            expect(latency.count).toBe(iterations);
            expect(counters.sqlReads).toBeGreaterThan(0);
            expect(counters.sqlExecs).toBeGreaterThanOrEqual(iterations);

            results.push({
                name: "cold_reload_50x",
                description:
                    "6p active Spicy persisted in SQLite: clearCachedAdapter + loadPersistedState x50",
                counters,
                latency,
                perOpCounters: {
                    sqlExecsPerReload: round2(counters.sqlExecs / iterations),
                    sqlReadsPerReload: round2(counters.sqlReads / iterations),
                },
            });
        } finally {
            closeAll(players);
        }
    });
});
