import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flush } from "solid-js";
import { createRoomClient } from "./room-client";
import type { RoomClient } from "./types";

class TestSocket {
    static OPEN = 1;
    static CONNECTING = 0;
    static CLOSED = 3;
    static instances: TestSocket[] = [];
    readyState = 0;
    sent: string[] = [];
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    constructor(_url: string) {
        TestSocket.instances.push(this);
    }
    send(value: string) {
        this.sent.push(value);
    }
    open() {
        this.readyState = 1;
        this.onopen?.();
    }
    close() {
        this.readyState = 3;
        this.onclose?.();
    }
    receive(message: unknown) {
        this.onmessage?.({ data: JSON.stringify(message) });
    }
}

function makeRoomState(overrides: Record<string, unknown> = {}) {
    return {
        players: [{ id: "player-1", name: "Alex" }],
        hostId: "player-1",
        phase: "lobby",
        selectedGameType: "poker",
        activeGameType: null,
        gameSessionId: null,
        gameParticipants: [],
        ...overrides,
    };
}

let client: RoomClient;
const socket = () => TestSocket.instances[TestSocket.instances.length - 1];

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", TestSocket);
    TestSocket.instances = [];
    client = createRoomClient({
        roomId: "room-1",
        identity: {
            id: "player-1",
            name: "Alex",
            origin: "simulated",
        },
        autoConnect: false,
    });
    client.connect();
});

afterEach(() => {
    client.dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

function ready() {
    socket().open();
    socket().receive({ type: "room_ready", data: { authenticated: true } });
    flush();
}

describe("room client lifecycle", () => {
    it("propagates rename() to transport identify on reconnect", async () => {
        ready();
        expect(JSON.parse(socket().sent[1])).toMatchObject({
            type: "identify",
            playerName: "Alex",
        });

        client.rename("Jordan");
        socket().close();
        await vi.advanceTimersByTimeAsync(1400);
        ready();

        expect(TestSocket.instances).toHaveLength(2);
        expect(JSON.parse(socket().sent[1])).toMatchObject({
            type: "identify",
            playerName: "Jordan",
        });
    });

    it("propagates room_state local player rename to transport identify on reconnect", async () => {
        ready();
        socket().receive({
            type: "room_state",
            data: makeRoomState({
                players: [{ id: "player-1", name: "Sam" }],
            }),
        });
        flush();

        expect(client.identity().name).toBe("Sam");

        socket().close();
        await vi.advanceTimersByTimeAsync(1400);
        ready();

        expect(TestSocket.instances).toHaveLength(2);
        expect(JSON.parse(socket().sent[1])).toMatchObject({
            type: "identify",
            playerName: "Sam",
        });
    });

    it("disposes game connections and clears stale game cache when returning to lobby", () => {
        ready();
        socket().receive({
            type: "room_state",
            data: makeRoomState({
                phase: "playing",
                activeGameType: "poker",
                gameSessionId: "session-1",
            }),
        });
        socket().receive({
            type: "poker:state",
            data: { handNumber: 3 },
        });
        socket().receive({
            type: "quiz:state",
            data: { players: [], answers: {}, myAnswer: null },
        });

        const disposeSpy = vi.fn();
        const conn1 = client.getGameConnection("poker", () => ({
            id: 1,
            dispose: disposeSpy,
        }));
        expect(conn1.id).toBe(1);
        expect(client.transport.latest("poker:state")).not.toBeNull();
        expect(client.transport.latest("quiz:state")).not.toBeNull();

        socket().receive({
            type: "room_state",
            data: makeRoomState({
                phase: "lobby",
                activeGameType: null,
                gameSessionId: null,
            }),
        });
        flush();

        expect(disposeSpy).toHaveBeenCalledTimes(1);
        expect(client.transport.latest("poker:state")).toBeNull();
        expect(client.transport.latest("quiz:state")).toBeNull();
        expect(client.transport.latest("room_state")).not.toBeNull();

        const conn2 = client.getGameConnection("poker", () => ({
            id: 2,
            dispose: vi.fn(),
        }));
        expect(conn2.id).toBe(2);
    });

    it("disposes game connections and clears stale game cache when gameSessionId changes", () => {
        ready();
        socket().receive({
            type: "room_state",
            data: makeRoomState({
                phase: "playing",
                activeGameType: "poker",
                gameSessionId: "session-1",
            }),
        });
        socket().receive({
            type: "poker:state",
            data: { handNumber: 5 },
        });

        const disposeSpy = vi.fn();
        client.getGameConnection("poker", () => ({
            id: 1,
            dispose: disposeSpy,
        }));

        socket().receive({
            type: "room_state",
            data: makeRoomState({
                phase: "playing",
                activeGameType: "poker",
                gameSessionId: "session-2",
            }),
        });
        flush();

        expect(disposeSpy).toHaveBeenCalledTimes(1);
        expect(client.transport.latest("poker:state")).toBeNull();
        expect(client.transport.latest("room_state")).not.toBeNull();
    });

    it("preserves game connections and initial game state on initial null to session-1 start", () => {
        ready();
        socket().receive({
            type: "room_state",
            data: makeRoomState({
                phase: "lobby",
                gameSessionId: null,
            }),
        });
        socket().receive({
            type: "poker:state",
            data: { handNumber: 1 },
        });

        const disposeSpy = vi.fn();
        const conn = client.getGameConnection("poker", () => ({
            id: 1,
            dispose: disposeSpy,
        }));

        socket().receive({
            type: "room_state",
            data: makeRoomState({
                phase: "playing",
                activeGameType: "poker",
                gameSessionId: "session-1",
            }),
        });
        flush();

        expect(disposeSpy).not.toHaveBeenCalled();
        expect(client.transport.latest("poker:state")).not.toBeNull();
        expect(
            client.getGameConnection("poker", () => ({
                id: 2,
                dispose: vi.fn(),
            })),
        ).toBe(conn);
    });
});
