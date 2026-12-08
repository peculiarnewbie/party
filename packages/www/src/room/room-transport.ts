import { createSignal, type Accessor } from "solid-js";
import type { ConnectionStatus, TransportMessage } from "./types";

const MESSAGE_LOG_LIMIT = 500;

export interface RoomTransport {
    status: Accessor<ConnectionStatus>;
    send(message: unknown): void;
    subscribe(handler: (message: Record<string, unknown>) => void): () => void;
    latest(type: string): unknown | null;
    clearLatest(predicate?: (type: string) => boolean): void;
    connect(): void;
    disconnect(): void;
    setPlayerName(name: string): void;
    setSessionToken(token: string): void;
    dispose(): void;
    messageLog: Accessor<readonly TransportMessage[]>;
}

export interface CreateWebSocketRoomTransportOptions {
    roomId: string;
    playerId: string;
    playerName: string;
    sessionToken?: string | null;
    autoConnect?: boolean;
}

function parseMessage(raw: string): Record<string, unknown> | null {
    try {
        const json = JSON.parse(raw) as unknown;
        if (typeof json !== "object" || json === null) return null;
        return json as Record<string, unknown>;
    } catch {
        return null;
    }
}

function messageType(message: Record<string, unknown>): string {
    return typeof message.type === "string" ? message.type : "unknown";
}

export function createWebSocketRoomTransport(
    options: CreateWebSocketRoomTransportOptions,
): RoomTransport {
    let ws: WebSocket | null = null;
    let disposed = false;
    let stopped = false;
    let ready = false;
    let attempts = 0;
    let lastReceived = Date.now();
    let retry: ReturnType<typeof setTimeout> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    const clearTimers = () => {
        clearTimeout(retry);
        clearTimeout(watchdog);
        clearInterval(heartbeat);
    };
    let playerName = options.playerName;
    let sessionToken = options.sessionToken ?? null;
    let messageId = 0;
    const subscribers = new Set<(message: Record<string, unknown>) => void>();
    const latestByType = new Map<string, unknown>();

    const [status, setStatus] = createSignal<ConnectionStatus>("disconnected");
    const [messageLog, setMessageLog] = createSignal<
        readonly TransportMessage[]
    >([]);

    const appendLog = (entry: Omit<TransportMessage, "id">) => {
        const next: TransportMessage = { ...entry, id: ++messageId };
        setMessageLog((current) => {
            const merged = [...current, next];
            return merged.length > MESSAGE_LOG_LIMIT
                ? merged.slice(-MESSAGE_LOG_LIMIT)
                : merged;
        });
    };

    const publish = (message: Record<string, unknown>) => {
        const type = messageType(message);
        latestByType.set(type, message);
        for (const handler of subscribers) {
            handler(message);
        }
    };

    const withSessionToken = (message: unknown): unknown => {
        if (
            typeof message !== "object" ||
            message === null ||
            !("type" in message) ||
            (message.type !== "identify" && message.type !== "join")
        ) {
            return message;
        }
        return { ...message, sessionToken };
    };

    const redactSessionToken = (message: unknown): unknown => {
        if (
            typeof message !== "object" ||
            message === null ||
            !("sessionToken" in message)
        ) {
            return message;
        }
        return { ...message, sessionToken: "[redacted]" };
    };

    const buildWsUrl = () => {
        const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
        return `${protocol}//${window.location.host}/api/room/${encodeURIComponent(options.roomId)}`;
    };

    const reconnect = (socket: WebSocket, immediate = false) => {
        if (ws !== socket) return;
        ws = null;
        ready = false;
        clearTimers();
        if (!disposed && !stopped) {
            setStatus("reconnecting");
            if (immediate) {
                retry = setTimeout(connect, 0);
            } else {
                const delay = Math.min(1000 * 2 ** attempts++, 10_000);
                retry = setTimeout(connect, delay + Math.random() * 300);
            }
        }
        try {
            socket.close();
        } catch {
            return;
        }
    };

    const connect = () => {
        if (disposed) return;
        stopped = false;
        if (
            ws &&
            (ws.readyState === WebSocket.OPEN ||
                ws.readyState === WebSocket.CONNECTING)
        ) {
            return;
        }

        clearTimers();
        ready = false;
        setStatus(attempts > 0 ? "reconnecting" : "connecting");
        let socket: WebSocket;
        try {
            socket = new WebSocket(buildWsUrl());
        } catch {
            if (!disposed && !stopped) {
                setStatus("reconnecting");
                const delay = Math.min(1000 * 2 ** attempts++, 10_000);
                retry = setTimeout(connect, delay + Math.random() * 300);
            }
            return;
        }
        ws = socket;
        watchdog = setTimeout(() => {
            if (ws === socket && !ready) reconnect(socket);
        }, 10_000);

        socket.onopen = () => {
            if (ws !== socket || stopped || disposed) return;
            lastReceived = Date.now();
            try {
                socket.send('{"type":"room_ping"}');
            } catch {
                reconnect(socket);
                return;
            }
            heartbeat = setInterval(() => {
                if (ws !== socket || socket.readyState !== WebSocket.OPEN)
                    return;
                if (Date.now() - lastReceived > 60_000) reconnect(socket);
                else {
                    try {
                        socket.send('{"type":"room_ping"}');
                    } catch {
                        reconnect(socket);
                    }
                }
            }, 30_000);
            const identify = {
                playerId: options.playerId,
                playerName,
                sessionToken,
                type: "identify",
                data: {},
            };
            const payload = JSON.stringify(identify);
            try {
                socket.send(payload);
            } catch {
                reconnect(socket);
                return;
            }
            if (import.meta.env.DEV) {
                appendLog({
                    direction: "out",
                    timestamp: Date.now(),
                    type: "identify",
                    payload: redactSessionToken(identify),
                    byteSize: payload.length,
                });
            }
        };

        socket.onmessage = (event) => {
            if (ws !== socket || stopped || disposed) return;
            lastReceived = Date.now();
            const raw = typeof event.data === "string" ? event.data : "";
            const message = parseMessage(raw);
            if (!message) {
                if (import.meta.env.DEV) {
                    appendLog({
                        direction: "in",
                        timestamp: Date.now(),
                        type: "malformed",
                        payload: raw,
                        byteSize: raw.length,
                        decodeError: "invalid_json",
                    });
                }
                return;
            }

            if (message.type === "room_pong") return;
            if (message.type === "room_ready") {
                ready = true;
                attempts = 0;
                clearTimeout(watchdog);
                setStatus("connected");
            }
            if (message.type === "room_auth_error") {
                ready = false;
                stopped = true;
                clearTimers();
                setStatus("session_expired");
                try {
                    socket.close();
                } catch {
                    // ignore close errors
                }
            }
            if (import.meta.env.DEV) {
                appendLog({
                    direction: "in",
                    timestamp: Date.now(),
                    type: messageType(message),
                    payload: message,
                    byteSize: raw.length,
                });
            }
            publish(message);
        };

        socket.onerror = () => {
            if (ws !== socket || stopped || disposed) return;
            reconnect(socket);
        };

        socket.onclose = () => reconnect(socket);
    };

    const disconnect = () => {
        stopped = true;
        ready = false;
        clearTimers();
        const socket = ws;
        ws = null;
        try {
            socket?.close();
        } catch {
            // ignore close errors on disconnect
        }
        setStatus("disconnected");
    };

    const wake = () => {
        if (disposed || stopped || document.visibilityState === "hidden")
            return;
        if (!ws || ws.readyState === WebSocket.CLOSED) {
            attempts = 0;
            connect();
        } else if (ws.readyState === WebSocket.OPEN) {
            if (Date.now() - lastReceived > 60_000) {
                attempts = 0;
                reconnect(ws, true);
            } else {
                try {
                    ws.send('{"type":"room_ping"}');
                } catch {
                    reconnect(ws, true);
                }
            }
        }
    };
    if (typeof window !== "undefined") {
        window.addEventListener("online", wake);
        document.addEventListener("visibilitychange", wake);
    }

    const send = (message: unknown) => {
        if (!ready || !ws || ws.readyState !== WebSocket.OPEN) return;
        const authenticatedMessage = withSessionToken(message);
        const payload = JSON.stringify(authenticatedMessage);
        const currentSocket = ws;
        try {
            currentSocket.send(payload);
        } catch {
            reconnect(currentSocket);
            return;
        }
        if (import.meta.env.DEV) {
            const type =
                typeof authenticatedMessage === "object" &&
                authenticatedMessage !== null
                    ? messageType(
                          authenticatedMessage as Record<string, unknown>,
                      )
                    : "unknown";
            appendLog({
                direction: "out",
                timestamp: Date.now(),
                type,
                payload: redactSessionToken(authenticatedMessage),
                byteSize: payload.length,
            });
        }
    };

    const subscribe = (handler: (message: Record<string, unknown>) => void) => {
        subscribers.add(handler);
        return () => {
            subscribers.delete(handler);
        };
    };

    const latest = (type: string) => latestByType.get(type) ?? null;

    const clearLatest = (predicate?: (type: string) => boolean) => {
        if (!predicate) {
            latestByType.clear();
            return;
        }
        for (const key of latestByType.keys()) {
            if (predicate(key)) {
                latestByType.delete(key);
            }
        }
    };

    const dispose = () => {
        disposed = true;
        if (typeof window !== "undefined") {
            window.removeEventListener("online", wake);
            document.removeEventListener("visibilitychange", wake);
        }
        subscribers.clear();
        latestByType.clear();
        disconnect();
    };

    if (options.autoConnect !== false && typeof window !== "undefined") {
        queueMicrotask(() => {
            if (disposed || stopped) return;
            connect();
        });
    }

    return {
        status,
        send,
        subscribe,
        latest,
        clearLatest,
        connect,
        disconnect,
        setPlayerName: (name) => {
            playerName = name;
        },
        setSessionToken: (token) => {
            sessionToken = token;
        },
        dispose,
        messageLog,
    };
}

export function wrapWebSocketAsTransport(ws: WebSocket): RoomTransport {
    const subscribers = new Set<(message: Record<string, unknown>) => void>();
    const latestByType = new Map<string, unknown>();
    const [status, setStatus] = createSignal<ConnectionStatus>(
        ws.readyState === WebSocket.OPEN ? "connected" : "connecting",
    );
    const [messageLog] = createSignal<readonly TransportMessage[]>([]);

    const handler = (event: MessageEvent) => {
        const raw = typeof event.data === "string" ? event.data : "";
        const message = parseMessage(raw);
        if (!message) return;
        const type = messageType(message);
        latestByType.set(type, message);
        for (const sub of subscribers) {
            sub(message);
        }
    };

    const onOpen = () => setStatus("connected");
    const onClose = () => setStatus("disconnected");
    const onError = () => setStatus("error");
    ws.addEventListener("message", handler);
    ws.addEventListener("open", onOpen);
    ws.addEventListener("close", onClose);
    ws.addEventListener("error", onError);

    return {
        status,
        send: (message) => {
            if (ws.readyState === WebSocket.OPEN) {
                try {
                    ws.send(JSON.stringify(message));
                } catch {
                    setStatus("error");
                }
            }
        },
        subscribe: (sub) => {
            subscribers.add(sub);
            return () => subscribers.delete(sub);
        },
        latest: (type) => latestByType.get(type) ?? null,
        clearLatest: (predicate) => {
            if (!predicate) {
                latestByType.clear();
                return;
            }
            for (const key of latestByType.keys()) {
                if (predicate(key)) {
                    latestByType.delete(key);
                }
            }
        },
        connect: () => {},
        disconnect: () => {
            try {
                ws.close();
            } catch {
                return;
            }
        },
        setPlayerName: () => {},
        setSessionToken: () => {},
        dispose: () => {
            ws.removeEventListener("message", handler);
            ws.removeEventListener("open", onOpen);
            ws.removeEventListener("close", onClose);
            ws.removeEventListener("error", onError);
            subscribers.clear();
            latestByType.clear();
        },
        messageLog,
    };
}
