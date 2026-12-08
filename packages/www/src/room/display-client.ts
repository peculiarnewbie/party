import { Schema } from "effect";
import { createEffect, createSignal } from "solid-js";
import type { Accessor } from "solid-js";
import { displayMessageSchema, type DisplayState } from "./display-protocol";
import type { ConnectionStatus } from "./types";

function isRoomPong(raw: unknown): boolean {
    if (typeof raw !== "string") return false;
    if (raw === '{"type":"room_pong","data":{}}') return true;
    try {
        const parsed = JSON.parse(raw) as unknown;
        return (
            typeof parsed === "object" &&
            parsed !== null &&
            "type" in parsed &&
            parsed.type === "room_pong"
        );
    } catch {
        return false;
    }
}

export function createDisplayClient(roomId: Accessor<string>) {
    const [state, setState] = createSignal<DisplayState | null>(null);
    const [status, setStatus] = createSignal<ConnectionStatus>("connecting");
    const decode = Schema.decodeUnknownOption(
        Schema.fromJsonString(displayMessageSchema),
    );

    createEffect(roomId, (id) => {
        setState(null);
        setStatus("connecting");
        let currentSocket: WebSocket | null = null;
        let retry: ReturnType<typeof setTimeout> | undefined;
        let watchdog: ReturnType<typeof setTimeout> | undefined;
        let heartbeat: ReturnType<typeof setInterval> | undefined;
        let disposed = false;
        let ready = false;
        let attempts = 0;
        let lastReceived = Date.now();

        const clearTimers = () => {
            clearTimeout(retry);
            clearTimeout(watchdog);
            clearInterval(heartbeat);
        };

        const reconnect = (socket: WebSocket) => {
            if (currentSocket !== socket) return;
            currentSocket = null;
            ready = false;
            clearTimers();
            if (!disposed) {
                setStatus("reconnecting");
                const delay = Math.min(1000 * 2 ** attempts++, 10_000);
                retry = setTimeout(connect, delay + Math.random() * 300);
            }
            socket.close();
        };

        const connect = () => {
            if (disposed) return;
            if (
                currentSocket &&
                (currentSocket.readyState === WebSocket.OPEN ||
                    currentSocket.readyState === WebSocket.CONNECTING)
            ) {
                return;
            }

            clearTimers();
            ready = false;
            setStatus(attempts > 0 ? "reconnecting" : "connecting");

            const url = new URL(
                `/api/room/${encodeURIComponent(id)}`,
                window.location.origin,
            );
            url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
            url.searchParams.set("view", "display");
            const socket = new WebSocket(url);
            currentSocket = socket;

            watchdog = setTimeout(() => {
                if (currentSocket === socket && !ready) reconnect(socket);
            }, 10_000);

            socket.onopen = () => {
                if (currentSocket !== socket || disposed) return;
                lastReceived = Date.now();
                socket.send('{"type":"room_ping"}');
                heartbeat = setInterval(() => {
                    if (
                        currentSocket !== socket ||
                        socket.readyState !== WebSocket.OPEN
                    )
                        return;
                    if (Date.now() - lastReceived > 60_000) reconnect(socket);
                    else socket.send('{"type":"room_ping"}');
                }, 30_000);
            };

            socket.onmessage = (event) => {
                if (currentSocket !== socket || disposed) return;
                lastReceived = Date.now();
                if (isRoomPong(event.data)) return;

                const decoded = decode(event.data);
                if (decoded._tag === "None") {
                    if (state() === null) {
                        reconnect(socket);
                    }
                    return;
                }
                ready = true;
                attempts = 0;
                clearTimeout(watchdog);
                setState(decoded.value.data);
                setStatus("connected");
            };

            socket.onerror = () => {
                if (currentSocket !== socket || disposed) return;
                reconnect(socket);
            };

            socket.onclose = () => reconnect(socket);
        };

        const wake = () => {
            if (disposed || document.visibilityState === "hidden") return;
            if (
                !currentSocket ||
                currentSocket.readyState === WebSocket.CLOSED
            ) {
                connect();
            } else if (currentSocket.readyState === WebSocket.OPEN) {
                if (Date.now() - lastReceived > 60_000) {
                    reconnect(currentSocket);
                } else {
                    currentSocket.send('{"type":"room_ping"}');
                }
            }
        };

        if (typeof window !== "undefined") {
            window.addEventListener("online", wake);
            document.addEventListener("visibilitychange", wake);
        }

        connect();
        return () => {
            disposed = true;
            clearTimers();
            if (typeof window !== "undefined") {
                window.removeEventListener("online", wake);
                document.removeEventListener("visibilitychange", wake);
            }
            const socket = currentSocket;
            currentSocket = null;
            socket?.close();
        };
    });

    return { state, status };
}
