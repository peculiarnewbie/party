import { describe, expect, it } from "vitest";
import type { Player } from "~/game";
import { connectClient, withRoom } from "./test-utils/room-e2e";

describe("room bots end-to-end", () => {
    it("allows host to add/remove bots, enforces maxPlayers, plays RPS against a bot, and still hibernates when all humans disconnect", async () => {
        const roomId = `bots-${crypto.randomUUID()}`;
        const { client: host } = await connectClient(roomId);
        try {
            host.send({
                type: "join",
                playerId: "host",
                playerName: "Host",
                data: {},
            });
            await host.waitForMessage((m) => m.type === "room_session");

            host.send({
                type: "select_game",
                playerId: "host",
                playerName: "Host",
                data: { gameType: "lying_yahtzee" },
            });
            await host.waitForMessage(
                (m) =>
                    m.type === "room_state" &&
                    m.data.selectedGameType === "lying_yahtzee",
            );

            const addCursor = host.cursor();
            host.send({
                type: "add_bot",
                playerId: "host",
                playerName: "Host",
                data: {},
            });
            const afterAdd = await host.waitForMessage(
                (m) =>
                    m.type === "room_state" &&
                    Array.isArray(m.data.players) &&
                    m.data.players.length === 2,
                { since: addCursor },
            );
            const playersAfterAdd = afterAdd.data.players as Player[];
            const bot = playersAfterAdd.find((p) => p.isBot);
            expect(bot).toBeDefined();

            host.send({
                type: "add_bot",
                playerId: "host",
                playerName: "Host",
                data: {},
            });
            const countAtCap = await withRoom(
                roomId,
                (_, room) => room.state.players.length,
            );
            expect(countAtCap).toBe(2);

            const removeCursor = host.cursor();
            host.send({
                type: "remove_bot",
                playerId: "host",
                playerName: "Host",
                data: { botId: bot!.id },
            });
            await host.waitForMessage(
                (m) =>
                    m.type === "room_state" &&
                    Array.isArray(m.data.players) &&
                    m.data.players.length === 1,
                { since: removeCursor },
            );

            host.send({
                type: "select_game",
                playerId: "host",
                playerName: "Host",
                data: { gameType: "rps" },
            });
            await host.waitForMessage(
                (m) =>
                    m.type === "room_state" &&
                    m.data.selectedGameType === "rps",
            );

            const addBot2Cursor = host.cursor();
            host.send({
                type: "add_bot",
                playerId: "host",
                playerName: "Host",
                data: { name: "Robo" },
            });
            await host.waitForMessage(
                (m) =>
                    m.type === "room_state" &&
                    Array.isArray(m.data.players) &&
                    m.data.players.length === 2,
                { since: addBot2Cursor },
            );

            host.send({
                type: "start",
                playerId: "host",
                playerName: "Host",
                data: {},
            });
            await host.waitForMessage((m) => m.type === "rps:state");

            const throwCursor = host.cursor();
            host.send({
                type: "rps:throw",
                playerId: "host",
                playerName: "Host",
                data: { choice: "rock" },
            });
            const resolved = await host.waitForMessage(
                (m) => {
                    if (m.type !== "rps:state") return false;
                    const rounds = m.data.rounds as Array<{
                        matches: Array<{ throws: unknown[] }>;
                    }>;
                    return (
                        (rounds?.[0]?.matches?.[0]?.throws?.length ?? 0) >= 1
                    );
                },
                { since: throwCursor, timeoutMs: 5_000 },
            );
            expect(resolved.type).toBe("rps:state");

            host.close();
            await host.waitForClose();

            let phase = "";
            for (let attempt = 0; attempt < 50; attempt += 1) {
                const state = await withRoom(roomId, (_, room) => ({
                    phase: room.state.phase,
                    hostId: room.state.hostId,
                    offlineIds: room.state.recovery.offline.map(
                        (e) => e.playerId,
                    ),
                }));
                phase = state.phase;
                if (phase === "hibernated") {
                    expect(state.hostId).toBe("host");
                    expect(state.offlineIds).toEqual(["host"]);
                    break;
                }
                await new Promise((r) => setTimeout(r, 20));
            }
            expect(phase).toBe("hibernated");
        } finally {
            host.close();
        }
    });
});
