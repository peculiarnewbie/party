import { describe, expect, it } from "vitest";

import type { RpsPlayerView } from "~/game/rps/schemas";
import {
    type MessageEnvelope,
    type TestRoomClient,
    connectClient,
    sleep,
    withRoom,
} from "./test-utils/room-e2e";

function isRoomStateMessage(
    message: MessageEnvelope,
): message is MessageEnvelope & { type: "room_state" } {
    return message.type === "room_state";
}

function isRpsStateMessage(
    message: MessageEnvelope,
): message is MessageEnvelope & {
    type: "rps:state";
    data: RpsPlayerView;
} {
    return message.type === "rps:state";
}

function isRpsActionMessage(
    message: MessageEnvelope,
): message is MessageEnvelope & { type: "rps:action"; data: { type: string } } {
    return message.type === "rps:action";
}

function isRpsErrorMessage(
    message: MessageEnvelope,
): message is MessageEnvelope & { type: "rps:error"; data: { message: string } } {
    return message.type === "rps:error";
}

function isRpsGameOverMessage(
    message: MessageEnvelope,
): message is MessageEnvelope & {
    type: "rps:game_over";
    data: { winnerId: string | null };
} {
    return message.type === "rps:game_over";
}

async function joinRoom(
    client: TestRoomClient,
    playerId: string,
    playerName: string,
) {
    const cursor = client.cursor();
    client.send({ type: "join", playerId, playerName, data: {} });
    await client.waitForMessage(
        (message) =>
            isRoomStateMessage(message) &&
            Array.isArray(message.data.players) &&
            message.data.players.some(
                (player: { id: string }) => player.id === playerId,
            ),
        { since: cursor },
    );
}

async function selectGame(
    client: TestRoomClient,
    playerId: string,
    playerName: string,
    gameType: string,
) {
    const cursor = client.cursor();
    client.send({
        type: "select_game",
        playerId,
        playerName,
        data: { gameType },
    });
    await client.waitForMessage(
        (message) =>
            isRoomStateMessage(message) &&
            message.data.selectedGameType === gameType,
        { since: cursor },
    );
}

function startGame(
    client: TestRoomClient,
    playerId: string,
    playerName: string,
) {
    client.send({ type: "start", playerId, playerName, data: {} });
}

function sendThrow(
    client: TestRoomClient,
    playerId: string,
    playerName: string,
    choice: "rock" | "paper" | "scissors",
) {
    client.send({ type: "rps:throw", playerId, playerName, data: { choice } });
}

function sendNextRound(
    client: TestRoomClient,
    playerId: string,
    playerName: string,
) {
    client.send({ type: "rps:next_round", playerId, playerName, data: {} });
}

function sendSetBestOf(
    client: TestRoomClient,
    playerId: string,
    playerName: string,
    bestOf: 1 | 3 | 5,
) {
    client.send({
        type: "rps:set_best_of",
        playerId,
        playerName,
        data: { bestOf },
    });
}

function getLatestView(client: TestRoomClient): RpsPlayerView | null {
    for (let i = client.messages.length - 1; i >= 0; i--) {
        const msg = client.messages[i];
        if (isRpsStateMessage(msg)) {
            return msg.data;
        }
    }
    return null;
}

let roomCounter = 0;
function nextRoomId() {
    return `rps-room-${roomCounter++}`;
}

const PLAYER_COUNT = 8;
const PLAYERS = Array.from({ length: PLAYER_COUNT }, (_, i) => ({
    id: `p${i}`,
    name: `Player ${i}`,
}));

describe("GameRoom RPS sequences", () => {
    it("persists player identity in hibernatable socket attachments", async () => {
        const roomId = nextRoomId();
        const { client } = await connectClient(roomId);

        try {
            const cursor = client.cursor();
            client.send({
                type: "join",
                playerId: "p1",
                playerName: "Alice",
                data: {},
            });
            await client.waitForMessage(
                (message) =>
                    isRoomStateMessage(message) &&
                    Array.isArray(message.data.players) &&
                    message.data.players.some(
                        (player: { id: string }) => player.id === "p1",
                    ),
                { since: cursor },
            );

            const attachments = await withRoom(roomId, (ctx) =>
                ctx.getWebSockets().map((ws) => ws.deserializeAttachment()),
            );

            expect(attachments).toContainEqual({
                id: expect.any(String),
                playerId: "p1",
                authenticated: true,
            });
        } finally {
            client.close();
        }
    });

    it(
        "runs a full 8-player tournament with bestOf=1 over WebSockets",
        { timeout: 15000 },
        async () => {
            const roomId = nextRoomId();
            const clients: TestRoomClient[] = [];

            try {
                for (const player of PLAYERS) {
                    const { client } = await connectClient(roomId);
                    clients.push(client);
                    await joinRoom(client, player.id, player.name);
                }

                const host = clients[0];
                await selectGame(host, "p0", "Player 0", "rps");
                const startCursor = host.cursor();
                startGame(host, "p0", "Player 0");
                await host.waitForMessage(isRpsStateMessage, {
                    since: startCursor,
                });

                const bestOfCursor = host.cursor();
                sendSetBestOf(host, "p0", "Player 0", 1);
                await host.waitForMessage(
                    (m) =>
                        isRpsActionMessage(m) &&
                        m.data.type === "best_of_changed",
                    { since: bestOfCursor },
                );

                while (true) {
                    const view = getLatestView(host);
                    expect(view).not.toBeNull();
                    if (!view || view.phase === "tournament_over") break;

                    if (view.phase === "round_results") {
                        const nextCursor = host.cursor();
                        sendNextRound(host, "p0", "Player 0");
                        await host.waitForMessage(
                            (m) =>
                                isRpsStateMessage(m) &&
                                m.data.phase === "throwing",
                            { since: nextCursor },
                        );
                        continue;
                    }

                    const currentRound = view.rounds.find(
                        (r) => r.roundNumber === view.currentRound,
                    );
                    expect(currentRound).toBeDefined();

                    for (const match of currentRound!.matches) {
                        if (match.status !== "active") continue;
                        const p1Idx = PLAYERS.findIndex(
                            (p) => p.id === match.player1.id,
                        );
                        const p2Idx = PLAYERS.findIndex(
                            (p) => p.id === match.player2.id,
                        );
                        const c1Cursor = clients[p1Idx].cursor();
                        sendThrow(
                            clients[p1Idx],
                            PLAYERS[p1Idx].id,
                            PLAYERS[p1Idx].name,
                            "rock",
                        );
                        await clients[p1Idx].waitForMessage(isRpsStateMessage, {
                            since: c1Cursor,
                        });

                        const hostCursor = host.cursor();
                        sendThrow(
                            clients[p2Idx],
                            PLAYERS[p2Idx].id,
                            PLAYERS[p2Idx].name,
                            "paper",
                        );
                        await host.waitForMessage(isRpsStateMessage, {
                            since: hostCursor,
                        });
                    }
                }

                const finalView = getLatestView(host);
                expect(finalView?.phase).toBe("tournament_over");
                expect(finalView?.winnerId).not.toBeNull();
                expect(
                    host.messages.some(isRpsGameOverMessage),
                ).toBe(true);

                const errors = clients.flatMap((c) =>
                    c.messages.filter(isRpsErrorMessage),
                );
                expect(errors).toHaveLength(0);
            } finally {
                for (const client of clients) {
                    try {
                        client.close();
                    } catch {}
                }
            }
        },
    );

    it("keeps opponent choices private and rejects invalid/non-host actions with rps:error", async () => {
        const roomId = nextRoomId();
        const clients: TestRoomClient[] = [];

        try {
            const { client: alice } = await connectClient(roomId);
            const { client: bob } = await connectClient(roomId);
            clients.push(alice, bob);

            await joinRoom(alice, "p1", "Alice");
            await joinRoom(bob, "p2", "Bob");
            await selectGame(alice, "p1", "Alice", "rps");

            const startCursor = alice.cursor();
            startGame(alice, "p1", "Alice");
            await alice.waitForMessage(isRpsStateMessage, {
                since: startCursor,
            });
            await bob.waitForMessage(isRpsStateMessage);

            // Non-host set_best_of rejected
            const errCursor = bob.cursor();
            sendSetBestOf(bob, "p2", "Bob", 1);
            const hostErr = await bob.waitForMessage(isRpsErrorMessage, {
                since: errCursor,
            });
            expect(hostErr.data.message).toBe("host_only");

            // Alice throws rock -> Bob sees opponentHasThrown=true, never "rock"
            const bobCursor = bob.cursor();
            sendThrow(alice, "p1", "Alice", "rock");
            const bobState = await bob.waitForMessage(isRpsStateMessage, {
                since: bobCursor,
            });
            expect(bobState.data.myMatch?.myChoice).toBeNull();
            expect(bobState.data.myMatch?.opponentHasThrown).toBe(true);
            expect(JSON.stringify(bobState.data)).not.toContain('"rock"');

            // Duplicate throw rejected
            const dupCursor = alice.cursor();
            sendThrow(alice, "p1", "Alice", "paper");
            const dupErr = await alice.waitForMessage(isRpsErrorMessage, {
                since: dupCursor,
            });
            expect(dupErr.data.message).toBe("already_thrown");
        } finally {
            for (const client of clients) {
                try {
                    client.close();
                } catch {}
            }
        }
    });

    it("handles host transfer so the new host can control RPS settings", async () => {
        const roomId = nextRoomId();
        const clients: TestRoomClient[] = [];

        try {
            const { client: alice } = await connectClient(roomId);
            const { client: bob } = await connectClient(roomId);
            const { client: charlie } = await connectClient(roomId);
            clients.push(alice, bob, charlie);

            await joinRoom(alice, "p1", "Alice");
            await joinRoom(bob, "p2", "Bob");
            await joinRoom(charlie, "p3", "Charlie");
            await selectGame(alice, "p1", "Alice", "rps");

            const startCursor = alice.cursor();
            startGame(alice, "p1", "Alice");
            await alice.waitForMessage(isRpsStateMessage, {
                since: startCursor,
            });

            // Host leaves, transferring host authority to Bob
            const hostCursor = bob.cursor();
            alice.send({
                type: "leave",
                playerId: "p1",
                playerName: "Alice",
                data: {},
            });
            await bob.waitForMessage(
                (m) => isRoomStateMessage(m) && m.data.hostId === "p2",
                { since: hostCursor },
            );

            const bestOfCursor = bob.cursor();
            sendSetBestOf(bob, "p2", "Bob", 5);
            const action = await bob.waitForMessage(
                (m) =>
                    isRpsActionMessage(m) &&
                    m.data.type === "best_of_changed",
                { since: bestOfCursor },
            );
            expect(action.data).toEqual({ type: "best_of_changed", bestOf: 5 });
        } finally {
            for (const client of clients) {
                try {
                    client.close();
                } catch {}
            }
        }
    });

    it("handles player disconnect during match", async () => {
        const roomId = nextRoomId();
        const clients: TestRoomClient[] = [];

        try {
            for (const player of PLAYERS.slice(0, 4)) {
                const { client } = await connectClient(roomId);
                clients.push(client);
                await joinRoom(client, player.id, player.name);
            }

            const host = clients[0];
            await selectGame(host, "p0", "Player 0", "rps");
            const startCursor = host.cursor();
            startGame(host, "p0", "Player 0");
            await host.waitForMessage(isRpsStateMessage, {
                since: startCursor,
            });
            sendSetBestOf(host, "p0", "Player 0", 1);
            await sleep(200);

            const view = getLatestView(host);
            expect(view).not.toBeNull();
            expect(view!.phase).toBe("throwing");

            const currentRound = view!.rounds.find(
                (r) => r.roundNumber === view!.currentRound,
            );
            expect(currentRound).toBeDefined();
            expect(currentRound!.matches.length).toBeGreaterThanOrEqual(1);

            const match = currentRound!.matches[0];
            const p2Index = PLAYERS.findIndex(
                (p) => p.id === match.player2.id,
            );

            clients[p2Index].close();
            await sleep(500);

            const postDisconnectView = getLatestView(host);
            expect(postDisconnectView).not.toBeNull();
        } finally {
            for (const client of clients) {
                try {
                    client.close();
                } catch {}
            }
        }
    });

    it("persists game state across reconnection", async () => {
        const roomId = nextRoomId();
        const clients: TestRoomClient[] = [];

        try {
            const { client: alice } = await connectClient(roomId);
            const { client: bob } = await connectClient(roomId);
            clients.push(alice, bob);

            await joinRoom(alice, "p1", "Alice");
            await joinRoom(bob, "p2", "Bob");

            await selectGame(alice, "p1", "Alice", "rps");
            const startCursor = alice.cursor();
            startGame(alice, "p1", "Alice");
            const initial = await alice.waitForMessage(isRpsStateMessage, {
                since: startCursor,
            });
            expect(initial.data.phase).toBe("throwing");

            bob.close();
            await sleep(300);

            const { client: bobReconnect } = await connectClient(roomId);
            const identifyCursor = bobReconnect.cursor();
            bobReconnect.send({
                type: "identify",
                playerId: "p2",
                playerName: "Bob",
                data: {},
            });

            const reconnectedState = await bobReconnect.waitForMessage(
                isRpsStateMessage,
                { since: identifyCursor, timeoutMs: 5000 },
            );
            expect(reconnectedState.data.phase).toBe("throwing");
            expect(reconnectedState.data.myId).toBe("p2");

            clients.push(bobReconnect);
        } finally {
            for (const client of clients) {
                try {
                    client.close();
                } catch {}
            }
        }
    });

    it("keeps an opponent's pending throw when reconnecting before replying", async () => {
        const roomId = nextRoomId();
        const clients: TestRoomClient[] = [];

        try {
            const { client: alice } = await connectClient(roomId);
            const { client: bob } = await connectClient(roomId);
            clients.push(alice, bob);
            await joinRoom(alice, "p1", "Alice");
            await joinRoom(bob, "p2", "Bob");

            await selectGame(alice, "p1", "Alice", "rps");
            startGame(alice, "p1", "Alice");
            const initial = await alice.waitForMessage(isRpsStateMessage);
            const match = initial.data.rounds[0].matches[0];
            const first = match.player1.id === "p1" ? alice : bob;
            const second = match.player2.id === "p1" ? alice : bob;
            const firstName = match.player1.id === "p1" ? "Alice" : "Bob";
            const secondName = match.player2.id === "p1" ? "Alice" : "Bob";

            const registeredCursor = first.cursor();
            sendThrow(first, match.player1.id, firstName, "rock");
            await first.waitForMessage(
                (message) =>
                    isRpsStateMessage(message) &&
                    message.data.myMatch?.myChoice === "rock",
                { since: registeredCursor },
            );

            second.close();
            await sleep(300);
            const { client: reconnected } = await connectClient(roomId);
            clients.push(reconnected);
            reconnected.send({
                type: "identify",
                playerId: match.player2.id,
                playerName: secondName,
                data: {},
            });
            const restored =
                await reconnected.waitForMessage(isRpsStateMessage);
            expect(restored.data.myMatch?.opponentHasThrown).toBe(true);
            expect(restored.data.myMatch?.myChoice).toBeNull();

            const revealCursor = reconnected.cursor();
            sendThrow(reconnected, match.player2.id, secondName, "scissors");
            const revealed = await reconnected.waitForMessage(
                (message): message is MessageEnvelope & {
                    type: "rps:state";
                    data: RpsPlayerView;
                } =>
                    isRpsStateMessage(message) &&
                    (message.data.myMatch?.throws.length ?? 0) === 1,
                { since: revealCursor },
            );
            expect(revealed.data.myMatch?.throws[0].winnerId).toBe(
                match.player1.id,
            );
        } finally {
            for (const client of clients) {
                try {
                    client.close();
                } catch {}
            }
        }
    });

    it("restores an unrevealed throw after the in-memory adapter is evicted", async () => {
        const roomId = nextRoomId();
        const clients: TestRoomClient[] = [];

        try {
            const { client: alice } = await connectClient(roomId);
            const { client: bob } = await connectClient(roomId);
            clients.push(alice, bob);
            await joinRoom(alice, "p1", "Alice");
            await joinRoom(bob, "p2", "Bob");

            await selectGame(alice, "p1", "Alice", "rps");
            startGame(alice, "p1", "Alice");
            const initial = await alice.waitForMessage(isRpsStateMessage);
            const match = initial.data.rounds[0].matches[0];
            const first = match.player1.id === "p1" ? alice : bob;
            const second = match.player2.id === "p1" ? alice : bob;
            const firstName = match.player1.id === "p1" ? "Alice" : "Bob";
            const secondName = match.player2.id === "p1" ? "Alice" : "Bob";

            const registeredCursor = first.cursor();
            sendThrow(first, match.player1.id, firstName, "rock");
            await first.waitForMessage(
                (message) =>
                    isRpsStateMessage(message) &&
                    message.data.myMatch?.myChoice === "rock",
                { since: registeredCursor },
            );
            await withRoom(roomId, (_, instance) => {
                instance.clearCachedAdapter();
            });

            const revealCursor = second.cursor();
            sendThrow(second, match.player2.id, secondName, "scissors");
            const revealed = await second.waitForMessage(
                (message): message is MessageEnvelope & {
                    type: "rps:state";
                    data: RpsPlayerView;
                } =>
                    isRpsStateMessage(message) &&
                    (message.data.myMatch?.throws.length ?? 0) === 1,
                { since: revealCursor },
            );
            expect(revealed.data.myMatch?.throws[0].winnerId).toBe(
                match.player1.id,
            );
        } finally {
            for (const client of clients) {
                try {
                    client.close();
                } catch {}
            }
        }
    });
});
