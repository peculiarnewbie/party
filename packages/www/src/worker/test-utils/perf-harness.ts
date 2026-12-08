import { env, runInDurableObject } from "cloudflare:test";
import { expect } from "vitest";

import type { GameRoom } from "~/worker/ws";
import type { MessageEnvelope } from "./room-e2e";

export interface PerfCounterSnapshot {
    sqlExecs: number;
    sqlReads: number;
    sqlWrites: number;
    sqlBytesWritten: number;
    alarmGets: number;
    alarmSets: number;
    alarmDeletes: number;
    playerWsFrames: number;
    playerWsBytes: number;
    displayWsFrames: number;
    displayWsBytes: number;
    attachmentWrites: number;
}

export interface LatencyStats {
    count: number;
    totalMs: number;
    meanMs: number;
    p50Ms: number;
    p95Ms: number;
    p99Ms: number;
    maxMs: number;
    opsPerSec: number;
}

export interface ScenarioResult {
    name: string;
    description: string;
    counters: PerfCounterSnapshot;
    latency: LatencyStats;
    perOpCounters?: Record<string, number>;
}

interface DoCounterBucket {
    sqlExecs: number;
    sqlReads: number;
    sqlWrites: number;
    sqlBytesWritten: number;
    alarmGets: number;
    alarmSets: number;
    alarmDeletes: number;
    attachmentWrites: number;
}

interface PendingWaiter {
    since: number;
    predicate: (message: MessageEnvelope) => boolean;
    resolve: (message: MessageEnvelope) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
}

interface CloseWaiter {
    resolve: (event: CloseEvent) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const ROOM_COUNTERS_SYMBOL = Symbol.for("party.perf.roomCounters");
const WS_PROTO_WRAPPED_SYMBOL = Symbol.for("party.perf.wsProtoWrapped");
const ACTIVE_ATTACHMENT_BUCKET_SYMBOL = Symbol.for(
    "party.perf.activeAttachmentBucket",
);

const sessionTokens = new Map<string, string>();

function createEmptyDoBucket(): DoCounterBucket {
    return {
        sqlExecs: 0,
        sqlReads: 0,
        sqlWrites: 0,
        sqlBytesWritten: 0,
        alarmGets: 0,
        alarmSets: 0,
        alarmDeletes: 0,
        attachmentWrites: 0,
    };
}

function resetDoBucket(bucket: DoCounterBucket) {
    bucket.sqlExecs = 0;
    bucket.sqlReads = 0;
    bucket.sqlWrites = 0;
    bucket.sqlBytesWritten = 0;
    bucket.alarmGets = 0;
    bucket.alarmSets = 0;
    bucket.alarmDeletes = 0;
    bucket.attachmentWrites = 0;
}

function rawFrameByteLength(raw: unknown): number {
    if (typeof raw === "string") {
        return textEncoder.encode(raw).byteLength;
    }
    if (raw instanceof ArrayBuffer) {
        return raw.byteLength;
    }
    if (ArrayBuffer.isView(raw)) {
        return raw.byteLength;
    }
    return textEncoder.encode(String(raw)).byteLength;
}

function parseMessage(raw: unknown): MessageEnvelope {
    if (typeof raw === "string") {
        return JSON.parse(raw) as MessageEnvelope;
    }
    if (raw instanceof ArrayBuffer) {
        return JSON.parse(textDecoder.decode(raw)) as MessageEnvelope;
    }
    if (ArrayBuffer.isView(raw)) {
        return JSON.parse(
            textDecoder.decode(
                new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength),
            ),
        ) as MessageEnvelope;
    }
    return JSON.parse(String(raw)) as MessageEnvelope;
}

function bindingByteLength(value: unknown): number {
    if (value === null || value === undefined) {
        return 0;
    }
    if (typeof value === "string") {
        return textEncoder.encode(value).byteLength;
    }
    if (value instanceof ArrayBuffer) {
        return value.byteLength;
    }
    if (ArrayBuffer.isView(value)) {
        return value.byteLength;
    }
    if (typeof value === "number" || typeof value === "boolean") {
        return String(value).length;
    }
    try {
        return textEncoder.encode(JSON.stringify(value)).byteLength;
    } catch {
        return textEncoder.encode(String(value)).byteLength;
    }
}

function classifySqlStatement(query: string): "read" | "write" | "other" {
    const trimmed = query
        .replace(/^\s*(?:--[^\n]*\n|\s*\/\*[\s\S]*?\*\/\s*)*/g, "")
        .trimStart();
    const keyword = trimmed.split(/\s+/, 1)[0]?.toUpperCase() ?? "";
    if (
        keyword === "SELECT" ||
        keyword === "PRAGMA" ||
        keyword === "EXPLAIN" ||
        keyword === "WITH"
    ) {
        return "read";
    }
    if (
        keyword === "INSERT" ||
        keyword === "UPDATE" ||
        keyword === "DELETE" ||
        keyword === "CREATE" ||
        keyword === "DROP" ||
        keyword === "REPLACE" ||
        keyword === "ALTER"
    ) {
        return "write";
    }
    return "other";
}

class FastSocketClient {
    readonly messages: MessageEnvelope[] = [];
    readonly closeEvents: CloseEvent[] = [];
    wsFrames = 0;
    wsBytes = 0;

    private readonly pendingWaiters: PendingWaiter[] = [];
    private readonly closeWaiters: CloseWaiter[] = [];

    constructor(
        readonly roomId: string,
        readonly socket: WebSocket,
    ) {
        socket.accept();
        socket.addEventListener("message", (event) => {
            this.wsFrames += 1;
            this.wsBytes += rawFrameByteLength(event.data);

            const message = parseMessage(event.data);
            if (
                message.type === "room_session" &&
                typeof message.data.playerId === "string" &&
                typeof message.data.sessionToken === "string"
            ) {
                sessionTokens.set(
                    `${this.roomId}:${message.data.playerId}`,
                    message.data.sessionToken,
                );
            }

            const messageIndex = this.messages.length;
            this.messages.push(message);

            for (let i = this.pendingWaiters.length - 1; i >= 0; i -= 1) {
                const waiter = this.pendingWaiters[i];
                if (
                    messageIndex >= waiter.since &&
                    waiter.predicate(message)
                ) {
                    this.pendingWaiters.splice(i, 1);
                    clearTimeout(waiter.timer);
                    waiter.resolve(message);
                }
            }
        });

        socket.addEventListener("close", (event) => {
            this.closeEvents.push(event);
            while (this.closeWaiters.length > 0) {
                const waiter = this.closeWaiters.shift();
                if (!waiter) break;
                clearTimeout(waiter.timer);
                waiter.resolve(event);
            }
        });
    }

    cursor(): number {
        return this.messages.length;
    }

    resetWsCounters() {
        this.wsFrames = 0;
        this.wsBytes = 0;
    }

    send(message: Record<string, unknown>) {
        const playerId =
            typeof message.playerId === "string" ? message.playerId : null;
        const type = typeof message.type === "string" ? message.type : null;
        const sessionToken =
            playerId && (type === "identify" || type === "join")
                ? (sessionTokens.get(`${this.roomId}:${playerId}`) ?? null)
                : undefined;
        this.socket.send(
            JSON.stringify(
                sessionToken === undefined
                    ? message
                    : { ...message, sessionToken },
            ),
        );
    }

    sendRaw(message: Record<string, unknown>) {
        this.socket.send(JSON.stringify(message));
    }

    sendText(message: string) {
        this.socket.send(message);
    }

    close(code = 1000, reason = "perf test complete") {
        try {
            this.socket.close(code, reason);
        } catch {
            // Ignore already-closed sockets
        }
    }

    waitForMessage<T extends MessageEnvelope = MessageEnvelope>(
        predicate: (message: MessageEnvelope) => message is T,
        options?: { since?: number; timeoutMs?: number },
    ): Promise<T>;
    waitForMessage(
        predicate: (message: MessageEnvelope) => boolean,
        options?: { since?: number; timeoutMs?: number },
    ): Promise<MessageEnvelope>;
    waitForMessage(
        predicate: (message: MessageEnvelope) => boolean,
        options: { since?: number; timeoutMs?: number } = {},
    ): Promise<MessageEnvelope> {
        const since = options.since ?? 0;
        for (let index = since; index < this.messages.length; index += 1) {
            const existing = this.messages[index];
            if (predicate(existing)) {
                return Promise.resolve(existing);
            }
        }

        const timeoutMs = options.timeoutMs ?? 10_000;
        return new Promise<MessageEnvelope>((resolve, reject) => {
            const waiter: PendingWaiter = {
                since,
                predicate,
                resolve,
                reject,
                timer: setTimeout(() => {
                    const idx = this.pendingWaiters.indexOf(waiter);
                    if (idx !== -1) {
                        this.pendingWaiters.splice(idx, 1);
                    }
                    const recent = this.messages.slice(-8);
                    reject(
                        new Error(
                            `Timed out after ${timeoutMs}ms waiting for websocket message (since=${since}, total=${this.messages.length}). Recent:\n${JSON.stringify(recent, null, 2)}`,
                        ),
                    );
                }, timeoutMs),
            };
            this.pendingWaiters.push(waiter);
        });
    }

    waitForClose(timeoutMs = 5_000): Promise<CloseEvent> {
        if (this.closeEvents.length > 0) {
            return Promise.resolve(this.closeEvents[0]);
        }

        return new Promise<CloseEvent>((resolve, reject) => {
            const waiter: CloseWaiter = {
                resolve,
                reject,
                timer: setTimeout(() => {
                    const idx = this.closeWaiters.indexOf(waiter);
                    if (idx !== -1) {
                        this.closeWaiters.splice(idx, 1);
                    }
                    reject(
                        new Error(
                            `Timed out after ${timeoutMs}ms waiting for websocket close`,
                        ),
                    );
                }, timeoutMs),
            };
            this.closeWaiters.push(waiter);
        });
    }

    getSessionToken(playerId: string): string | undefined {
        return sessionTokens.get(`${this.roomId}:${playerId}`);
    }
}

export class FastRoomClient extends FastSocketClient {
    readonly role = "player" as const;
}

export class FastDisplayClient extends FastSocketClient {
    readonly role = "display" as const;
}

export function createPerfRoomStub(roomId: string) {
    return env.WS.getByName(roomId);
}

export async function connectFastClient(
    roomId: string,
): Promise<FastRoomClient> {
    const stub = createPerfRoomStub(roomId);
    const response = await stub.fetch(
        new Request(`http://example.com/rooms/${roomId}`, {
            headers: { Upgrade: "websocket" },
        }),
    );

    expect(response.status).toBe(101);
    expect(response.webSocket).toBeDefined();

    const client = new FastRoomClient(roomId, response.webSocket as WebSocket);
    await client.waitForMessage((msg) => msg.type === "room_state");
    return client;
}

export async function connectFastDisplay(
    roomId: string,
): Promise<FastDisplayClient> {
    const stub = createPerfRoomStub(roomId);
    const response = await stub.fetch(
        new Request(`http://example.com/rooms/${roomId}?view=display`, {
            headers: { Upgrade: "websocket" },
        }),
    );

    expect(response.status).toBe(101);
    expect(response.webSocket).toBeDefined();

    const client = new FastDisplayClient(
        roomId,
        response.webSocket as WebSocket,
    );
    await client.waitForMessage((msg) => msg.type === "display:state");
    return client;
}

export async function withPerfRoom<R>(
    roomId: string,
    callback: (ctx: DurableObjectState, instance: GameRoom) => Promise<R> | R,
): Promise<R> {
    const stub = createPerfRoomStub(roomId);
    return runInDurableObject(stub, async (instance, ctx) => {
        await instance.ready;
        await instance.messageQueue;
        return callback(ctx, instance);
    });
}

function installWebSocketAttachmentHook(bucket: DoCounterBucket) {
    const g = globalThis as Record<symbol, unknown>;
    g[ACTIVE_ATTACHMENT_BUCKET_SYMBOL] = bucket;

    if (g[WS_PROTO_WRAPPED_SYMBOL]) {
        return;
    }

    const proto = WebSocket.prototype as WebSocket & {
        serializeAttachment?: (value: unknown) => void;
    };
    const descriptor = Object.getOwnPropertyDescriptor(
        proto,
        "serializeAttachment",
    );
    const original = proto.serializeAttachment;
    if (typeof original !== "function") {
        return;
    }

    const wrapped = function (this: WebSocket, value: unknown) {
        const active = (globalThis as Record<symbol, unknown>)[
            ACTIVE_ATTACHMENT_BUCKET_SYMBOL
        ] as DoCounterBucket | undefined;
        if (active) {
            active.attachmentWrites += 1;
        }
        return original.call(this, value);
    };

    try {
        if (!descriptor || descriptor.writable) {
            proto.serializeAttachment = wrapped;
            g[WS_PROTO_WRAPPED_SYMBOL] = true;
        } else if (descriptor.configurable) {
            Object.defineProperty(proto, "serializeAttachment", {
                value: wrapped,
                writable: true,
                configurable: true,
            });
            g[WS_PROTO_WRAPPED_SYMBOL] = true;
        }
    } catch {
        // Fallback handled per-socket if prototype is non-configurable
    }
}

function wrapSocketAttachmentIfNeeded(
    ws: WebSocket,
    bucket: DoCounterBucket,
) {
    const g = globalThis as Record<symbol, unknown>;
    if (g[WS_PROTO_WRAPPED_SYMBOL]) {
        return;
    }
    const target = ws as WebSocket & {
        [ROOM_COUNTERS_SYMBOL]?: boolean;
        serializeAttachment: (value: unknown) => void;
    };
    if (target[ROOM_COUNTERS_SYMBOL]) {
        return;
    }
    const original = target.serializeAttachment.bind(target);
    target.serializeAttachment = (value: unknown) => {
        bucket.attachmentWrites += 1;
        return original(value);
    };
    target[ROOM_COUNTERS_SYMBOL] = true;
}

export async function instrumentRoom(roomId: string): Promise<void> {
    const stub = createPerfRoomStub(roomId);
    await runInDurableObject(stub, async (instance, ctx) => {
        await instance.ready;
        await instance.messageQueue;

        const ctxRecord = ctx as unknown as Record<symbol, DoCounterBucket>;
        let bucket = ctxRecord[ROOM_COUNTERS_SYMBOL];
        if (!bucket) {
            bucket = createEmptyDoBucket();
            ctxRecord[ROOM_COUNTERS_SYMBOL] = bucket;

            const sql = ctx.storage.sql;
            const origExec = sql.exec.bind(sql);
            const wrappedExec = ((
                query: string,
                ...bindings: unknown[]
            ) => {
                bucket!.sqlExecs += 1;
                const kind = classifySqlStatement(query);
                if (kind === "read") {
                    bucket!.sqlReads += 1;
                } else if (kind === "write") {
                    bucket!.sqlWrites += 1;
                    let bytes = textEncoder.encode(query).byteLength;
                    for (const binding of bindings) {
                        bytes += bindingByteLength(binding);
                    }
                    bucket!.sqlBytesWritten += bytes;
                }
                return origExec(query, ...bindings);
            }) as typeof sql.exec;
            Object.defineProperty(sql, "exec", {
                value: wrappedExec,
                writable: true,
                configurable: true,
            });

            const storage = ctx.storage;
            const origGetAlarm = storage.getAlarm.bind(storage);
            const origSetAlarm = storage.setAlarm.bind(storage);
            const origDeleteAlarm = storage.deleteAlarm.bind(storage);

            Object.defineProperty(storage, "getAlarm", {
                value: (...args: Parameters<typeof storage.getAlarm>) => {
                    bucket!.alarmGets += 1;
                    return origGetAlarm(...args);
                },
                writable: true,
                configurable: true,
            });

            Object.defineProperty(storage, "setAlarm", {
                value: (...args: Parameters<typeof storage.setAlarm>) => {
                    bucket!.alarmSets += 1;
                    return origSetAlarm(...args);
                },
                writable: true,
                configurable: true,
            });

            Object.defineProperty(storage, "deleteAlarm", {
                value: (...args: Parameters<typeof storage.deleteAlarm>) => {
                    bucket!.alarmDeletes += 1;
                    return origDeleteAlarm(...args);
                },
                writable: true,
                configurable: true,
            });
        }

        installWebSocketAttachmentHook(bucket);
        for (const ws of ctx.getWebSockets()) {
            wrapSocketAttachmentIfNeeded(ws, bucket);
        }
    });
}

export async function resetRoomCounters(
    roomId: string,
    players: readonly FastRoomClient[] = [],
    displays: readonly FastDisplayClient[] = [],
): Promise<void> {
    for (const player of players) {
        player.resetWsCounters();
    }
    for (const display of displays) {
        display.resetWsCounters();
    }

    const stub = createPerfRoomStub(roomId);
    await runInDurableObject(stub, async (instance, ctx) => {
        await instance.ready;
        await instance.messageQueue;
        const ctxRecord = ctx as unknown as Record<symbol, DoCounterBucket>;
        const bucket = ctxRecord[ROOM_COUNTERS_SYMBOL];
        if (bucket) {
            resetDoBucket(bucket);
            (globalThis as Record<symbol, unknown>)[
                ACTIVE_ATTACHMENT_BUCKET_SYMBOL
            ] = bucket;
        }
    });
}

export async function readRoomCounters(
    roomId: string,
    players: readonly FastRoomClient[] = [],
    displays: readonly FastDisplayClient[] = [],
): Promise<PerfCounterSnapshot> {
    const stub = createPerfRoomStub(roomId);
    const doCounters = await runInDurableObject(
        stub,
        async (instance, ctx) => {
            await instance.ready;
            await instance.messageQueue;
            const ctxRecord = ctx as unknown as Record<symbol, DoCounterBucket>;
            const bucket =
                ctxRecord[ROOM_COUNTERS_SYMBOL] ?? createEmptyDoBucket();
            return { ...bucket };
        },
    );

    let playerWsFrames = 0;
    let playerWsBytes = 0;
    for (const player of players) {
        playerWsFrames += player.wsFrames;
        playerWsBytes += player.wsBytes;
    }

    let displayWsFrames = 0;
    let displayWsBytes = 0;
    for (const display of displays) {
        displayWsFrames += display.wsFrames;
        displayWsBytes += display.wsBytes;
    }

    return {
        ...doCounters,
        playerWsFrames,
        playerWsBytes,
        displayWsFrames,
        displayWsBytes,
    };
}

export function computeLatencyStats(samplesMs: number[]): LatencyStats {
    if (samplesMs.length === 0) {
        return {
            count: 0,
            totalMs: 0,
            meanMs: 0,
            p50Ms: 0,
            p95Ms: 0,
            p99Ms: 0,
            maxMs: 0,
            opsPerSec: 0,
        };
    }

    const sorted = [...samplesMs].sort((a, b) => a - b);
    const count = sorted.length;
    const totalMs = sorted.reduce((acc, value) => acc + value, 0);
    const meanMs = totalMs / count;
    const percentile = (p: number) => {
        const index = Math.min(count - 1, Math.max(0, Math.ceil(p * count) - 1));
        return sorted[index];
    };

    const round2 = (value: number) => Math.round(value * 100) / 100;

    return {
        count,
        totalMs: round2(totalMs),
        meanMs: round2(meanMs),
        p50Ms: round2(percentile(0.5)),
        p95Ms: round2(percentile(0.95)),
        p99Ms: round2(percentile(0.99)),
        maxMs: round2(sorted[count - 1]),
        opsPerSec: totalMs > 0 ? round2((count / totalMs) * 1000) : 0,
    };
}

export function formatPerfTable(results: ScenarioResult[]): string {
    const headers = [
        "Scenario",
        "Ops",
        "Mean(ms)",
        "p50",
        "p95",
        "max",
        "Ops/s",
        "SQL(E/R/W)",
        "SQL Bytes",
        "Alarm(G/S/D)",
        "AttW",
        "P-WS(F/B)",
        "D-WS(F/B)",
    ];

    const rows = results.map((r) => [
        r.name,
        String(r.latency.count),
        r.latency.meanMs.toFixed(2),
        r.latency.p50Ms.toFixed(2),
        r.latency.p95Ms.toFixed(2),
        r.latency.maxMs.toFixed(2),
        r.latency.opsPerSec.toFixed(1),
        `${r.counters.sqlExecs}/${r.counters.sqlReads}/${r.counters.sqlWrites}`,
        String(r.counters.sqlBytesWritten),
        `${r.counters.alarmGets}/${r.counters.alarmSets}/${r.counters.alarmDeletes}`,
        String(r.counters.attachmentWrites),
        `${r.counters.playerWsFrames}/${r.counters.playerWsBytes}`,
        `${r.counters.displayWsFrames}/${r.counters.displayWsBytes}`,
    ]);

    const widths = headers.map((header, colIndex) =>
        Math.max(
            header.length,
            ...rows.map((row) => row[colIndex].length),
        ),
    );

    const formatRow = (cols: string[]) =>
        `| ${cols.map((col, i) => (i === 0 ? col.padEnd(widths[i]) : col.padStart(widths[i]))).join(" | ")} |`;

    const separator = `|-${widths.map((w) => "-".repeat(w)).join("-|-")}-|`;

    const lines = [
        "",
        "=== GameRoom Durable Object Performance Benchmark ===",
        formatRow(headers),
        separator,
        ...rows.map(formatRow),
    ];

    const perOpLines: string[] = [];
    for (const r of results) {
        if (r.perOpCounters && Object.keys(r.perOpCounters).length > 0) {
            const entries = Object.entries(r.perOpCounters)
                .map(([k, v]) => `${k}=${v}`)
                .join(", ");
            perOpLines.push(`  - ${r.name}: ${entries}`);
        }
    }

    if (perOpLines.length > 0) {
        lines.push("", "Per-Op Counters:", ...perOpLines);
    }

    lines.push("");
    return lines.join("\n");
}
