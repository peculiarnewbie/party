import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRoot, createSignal, flush } from "solid-js";
import { createDisplayClient } from "./display-client";
import type { DisplayState } from "./display-protocol";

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
    constructor(_url: string | URL) {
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
    receiveRaw(raw: string) {
        this.onmessage?.({ data: raw });
    }
    receive(message: unknown) {
        this.receiveRaw(JSON.stringify(message));
    }
}

const sampleState: DisplayState = {
    phase: "lobby",
    selectedGameType: "poker",
    activeGameType: null,
    players: [{ id: "p1", name: "Alice" }],
    game: null,
};

let disposeRoot: (() => void) | null = null;
let client: ReturnType<typeof createDisplayClient>;
const socket = () => TestSocket.instances[TestSocket.instances.length - 1];

function mountDisplayClient() {
    createRoot((dispose) => {
        disposeRoot = dispose;
        const [roomId] = createSignal("room-1");
        client = createDisplayClient(roomId);
    });
    flush();
}

function connectAndReceiveState() {
    socket().open();
    socket().receive({ type: "display:state", data: sampleState });
    flush();
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", TestSocket);
    TestSocket.instances = [];
    mountDisplayClient();
});

afterEach(() => {
    disposeRoot?.();
    disposeRoot = null;
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe("display client resilience", () => {
    it("sends heartbeat pings on open and every 30s and ignores room_pong", async () => {
        connectAndReceiveState();
        expect(client.status()).toBe("connected");
        expect(client.state()).toEqual(sampleState);
        expect(socket().sent).toEqual(['{"type":"room_ping"}']);

        await vi.advanceTimersByTimeAsync(30_000);
        expect(socket().sent).toHaveLength(2);
        socket().receiveRaw('{"type":"room_pong","data":{}}');
        flush();
        expect(client.status()).toBe("connected");

        await vi.advanceTimersByTimeAsync(30_000);
        expect(socket().sent).toHaveLength(3);
        socket().receiveRaw('{"type":"room_pong","data":{}}');
        await vi.advanceTimersByTimeAsync(30_000);
        expect(TestSocket.instances).toHaveLength(1);
        expect(client.status()).toBe("connected");
    });

    it("reconnects after 60s of silence", async () => {
        connectAndReceiveState();
        await vi.advanceTimersByTimeAsync(91_400);
        flush();

        expect(TestSocket.instances.length).toBeGreaterThanOrEqual(2);
    });

    it("triggers 10s initial-state watchdog if display:state never arrives", async () => {
        socket().open();
        flush();
        expect(client.status()).toBe("connecting");

        await vi.advanceTimersByTimeAsync(11_400);
        flush();
        expect(TestSocket.instances).toHaveLength(2);
    });

    it("wakes on online and visibilitychange events", async () => {
        connectAndReceiveState();
        expect(socket().sent).toHaveLength(1);

        window.dispatchEvent(new Event("online"));
        expect(socket().sent).toHaveLength(2);

        document.dispatchEvent(new Event("visibilitychange"));
        expect(socket().sent).toHaveLength(3);

        socket().close();
        flush();
        expect(client.status()).toBe("reconnecting");

        window.dispatchEvent(new Event("online"));
        flush();
        expect(TestSocket.instances).toHaveLength(2);
    });

    it("ignores late events from a replaced socket", async () => {
        connectAndReceiveState();
        const old = socket();

        old.onerror?.();
        await vi.advanceTimersByTimeAsync(1400);
        connectAndReceiveState();
        expect(TestSocket.instances).toHaveLength(2);
        expect(client.status()).toBe("connected");

        old.onclose?.();
        old.onerror?.();
        old.receiveRaw("not-json");
        flush();

        expect(client.status()).toBe("connected");
        expect(TestSocket.instances).toHaveLength(2);
    });

    it("reconnects on a malformed frame instead of staying live forever", async () => {
        connectAndReceiveState();
        socket().receiveRaw("not-valid-json");
        flush();

        expect(client.status()).toBe("reconnecting");

        await vi.advanceTimersByTimeAsync(1400);
        expect(TestSocket.instances).toHaveLength(2);
        connectAndReceiveState();
        expect(client.status()).toBe("connected");
        expect(client.state()).toEqual(sampleState);
    });

    it("reconnects instead of freezing in error when malformed frame arrives before initial state", async () => {
        socket().open();
        socket().receiveRaw("not-valid-json");
        flush();

        expect(client.status()).toBe("reconnecting");
        await vi.advanceTimersByTimeAsync(1400);
        expect(TestSocket.instances).toHaveLength(2);
    });

    it("exposes retry() that closes the current socket and reconnects immediately", () => {
        connectAndReceiveState();
        expect(typeof client.retry).toBe("function");
        client.retry();
        flush();
        expect(TestSocket.instances).toHaveLength(2);
        connectAndReceiveState();
        expect(client.status()).toBe("connected");
    });

    it("reconnects immediately on wake when the socket is stale", async () => {
        connectAndReceiveState();
        await vi.advanceTimersByTimeAsync(61_000);
        window.dispatchEvent(new Event("online"));
        await vi.advanceTimersByTimeAsync(0);
        flush();
        expect(TestSocket.instances.length).toBeGreaterThanOrEqual(2);
    });

    it("swallows websocket constructor failures and retries", async () => {
        class ThrowingSocket {
            static OPEN = 1;
            static CONNECTING = 0;
            static CLOSED = 3;
            constructor() {
                throw new Error("constructor failed");
            }
        }
        connectAndReceiveState();
        vi.stubGlobal("WebSocket", ThrowingSocket);
        expect(() => client.retry()).not.toThrow();
        flush();
        expect(client.status()).toBe("reconnecting");
        vi.stubGlobal("WebSocket", TestSocket);
        await vi.advanceTimersByTimeAsync(1500);
        expect(TestSocket.instances.length).toBeGreaterThanOrEqual(2);
    });

    it("swallows send failures on open and reconnects", async () => {
        const current = socket();
        current.send = () => {
            throw new DOMException("closed", "InvalidStateError");
        };
        expect(() => current.open()).not.toThrow();
        flush();
        expect(client.status()).toBe("reconnecting");
        await vi.advanceTimersByTimeAsync(1400);
        expect(TestSocket.instances).toHaveLength(2);
    });
});
