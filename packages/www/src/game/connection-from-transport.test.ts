import { createRoot, flush } from "solid-js";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { createGameConnectionFromTransport } from "./connection-from-transport";
import type { RoomTransport } from "~/room/room-transport";

const playerViewSchema = Schema.Struct({ count: Schema.Number });
const serverMessageSchema = Schema.Struct({
    type: Schema.String,
    data: playerViewSchema,
});

function mount() {
    let handler!: (raw: Record<string, unknown>) => void;
    const transport: RoomTransport = {
        status: () => "connected",
        send: vi.fn(),
        subscribe: (next) => {
            handler = next;
            return () => {};
        },
        latest: () => null,
        clearLatest: () => {},
        connect: () => {},
        disconnect: () => {},
        setPlayerName: () => {},
        setSessionToken: () => {},
        dispose: () => {},
        messageLog: () => [],
    };
    let connection!: ReturnType<
        typeof createGameConnectionFromTransport<
            typeof playerViewSchema,
            typeof serverMessageSchema,
            "test_state",
            { type: string }
        >
    >;
    createRoot(() => {
        connection = createGameConnectionFromTransport(transport, {
            stateType: "test_state",
            prefix: "test_",
            envelope: () => ({ playerId: "p1", playerName: "Ada" }),
            playerViewSchema,
            serverMessageSchema,
        });
    });
    flush();
    return {
        connection,
        emit: (raw: Record<string, unknown>) => {
            handler(raw);
            flush();
        },
    };
}

describe("createGameConnectionFromTransport", () => {
    it("sets a reload error when a prefixed update cannot be decoded", () => {
        const { connection, emit } = mount();

        emit({ type: "test_state", data: { count: "not-a-number" } });

        expect(connection.error()).toBe(
            "Game update could not be read — please reload the page.",
        );
        expect(connection.view()).toBeNull();
    });

    it("ignores messages outside its prefix", () => {
        const { connection, emit } = mount();

        emit({ type: "other_state", data: { count: "not-a-number" } });

        expect(connection.error()).toBeNull();
    });

    it("clears the error on a valid state update", () => {
        const { connection, emit } = mount();

        emit({ type: "test_state", data: { count: "not-a-number" } });
        expect(connection.error()).not.toBeNull();

        emit({ type: "test_state", data: { count: 2 } });
        expect(connection.error()).toBeNull();
        expect(connection.view()).toEqual({ count: 2 });
    });
});
