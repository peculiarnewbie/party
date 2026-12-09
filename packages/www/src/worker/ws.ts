import { DurableObject } from "cloudflare:workers";
import { Effect, Schema } from "effect";
import {
    type GameParticipant,
    type GameParticipantStatus,
    type GameState,
    decodeClientMessage,
    encodeServerMessage,
    server,
} from "~/game";
import {
    createDefaultState,
    deletePlayerCapability,
    ensureSchema,
    loadGameSnapshot,
    loadPlayerCapabilityHash,
    loadRoomState,
    persistPlayerCapabilityHash,
    persistGameSnapshot as persistSnapshotToStorage,
    persistRoomState as persistRoomStateToStorage,
    type PersistedGameSnapshot,
} from "~/worker/room-storage";
import {
    RoomMessageDecodeError,
    formatUnknownError,
} from "~/effect/schema-helpers";
import { runObservedPromiseExit, runObservedSync } from "~/effect/runtime";
import {
    createGameAdapter,
    type GameAdapter,
    type GameAdapterContext,
} from "~/worker/game-adapter";
import {
    buildGameDisplayPayload,
    getServerGameModule,
} from "~/worker/game-registry";
import {
    createPlayerCapability,
    hashPlayerCapability,
    verifyPlayerCapability,
} from "~/worker/player-capability";

import type { DisplayState } from "~/room/display-protocol";

const HIBERNATION_TIMEOUT_MS = 3 * 60 * 60 * 1000;
const MAX_WEBSOCKET_MESSAGE_BYTES = 64 * 1024;

type RoomSession = {
    id: string;
    playerId: string | null;
    authenticated: boolean;
    lastSeen?: number;
};

type OutboxEntry =
    | { kind: "broadcast"; message: string }
    | { kind: "sendTo"; playerId: string; message: string }
    | { kind: "sendToSocket"; socket: WebSocket; message: string }
    | { kind: "room_state" }
    | { kind: "room_state_to_socket"; socket: WebSocket };

type TurnState = {
    roomDirty: boolean;
    snapshotDirty: boolean;
    displayDirty: boolean;
    alarmDirty: boolean;
    broadcastRoomStateDirty: boolean;
    customSqlWrites: Array<() => void>;
    outbox: OutboxEntry[];
};

type DurableGameTimer = {
    deadline: number;
    onElapsed: (
        broadcast: (msg: string) => void,
        sendTo: (playerId: string, msg: string) => void,
    ) => void;
    timeoutId: ReturnType<typeof setTimeout> | null;
};

function isRoomSession(value: unknown): value is RoomSession {
    if (typeof value !== "object" || value === null) {
        return false;
    }

    const session = value as Record<string, unknown>;
    return (
        typeof session.id === "string" &&
        typeof session.authenticated === "boolean" &&
        ((session.authenticated && typeof session.playerId === "string") ||
            (!session.authenticated && session.playerId === null))
    );
}

export class GameRoom extends DurableObject {
    sessions: Map<WebSocket, RoomSession>;
    displaySockets: Set<WebSocket>;
    playerSockets: Map<string, Set<WebSocket>>;
    state: GameState;
    gameStateHolder: { current: unknown };
    clearGameTimer: (() => void) | null;
    ready: Promise<void>;
    cachedAdapter: GameAdapter | null;
    cachedAdapterGameType: string | null;
    messageQueue: Promise<void>;
    activeTurn: TurnState | null;
    cachedAlarmTime: number | null | undefined;
    gameTimer: DurableGameTimer | null;
    botTimer: DurableGameTimer | null;

    constructor(ctx: DurableObjectState, env: Env) {
        super(ctx, env);
        this.sessions = new Map();
        this.displaySockets = new Set();
        this.playerSockets = new Map();
        this.state = createDefaultState();
        this.gameStateHolder = { current: null };
        this.clearGameTimer = null;
        this.cachedAdapter = null;
        this.cachedAdapterGameType = null;
        this.messageQueue = Promise.resolve();
        this.activeTurn = null;
        this.cachedAlarmTime = undefined;
        this.gameTimer = null;
        this.botTimer = null;
        if (
            typeof WebSocketRequestResponsePair !== "undefined" &&
            typeof this.ctx.setWebSocketAutoResponse === "function"
        ) {
            this.ctx.setWebSocketAutoResponse(
                new WebSocketRequestResponsePair(
                    '{"type":"room_ping"}',
                    '{"type":"room_pong","data":{}}',
                ),
            );
        }
        for (const ws of this.ctx.getWebSockets()) {
            const attachment = ws.deserializeAttachment();
            if (attachment?.role === "display") {
                this.displaySockets.add(ws);
                continue;
            }
            if (!isRoomSession(attachment)) {
                ws.close(1011, "Invalid room session");
                continue;
            }

            this.sessions.set(ws, attachment);
            if (attachment.authenticated && attachment.playerId) {
                this.bindSessionToPlayer(ws, attachment, attachment.playerId);
            }
        }
        this.ready = this.ctx.blockConcurrencyWhile(async () => {
            const exit = await runObservedPromiseExit(
                ensureSchema(this.ctx).pipe(
                    Effect.andThen(
                        Effect.sync(() => {
                            this.loadPersistedState();
                        }),
                    ),
                ),
                "game-room.snapshot.load",
                this.roomLogContext({
                    component: "game-room",
                    result: "startup",
                }),
            );

            if (exit._tag === "Failure") {
                this.state = createDefaultState();
                this.gameStateHolder.current = null;
                return;
            }
            let startupMutated = false;
            if (
                this.state.phase === "hibernated" &&
                this.state.recovery.cleanupAt === null
            ) {
                const storedAlarm =
                    (await this.ctx.storage.getAlarm?.()) ?? null;
                this.cachedAlarmTime = storedAlarm;
                this.state.recovery.cleanupAt =
                    storedAlarm ?? Date.now() + HIBERNATION_TIMEOUT_MS;
                startupMutated = true;
            }
            for (const player of this.state.players) {
                if (!this.playerSockets.has(player.id)) {
                    if (this.markPlayerOffline(player.id)) {
                        startupMutated = true;
                    }
                }
            }
            if (
                this.state.phase === "playing" &&
                !this.hasConnectedParticipants()
            ) {
                this.clearCachedAdapter();
                this.state.phase = "hibernated";
                this.state.recovery.cleanupAt =
                    Date.now() + HIBERNATION_TIMEOUT_MS;
                startupMutated = true;
            }
            if (startupMutated) {
                this.persistAllState();
                await this.reconcileAlarm();
            }
        });
    }

    private enqueue<T>(task: () => Promise<T> | T): Promise<T> {
        const work = this.messageQueue.then(async () => {
            await this.ready;
            return task();
        });
        this.messageQueue = work.then(
            () => undefined,
            () => undefined,
        );
        return work;
    }

    private async runTurn<T>(
        fn: (turn: TurnState) => Promise<T> | T,
    ): Promise<T> {
        if (this.activeTurn) {
            return fn(this.activeTurn);
        }

        const turn: TurnState = {
            roomDirty: false,
            snapshotDirty: false,
            displayDirty: false,
            alarmDirty: false,
            broadcastRoomStateDirty: false,
            customSqlWrites: [],
            outbox: [],
        };
        this.activeTurn = turn;
        let result: T;
        try {
            result = await fn(turn);
            const needsTransaction =
                turn.roomDirty ||
                turn.snapshotDirty ||
                turn.customSqlWrites.length > 0;
            if (needsTransaction) {
                this.ctx.storage.transactionSync(() => {
                    if (turn.roomDirty) {
                        runObservedSync(
                            persistRoomStateToStorage(this.ctx, this.state),
                            "game-room.snapshot.persist",
                            this.roomLogContext({
                                component: "room-storage",
                                operation: "game-room.snapshot.persist",
                                result: "room_state",
                            }),
                        );
                    }
                    if (turn.snapshotDirty) {
                        const snapshot = this.getCurrentGameSnapshot();
                        runObservedSync(
                            persistSnapshotToStorage(this.ctx, snapshot),
                            "game-room.snapshot.persist",
                            this.roomLogContext({
                                component: "room-storage",
                                operation: "game-room.snapshot.persist",
                                result: snapshot
                                    ? "snapshot"
                                    : "snapshot_cleared",
                            }),
                        );
                    }
                    for (const write of turn.customSqlWrites) {
                        write();
                    }
                });
            }
        } catch (error) {
            this.activeTurn = null;
            this.clearCachedAdapter();
            this.loadPersistedState();
            throw error;
        }

        this.activeTurn = null;

        let encodedRoomState: string | null = null;
        const getRoomStateMessage = () => {
            if (encodedRoomState === null) {
                encodedRoomState = this.roomStateMessage();
            }
            return encodedRoomState;
        };

        for (const entry of turn.outbox) {
            if (entry.kind === "broadcast") {
                this.broadcastNow(entry.message);
            } else if (entry.kind === "sendTo") {
                this.sendToNow(entry.playerId, entry.message);
            } else if (entry.kind === "sendToSocket") {
                this.sendSocket(entry.socket, entry.message);
            } else if (entry.kind === "room_state") {
                this.broadcastNow(getRoomStateMessage());
            } else if (
                entry.kind === "room_state_to_socket" &&
                !(
                    turn.broadcastRoomStateDirty &&
                    this.sessions.has(entry.socket)
                )
            ) {
                this.sendSocket(entry.socket, getRoomStateMessage());
            }
        }

        if (
            (turn.roomDirty || turn.snapshotDirty || turn.displayDirty) &&
            this.displaySockets.size > 0
        ) {
            this.broadcastDisplayState();
        }

        if (turn.alarmDirty) {
            await this.reconcileAlarm();
        }

        return result;
    }

    private clearDurableGameTimer() {
        if (
            this.gameTimer?.timeoutId !== null &&
            this.gameTimer?.timeoutId !== undefined
        ) {
            clearTimeout(this.gameTimer.timeoutId);
        }
        const hadTimer = this.gameTimer !== null || this.clearGameTimer !== null;
        this.gameTimer = null;
        this.clearGameTimer = null;
        if (hadTimer && this.activeTurn) {
            this.activeTurn.alarmDirty = true;
        }
    }

    private scheduleDurableGameTimer(
        delayMs: number,
        onElapsed: (
            broadcast: (msg: string) => void,
            sendTo: (playerId: string, msg: string) => void,
        ) => void,
    ): () => void {
        this.clearDurableGameTimer();
        const entry: DurableGameTimer = {
            deadline: Date.now() + delayMs,
            onElapsed,
            timeoutId: null,
        };
        entry.timeoutId = setTimeout(() => {
            if (this.gameTimer !== entry) return;
            const work = this.enqueue(() => this.runDueGameTimer(entry));
            this.ctx.waitUntil?.(work);
        }, delayMs);
        this.gameTimer = entry;
        const cancel = () => {
            if (this.gameTimer === entry) {
                this.clearDurableGameTimer();
            }
        };
        this.clearGameTimer = cancel;
        if (this.activeTurn) {
            this.activeTurn.alarmDirty = true;
        } else {
            void this.reconcileAlarm();
        }
        return cancel;
    }

    private async runDueGameTimer(expectedEntry?: DurableGameTimer) {
        await this.runTurn((turn) => {
            const entry = this.gameTimer;
            if (!entry) return;
            if (expectedEntry && entry !== expectedEntry) return;
            if (this.state.phase !== "playing") {
                this.clearDurableGameTimer();
                turn.alarmDirty = true;
                return;
            }
            this.clearDurableGameTimer();
            turn.alarmDirty = true;

            const { broadcast, sendTo } = this.createSocketOperations();
            entry.onElapsed(broadcast, sendTo);
            turn.snapshotDirty = true;
            turn.displayDirty = true;
        });
    }

    private clearDurableBotTimer() {
        if (
            this.botTimer?.timeoutId !== null &&
            this.botTimer?.timeoutId !== undefined
        ) {
            clearTimeout(this.botTimer.timeoutId);
        }
        const hadTimer = this.botTimer !== null;
        this.botTimer = null;
        if (hadTimer && this.activeTurn) {
            this.activeTurn.alarmDirty = true;
        }
    }

    private scheduleDurableBotTimer(
        delayMs: number,
        onElapsed: (
            broadcast: (msg: string) => void,
            sendTo: (playerId: string, msg: string) => void,
        ) => void,
    ): () => void {
        this.clearDurableBotTimer();
        const entry: DurableGameTimer = {
            deadline: Date.now() + delayMs,
            onElapsed,
            timeoutId: null,
        };
        entry.timeoutId = setTimeout(() => {
            if (this.botTimer !== entry) return;
            const work = this.enqueue(() => this.runDueBotTimer(entry));
            this.ctx.waitUntil?.(work);
        }, delayMs);
        this.botTimer = entry;
        const cancel = () => {
            if (this.botTimer === entry) {
                this.clearDurableBotTimer();
            }
        };
        if (this.activeTurn) {
            this.activeTurn.alarmDirty = true;
        } else {
            void this.reconcileAlarm();
        }
        return cancel;
    }

    private async runDueBotTimer(expectedEntry?: DurableGameTimer) {
        await this.runTurn((turn) => {
            const entry = this.botTimer;
            if (!entry) return;
            if (expectedEntry && entry !== expectedEntry) return;
            if (this.state.phase !== "playing") {
                this.clearDurableBotTimer();
                turn.alarmDirty = true;
                return;
            }
            this.clearDurableBotTimer();
            turn.alarmDirty = true;

            const { broadcast, sendTo } = this.createSocketOperations();
            entry.onElapsed(broadcast, sendTo);
            turn.snapshotDirty = true;
            turn.displayDirty = true;
        });
    }

    isBotPlayer(playerId: string): boolean {
        return this.state.players.some(
            (player) => player.id === playerId && player.isBot === true,
        );
    }

    activeAdapter(adapterCtx?: GameAdapterContext): GameAdapter | null {
        const gameType = this.state.activeGameType;
        if (!gameType) return null;

        if (this.cachedAdapter && this.cachedAdapterGameType === gameType) {
            return this.cachedAdapter;
        }

        const adapter = createGameAdapter(
            gameType,
            this.gameStateHolder,
            adapterCtx,
        );
        this.cachedAdapter = adapter;
        this.cachedAdapterGameType = gameType;
        return adapter;
    }

    clearCachedAdapter() {
        this.clearDurableGameTimer();
        this.clearDurableBotTimer();
        this.cachedAdapter = null;
        this.cachedAdapterGameType = null;
    }

    roomId() {
        return this.ctx.id.toString();
    }

    roomLogContext(
        context: {
            component?: string;
            operation?: string;
            gameType?: string | null;
            messageType?: string;
            playerId?: string | null;
            phase?: string;
            sessionCount?: number;
            result?: string;
            errorTag?: string;
            branch?: string;
        } = {},
    ) {
        return {
            roomId: this.roomId(),
            gameType: this.state.activeGameType,
            phase: this.state.phase,
            sessionCount: this.sessions.size,
            ...context,
        };
    }

    applyLoadedSnapshot(snapshot: PersistedGameSnapshot | null) {
        this.gameStateHolder.current = null;

        if (!snapshot) {
            return;
        }

        this.gameStateHolder.current = snapshot.state;
    }

    loadPersistedState() {
        this.state = runObservedSync(
            loadRoomState(this.ctx),
            "game-room.snapshot.load",
            this.roomLogContext({
                component: "room-storage",
                operation: "game-room.snapshot.load",
            }),
        );

        const snapshot = runObservedSync(
            loadGameSnapshot(this.ctx, this.state.activeGameType),
            "game-room.snapshot.load",
            this.roomLogContext({
                component: "room-storage",
                operation: "game-room.snapshot.load",
            }),
        );

        this.applyLoadedSnapshot(snapshot);
    }

    persistRoomState() {
        if (this.activeTurn) {
            this.activeTurn.roomDirty = true;
            this.activeTurn.displayDirty = true;
            return;
        }
        runObservedSync(
            persistRoomStateToStorage(this.ctx, this.state),
            "game-room.snapshot.persist",
            this.roomLogContext({
                component: "room-storage",
                operation: "game-room.snapshot.persist",
                result: "room_state",
            }),
        );
        this.broadcastDisplayState();
    }

    getCurrentGameSnapshot(): PersistedGameSnapshot | null {
        const gameType = this.state.activeGameType;
        if (!gameType || !this.gameStateHolder.current) {
            return null;
        }

        return {
            gameType,
            state: this.gameStateHolder.current,
        } as PersistedGameSnapshot;
    }

    persistGameSnapshot() {
        if (this.activeTurn) {
            this.activeTurn.snapshotDirty = true;
            this.activeTurn.displayDirty = true;
            return;
        }
        const snapshot = this.getCurrentGameSnapshot();
        runObservedSync(
            persistSnapshotToStorage(this.ctx, snapshot),
            "game-room.snapshot.persist",
            this.roomLogContext({
                component: "room-storage",
                operation: "game-room.snapshot.persist",
                result: snapshot ? "snapshot" : "snapshot_cleared",
            }),
        );
        this.broadcastDisplayState();
    }

    displayStateMessage() {
        const snapshot = this.getCurrentGameSnapshot();
        const game = buildGameDisplayPayload(
            this.state.phase === "playing" ? snapshot : null,
        );
        const data: DisplayState = {
            game,
            recovery: this.state.recovery,
            phase: this.state.phase,
            selectedGameType: this.state.selectedGameType,
            activeGameType: this.state.activeGameType,
            players: this.state.players.map(({ id, name }) => ({ id, name })),
        };
        return JSON.stringify({
            type: "display:state",
            data,
        });
    }

    broadcastDisplayState() {
        if (this.displaySockets.size === 0) return;
        const message = this.displayStateMessage();
        for (const socket of this.displaySockets) {
            try {
                socket.send(message);
            } catch {
                this.displaySockets.delete(socket);
            }
        }
    }

    persistAllState() {
        if (this.activeTurn) {
            this.activeTurn.roomDirty = true;
            this.activeTurn.snapshotDirty = true;
            this.activeTurn.displayDirty = true;
            return;
        }
        const snapshot = this.getCurrentGameSnapshot();
        this.ctx.storage.transactionSync(() => {
            runObservedSync(
                persistRoomStateToStorage(this.ctx, this.state),
                "game-room.snapshot.persist",
                this.roomLogContext({
                    component: "room-storage",
                    operation: "game-room.snapshot.persist",
                    result: "room_state",
                }),
            );
            runObservedSync(
                persistSnapshotToStorage(this.ctx, snapshot),
                "game-room.snapshot.persist",
                this.roomLogContext({
                    component: "room-storage",
                    operation: "game-room.snapshot.persist",
                    result: snapshot ? "snapshot" : "snapshot_cleared",
                }),
            );
        });
        this.broadcastDisplayState();
    }

    async scheduleHibernationCleanup() {
        this.state.recovery.cleanupAt = Date.now() + HIBERNATION_TIMEOUT_MS;
        this.persistRoomState();
        await this.scheduleAlarm();
    }

    async clearHibernationCleanup() {
        if (this.state.recovery.cleanupAt === null) {
            return;
        }
        this.state.recovery.cleanupAt = null;
        this.persistRoomState();
        await this.scheduleAlarm();
    }

    resetRoom() {
        this.clearCachedAdapter();
        this.gameStateHolder.current = null;
        this.state = createDefaultState();
    }

    async hibernateRoom() {
        if (this.state.phase !== "playing") {
            return;
        }

        this.clearCachedAdapter();
        this.state.phase = "hibernated";
        this.state.recovery.cleanupAt = Date.now() + HIBERNATION_TIMEOUT_MS;
        this.persistAllState();
        await this.scheduleAlarm();
    }

    async restartRoom() {
        this.resetRoom();
        this.persistAllState();
        await this.scheduleAlarm();
    }

    getGameParticipant(playerId: string) {
        return (
            this.state.gameParticipants.find(
                (participant) => participant.playerId === playerId,
            ) ?? null
        );
    }

    setGameParticipantStatus(
        playerId: string,
        status: GameParticipantStatus,
    ): boolean {
        const participant = this.getGameParticipant(playerId);
        if (!participant || participant.status === status) {
            return false;
        }

        participant.status = status;
        return true;
    }

    bindSessionToPlayer(ws: WebSocket, session: RoomSession, playerId: string) {
        session.playerId = playerId;
        session.authenticated = true;
        ws.serializeAttachment(session);
        const sockets = this.playerSockets.get(playerId);
        if (sockets) {
            sockets.add(ws);
            return;
        }
        this.playerSockets.set(playerId, new Set([ws]));
    }

    revokePlayerSessions(playerId: string) {
        const sockets = this.playerSockets.get(playerId);
        if (!sockets) return;

        this.playerSockets.delete(playerId);
        for (const ws of sockets) {
            const session = this.sessions.get(ws);
            if (!session) continue;
            session.playerId = null;
            session.authenticated = false;
            ws.serializeAttachment(session);
        }
    }

    removeSession(ws: WebSocket): RoomSession | null {
        const session = this.sessions.get(ws) ?? null;
        this.sessions.delete(ws);

        if (!session?.playerId) {
            return session;
        }

        const sockets = this.playerSockets.get(session.playerId);
        sockets?.delete(ws);
        if (sockets?.size === 0) {
            this.playerSockets.delete(session.playerId);
        }

        return session;
    }

    private sendSocket(ws: WebSocket, message: string) {
        try {
            ws.send(message);
        } catch {
            const work = this.enqueue(() => this.handleSocketDisconnect(ws));
            this.ctx.waitUntil?.(work);
        }
    }

    private broadcastNow(msg: string) {
        this.sessions.forEach((_, ws) => this.sendSocket(ws, msg));
    }

    private sendToNow(playerId: string, msg: string) {
        this.playerSockets
            .get(playerId)
            ?.forEach((ws) => this.sendSocket(ws, msg));
    }

    broadcast(msg: string) {
        if (this.activeTurn) {
            this.activeTurn.outbox.push({ kind: "broadcast", message: msg });
            return;
        }
        this.broadcastNow(msg);
    }

    sendTo(playerId: string, msg: string) {
        if (this.activeTurn) {
            this.activeTurn.outbox.push({
                kind: "sendTo",
                playerId,
                message: msg,
            });
            return;
        }
        this.sendToNow(playerId, msg);
    }

    private sendToSocket(ws: WebSocket, msg: string) {
        if (this.activeTurn) {
            this.activeTurn.outbox.push({
                kind: "sendToSocket",
                socket: ws,
                message: msg,
            });
            return;
        }
        this.sendSocket(ws, msg);
    }

    createSocketOperations() {
        const broadcast = (msg: string) => this.broadcast(msg);
        const sendTo = (playerId: string, msg: string) =>
            this.sendTo(playerId, msg);
        const sendToSocket = (ws: WebSocket, msg: string) =>
            this.sendToSocket(ws, msg);
        const broadcastRoomState = () => {
            if (this.activeTurn) {
                if (!this.activeTurn.broadcastRoomStateDirty) {
                    this.activeTurn.broadcastRoomStateDirty = true;
                    this.activeTurn.outbox.push({ kind: "room_state" });
                }
                return;
            }
            this.broadcastNow(this.roomStateMessage());
        };
        const sendRoomStateToSocket = (ws: WebSocket) => {
            if (this.activeTurn) {
                this.activeTurn.outbox.push({
                    kind: "room_state_to_socket",
                    socket: ws,
                });
                return;
            }
            this.sendSocket(ws, this.roomStateMessage());
        };
        const getStoredPlayerName = (playerId: string) =>
            this.state.players.find((player) => player.id === playerId)?.name ??
            "";
        const canManageHibernatedRoom = (playerId: string) => {
            const participant = this.getGameParticipant(playerId);
            return participant !== null && participant.status !== "left_game";
        };
        const activateConnectedParticipants = () => {
            this.sessions.forEach((session) => {
                if (!session.playerId) {
                    return;
                }

                const participant = this.getGameParticipant(session.playerId);
                if (
                    !participant ||
                    participant.status === "left_game" ||
                    participant.status === "sitting_out"
                ) {
                    return;
                }

                participant.status = "active";
            });
        };

        const adapterCtx: GameAdapterContext = {
            persistGameSnapshot: () => {
                this.persistGameSnapshot();
            },
            getHostPlayerId: () => this.state.hostId,
            setGameTimer: (clearFn) => {
                this.clearGameTimer = clearFn;
            },
            scheduleGameTimer: (delayMs, onElapsed) =>
                this.scheduleDurableGameTimer(delayMs, onElapsed),
            getBotPlayerIds: () =>
                this.state.players
                    .filter((player) => player.isBot === true)
                    .map((player) => player.id),
            getBotDifficulty: (playerId) =>
                this.state.players.find(
                    (player) => player.id === playerId && player.isBot === true,
                )?.botDifficulty,
            isPlayerConnected: (playerId) => this.playerSockets.has(playerId),
            scheduleBotTimer: (delayMs, onElapsed) =>
                this.scheduleDurableBotTimer(delayMs, onElapsed),
        };
        const getAdapter = () => {
            const adapter = this.activeAdapter(adapterCtx);
            adapter?.resumeGame?.(broadcast, sendTo);
            return adapter;
        };

        const rehydrateConnectedParticipants = () => {
            this.sessions.forEach((session) => {
                if (!session.playerId) {
                    return;
                }

                const participant = this.getGameParticipant(session.playerId);
                if (!participant || participant.status !== "active") {
                    return;
                }

                this.rehydratePlayerGameState(
                    session.playerId,
                    getStoredPlayerName(session.playerId),
                    broadcast,
                    sendTo,
                    adapterCtx,
                );
            });
        };

        return {
            activateConnectedParticipants,
            adapterCtx,
            broadcast,
            broadcastRoomState,
            canManageHibernatedRoom,
            getAdapter,
            getStoredPlayerName,
            rehydrateConnectedParticipants,
            sendRoomStateToSocket,
            sendTo,
            sendToSocket,
        };
    }

    async scheduleAlarm() {
        if (this.activeTurn) {
            this.activeTurn.alarmDirty = true;
            return;
        }
        await this.reconcileAlarm();
    }

    async reconcileAlarm() {
        const deadlines: Array<number | null> =
            this.state.phase === "hibernated"
                ? [this.state.recovery.cleanupAt]
                : this.state.recovery.offline
                      .filter((entry) => entry.status === "waiting")
                      .map((entry) => entry.deadline);
        if (this.state.phase === "playing" && this.gameTimer) {
            deadlines.push(this.gameTimer.deadline);
        }
        if (this.state.phase === "playing" && this.botTimer) {
            deadlines.push(this.botTimer.deadline);
        }
        for (const session of this.sessions.values()) {
            if (session.lastSeen !== undefined)
                deadlines.push(session.lastSeen + 90_000);
        }
        const times = deadlines.filter((time): time is number => time !== null);
        const next = times.length ? Math.min(...times) : null;

        if (this.cachedAlarmTime === undefined) {
            this.cachedAlarmTime =
                (await this.ctx.storage.getAlarm?.()) ?? null;
        }

        if (next === this.cachedAlarmTime) {
            return;
        }

        if (next === null) {
            await this.ctx.storage.deleteAlarm();
            this.cachedAlarmTime = null;
        } else {
            await this.ctx.storage.setAlarm(next);
            this.cachedAlarmTime = next;
        }
    }

    hasConnectedParticipants() {
        return this.state.gameParticipants.some(
            (participant) =>
                participant.status !== "left_game" &&
                participant.status !== "sitting_out" &&
                !this.isBotPlayer(participant.playerId) &&
                this.playerSockets.has(participant.playerId),
        );
    }

    transferOfflineHost(): boolean {
        const hostOffline = this.state.recovery.offline.find(
            (entry) => entry.playerId === this.state.hostId,
        );
        const hostPlayer = this.state.players.find(
            (player) => player.id === this.state.hostId,
        );
        const hostExists = Boolean(hostPlayer && !hostPlayer.isBot);
        if (hostExists && hostOffline?.status !== "expired") return false;
        const connected = this.state.players.filter(
            (player) => !player.isBot && this.playerSockets.has(player.id),
        );
        const next =
            connected.find(
                (player) =>
                    this.getGameParticipant(player.id)?.status === "active",
            ) ?? connected[0];
        if (!next || next.id === this.state.hostId) return false;
        this.state.hostId = next.id;
        const snapshot = this.getCurrentGameSnapshot();
        if (snapshot && "hostId" in snapshot.state)
            snapshot.state.hostId = next.id;
        const { adapterCtx, sendTo } = this.createSocketOperations();
        const adapter = this.activeAdapter(adapterCtx);
        adapter?.setHost?.(next.id);
        for (const playerId of this.playerSockets.keys())
            adapter?.sendStateToPlayer(playerId, sendTo);
        return true;
    }

    expireDisconnectedPlayer(playerId: string): boolean {
        const entry = this.state.recovery.offline.find(
            (entry) => entry.playerId === playerId,
        );
        if (
            !entry ||
            entry.status !== "waiting" ||
            this.playerSockets.has(playerId)
        )
            return false;
        const participant = this.getGameParticipant(playerId);
        if (
            this.state.phase === "playing" &&
            participant?.status === "disconnected"
        ) {
            const { broadcast, sendTo, getAdapter } =
                this.createSocketOperations();
            const adapter = getAdapter();
            const module = getServerGameModule(this.state.activeGameType);
            if (
                module?.capabilities?.customDisconnectExpire &&
                adapter?.expireDisconnect
            ) {
                adapter.expireDisconnect(playerId, broadcast, sendTo);
            } else {
                adapter?.removePlayer(playerId, broadcast, sendTo);
                participant.status = "sitting_out";
            }
        }
        this.state.recovery.offline = this.state.recovery.offline.map(
            (current) =>
                current.playerId === playerId
                    ? { ...current, status: "expired", deadline: null }
                    : current,
        );
        this.transferOfflineHost();
        return true;
    }

    async alarm() {
        await this.enqueue(() => this.processAlarm());
    }

    private async processAlarm() {
        await this.runTurn(async (turn) => {
            this.cachedAlarmTime = undefined;
            turn.alarmDirty = true;
            const now = Date.now();
            const { broadcast, sendTo, broadcastRoomState, getAdapter } =
                this.createSocketOperations();

            const timedOutSockets: WebSocket[] = [];
            for (const [socket, session] of this.sessions) {
                if (
                    session.lastSeen !== undefined &&
                    session.lastSeen + 90_000 <= now
                ) {
                    timedOutSockets.push(socket);
                }
            }
            for (const socket of timedOutSockets) {
                await this.handleSocketDisconnect(socket);
                try {
                    socket.close(4000, "Connection timed out");
                } catch {
                    // Ignore already-closed sockets
                }
            }

            if (this.state.phase === "hibernated") {
                if (
                    this.state.recovery.cleanupAt !== null &&
                    this.state.recovery.cleanupAt <= now
                ) {
                    if (this.playerSockets.size > 0) {
                        this.state.recovery.cleanupAt =
                            Date.now() + HIBERNATION_TIMEOUT_MS;
                        turn.roomDirty = true;
                        turn.alarmDirty = true;
                    } else {
                        this.resetRoom();
                        await this.ctx.storage.deleteAll();
                        this.cachedAlarmTime = null;
                        runObservedSync(
                            ensureSchema(this.ctx),
                            "game-room.snapshot.persist",
                            this.roomLogContext(),
                        );
                        turn.roomDirty = true;
                        turn.snapshotDirty = true;
                        broadcastRoomState();
                    }
                }
            } else {
                let expiredAny = false;
                for (const entry of this.state.recovery.offline) {
                    if (
                        entry.status === "waiting" &&
                        entry.deadline !== null &&
                        entry.deadline <= now
                    ) {
                        if (this.expireDisconnectedPlayer(entry.playerId)) {
                            expiredAny = true;
                        }
                    }
                }
                if (expiredAny) {
                    turn.roomDirty = true;
                    turn.snapshotDirty = true;
                    broadcastRoomState();
                }

                if (this.state.phase === "playing") {
                    if (this.gameTimer && this.gameTimer.deadline <= now) {
                        const entry = this.gameTimer;
                        this.clearDurableGameTimer();
                        entry.onElapsed(broadcast, sendTo);
                        turn.snapshotDirty = true;
                        turn.displayDirty = true;
                        turn.alarmDirty = true;
                    }
                    if (this.botTimer && this.botTimer.deadline <= now) {
                        const entry = this.botTimer;
                        this.clearDurableBotTimer();
                        entry.onElapsed(broadcast, sendTo);
                        turn.snapshotDirty = true;
                        turn.displayDirty = true;
                        turn.alarmDirty = true;
                    }
                    if (!this.gameTimer && !this.botTimer) {
                        getAdapter();
                    }
                }
            }
        });
    }

    roomStateMessage() {
        return encodeServerMessage({
            type: "room_state",
            data: server(this.state).getRoomState(),
        });
    }

    async fetch(request: Request): Promise<Response> {
        await this.ready;

        return this.enqueue(() => {
            const webSocketPair = new WebSocketPair();
            const [client, serverWs] = Object.values(webSocketPair);

            this.ctx.acceptWebSocket(serverWs);

            if (new URL(request.url).searchParams.get("view") === "display") {
                serverWs.serializeAttachment({ role: "display" });
                this.displaySockets.add(serverWs);
                serverWs.send(this.displayStateMessage());
                return new Response(null, { status: 101, webSocket: client });
            }

            const session: RoomSession = {
                id: crypto.randomUUID(),
                playerId: null,
                authenticated: false,
            };
            serverWs.serializeAttachment(session);
            this.sessions.set(serverWs, session);

            serverWs.send(this.roomStateMessage());

            return new Response(null, {
                status: 101,
                webSocket: client,
            });
        });
    }

    async webSocketMessage(serverWs: WebSocket, message: string | ArrayBuffer) {
        await this.enqueue(() =>
            this.processWebSocketMessage(serverWs, message),
        );
    }

    private async processWebSocketMessage(
        serverWs: WebSocket,
        message: string | ArrayBuffer,
    ) {
        if (this.displaySockets.has(serverWs)) {
            if (message === '{"type":"room_ping"}') {
                serverWs.send('{"type":"room_pong","data":{}}');
                return;
            }
            serverWs.close(1008, "Party displays are read-only");
            return;
        }
        if (typeof message !== "string") {
            return;
        }

        if (message === '{"type":"room_ping"}') {
            const session = this.sessions.get(serverWs);
            if (session) {
                session.lastSeen = Date.now();
                serverWs.serializeAttachment(session);
                serverWs.send('{"type":"room_pong","data":{}}');
                await this.reconcileAlarm();
            }
            return;
        }
        const raw = message;
        if (
            new TextEncoder().encode(raw).byteLength >
            MAX_WEBSOCKET_MESSAGE_BYTES
        ) {
            serverWs.close(1009, "Message too large");
            return;
        }

        try {
            await this.runTurn(async (turn) => {
                const {
                    activateConnectedParticipants,
                    adapterCtx,
                    broadcast,
                    broadcastRoomState,
                    canManageHibernatedRoom,
                    getAdapter,
                    getStoredPlayerName,
                    rehydrateConnectedParticipants,
                    sendRoomStateToSocket,
                    sendTo,
                    sendToSocket,
                } = this.createSocketOperations();

                const program = Effect.gen(() =>
                    function* (this: GameRoom) {
                        const json = yield* Effect.try({
                            try: () =>
                                Schema.decodeUnknownSync(
                                    Schema.fromJsonString(Schema.Unknown),
                                )(raw) as Record<string, unknown>,
                            catch: (error) =>
                                new RoomMessageDecodeError({
                                    issue: formatUnknownError(error),
                                }),
                        }).pipe(
                            Effect.catchTag(
                                "RoomMessageDecodeError",
                                (error) =>
                                    Effect.gen(function* () {
                                        yield* Effect.logWarning(
                                            "game-room.message.invalid-json",
                                        ).pipe(
                                            Effect.annotateLogs({
                                                component: "game-room",
                                                result: "ignored",
                                                errorTag: error._tag,
                                            }),
                                        );
                                        return null;
                                    }),
                            ),
                        );

                        if (!json) {
                            return;
                        }

                        const messageType =
                            typeof json.type === "string"
                                ? json.type
                                : undefined;
                        const messagePlayerId =
                            typeof json.playerId === "string"
                                ? json.playerId
                                : null;

                        yield* Effect.annotateCurrentSpan({
                            messageType: messageType ?? "unknown",
                            playerId: messagePlayerId ?? "",
                        });

                        const isSharedMessage =
                            typeof messageType === "string" &&
                            !messageType.includes(":");

                        const sharedMessage = isSharedMessage
                            ? yield* decodeClientMessage(json).pipe(
                                  Effect.tap(() =>
                                      Effect.logInfo(
                                          "game-room.room-message.decode",
                                      ).pipe(
                                          Effect.annotateLogs({
                                              component: "game-room",
                                              operation:
                                                  "game-room.room-message.decode",
                                              result: "success",
                                          }),
                                      ),
                                  ),
                                  Effect.catchTag(
                                      "RoomMessageDecodeError",
                                      (error) =>
                                          Effect.gen(function* () {
                                              yield* Effect.logWarning(
                                                  "game-room.room-message.decode",
                                              ).pipe(
                                                  Effect.annotateLogs({
                                                      component: "game-room",
                                                      operation:
                                                          "game-room.room-message.decode",
                                                      result: "ignored",
                                                      errorTag: error._tag,
                                                  }),
                                              );
                                              return null;
                                          }),
                                  ),
                              )
                            : null;

                        const session = this.sessions.get(serverWs);
                        if (!session) {
                            return;
                        }

                        const isIdentityMessage =
                            sharedMessage?.type === "identify" ||
                            sharedMessage?.type === "join";

                        if (isIdentityMessage && sharedMessage) {
                            const requestedPlayerId = sharedMessage.playerId;
                            const storedCapabilityHash =
                                yield* loadPlayerCapabilityHash(
                                    this.ctx,
                                    requestedPlayerId,
                                );
                            const existingPlayer = this.state.players.some(
                                (player) => player.id === requestedPlayerId,
                            );
                            const alreadyAuthenticated =
                                session.authenticated &&
                                session.playerId === requestedPlayerId;
                            const providedCapability =
                                sharedMessage.sessionToken ?? null;
                            const hasValidCapability =
                                alreadyAuthenticated ||
                                (storedCapabilityHash !== null &&
                                    providedCapability !== null &&
                                    (yield* Effect.promise(() =>
                                        verifyPlayerCapability(
                                            providedCapability,
                                            storedCapabilityHash,
                                        ),
                                    )));

                            if (sharedMessage.type === "identify") {
                                if (
                                    !existingPlayer &&
                                    storedCapabilityHash === null
                                ) {
                                    sendRoomStateToSocket(serverWs);
                                    sendToSocket(
                                        serverWs,
                                        encodeServerMessage({
                                            type: "room_ready",
                                            data: { authenticated: false },
                                        }),
                                    );
                                    return;
                                }

                                if (!hasValidCapability) {
                                    sendToSocket(
                                        serverWs,
                                        encodeServerMessage({
                                            type: "room_auth_error",
                                            data: {
                                                reason:
                                                    storedCapabilityHash ===
                                                    null
                                                        ? "session_required"
                                                        : "invalid_session",
                                            },
                                        }),
                                    );
                                    return;
                                }
                            } else if (!hasValidCapability) {
                                if (
                                    existingPlayer ||
                                    storedCapabilityHash !== null
                                ) {
                                    sendToSocket(
                                        serverWs,
                                        encodeServerMessage({
                                            type: "room_auth_error",
                                            data: {
                                                reason:
                                                    storedCapabilityHash ===
                                                    null
                                                        ? "session_required"
                                                        : "invalid_session",
                                            },
                                        }),
                                    );
                                    return;
                                }

                                const capability = createPlayerCapability();
                                const capabilityHash = yield* Effect.promise(
                                    () => hashPlayerCapability(capability),
                                );
                                turn.customSqlWrites.push(() => {
                                    runObservedSync(
                                        persistPlayerCapabilityHash(
                                            this.ctx,
                                            requestedPlayerId,
                                            capabilityHash,
                                        ),
                                        "game-room.capability.persist",
                                        this.roomLogContext({
                                            component: "room-storage",
                                            playerId: requestedPlayerId,
                                        }),
                                    );
                                });
                                this.bindSessionToPlayer(
                                    serverWs,
                                    session,
                                    requestedPlayerId,
                                );
                                sendToSocket(
                                    serverWs,
                                    encodeServerMessage({
                                        type: "room_session",
                                        data: {
                                            playerId: requestedPlayerId,
                                            sessionToken: capability,
                                        },
                                    }),
                                );
                            }

                            if (!session.authenticated) {
                                this.bindSessionToPlayer(
                                    serverWs,
                                    session,
                                    requestedPlayerId,
                                );
                            }
                        } else {
                            if (
                                !session.authenticated ||
                                session.playerId === null ||
                                !messagePlayerId
                            ) {
                                yield* Effect.logWarning(
                                    "game-room.identity.unbound",
                                ).pipe(
                                    Effect.annotateLogs({
                                        component: "game-room",
                                        operation: "game-room.identity.unbound",
                                        messageType: messageType ?? "unknown",
                                        playerId: messagePlayerId ?? "",
                                    }),
                                );
                                return;
                            }

                            if (session.playerId !== messagePlayerId) {
                                yield* Effect.logWarning(
                                    "game-room.identity.mismatch",
                                ).pipe(
                                    Effect.annotateLogs({
                                        component: "game-room",
                                        operation:
                                            "game-room.identity.mismatch",
                                        messageType: messageType ?? "unknown",
                                        boundPlayerId: session.playerId,
                                        messagePlayerId,
                                    }),
                                );
                                return;
                            }
                        }

                        if (
                            isIdentityMessage &&
                            sharedMessage &&
                            session.authenticated
                        ) {
                            const prevOfflineLen =
                                this.state.recovery.offline.length;
                            this.state.recovery.offline =
                                this.state.recovery.offline.filter(
                                    (entry) =>
                                        entry.playerId !==
                                        sharedMessage.playerId,
                                );
                            const clearedOffline =
                                this.state.recovery.offline.length !==
                                prevOfflineLen;
                            if (clearedOffline) {
                                turn.roomDirty = true;
                                turn.alarmDirty = true;
                                broadcastRoomState();
                            }
                            if (this.transferOfflineHost()) {
                                turn.roomDirty = true;
                                turn.snapshotDirty = true;
                                broadcastRoomState();
                            }
                        }

                        if (
                            sharedMessage?.type === "set_disconnect_grace" ||
                            sharedMessage?.type === "manage_disconnect"
                        ) {
                            if (this.state.hostId !== sharedMessage.playerId)
                                return;
                            if (sharedMessage.type === "set_disconnect_grace") {
                                this.state.recovery.graceSeconds =
                                    sharedMessage.data.seconds;
                            } else {
                                const target = sharedMessage.data.playerId;
                                const action = sharedMessage.data.action;
                                if (
                                    action === "continue" &&
                                    this.state.phase !== "hibernated"
                                ) {
                                    if (this.expireDisconnectedPlayer(target)) {
                                        turn.snapshotDirty = true;
                                    }
                                } else if (action !== "continue") {
                                    this.state.recovery.offline =
                                        this.state.recovery.offline.map(
                                            (entry) =>
                                                entry.playerId === target &&
                                                entry.status === "waiting"
                                                    ? {
                                                          ...entry,
                                                          deadline:
                                                              action === "wait"
                                                                  ? null
                                                                  : Math.max(
                                                                        Date.now(),
                                                                        entry.deadline ??
                                                                            Date.now(),
                                                                    ) + 30_000,
                                                      }
                                                    : entry,
                                        );
                                }
                            }
                            turn.roomDirty = true;
                            turn.alarmDirty = true;
                            broadcastRoomState();
                            return;
                        }

                        if (sharedMessage?.type === "identify") {
                            const participant = this.getGameParticipant(
                                sharedMessage.playerId,
                            );
                            const didChange =
                                this.state.phase !== "hibernated" &&
                                participant?.status === "disconnected" &&
                                this.setGameParticipantStatus(
                                    sharedMessage.playerId,
                                    "active",
                                );

                            if (didChange) {
                                turn.roomDirty = true;
                                broadcastRoomState();
                            }

                            if (!turn.broadcastRoomStateDirty) {
                                sendRoomStateToSocket(serverWs);
                            }

                            if (this.state.phase === "hibernated") {
                                sendToSocket(
                                    serverWs,
                                    encodeServerMessage({
                                        type: "room_ready",
                                        data: { authenticated: true },
                                    }),
                                );
                                yield* Effect.logInfo(
                                    "game-room.message.processed",
                                ).pipe(
                                    Effect.annotateLogs({
                                        component: "game-room",
                                        branch: "identify",
                                        result: "hibernated",
                                    }),
                                );
                                return;
                            }

                            const didMutateGame = this.rehydratePlayerGameState(
                                sharedMessage.playerId,
                                sharedMessage.playerName ||
                                    getStoredPlayerName(sharedMessage.playerId),
                                broadcast,
                                sendTo,
                                adapterCtx,
                            );
                            if (didMutateGame) {
                                turn.snapshotDirty = true;
                            }
                            sendToSocket(
                                serverWs,
                                encodeServerMessage({
                                    type: "room_ready",
                                    data: { authenticated: true },
                                }),
                            );
                            yield* Effect.logInfo(
                                "game-room.message.processed",
                            ).pipe(
                                Effect.annotateLogs({
                                    component: "game-room",
                                    branch: "identify",
                                    result: "ok",
                                }),
                            );
                            return;
                        }

                        if (this.state.phase === "hibernated") {
                            if (sharedMessage?.type === "resume_room") {
                                if (
                                    !canManageHibernatedRoom(
                                        sharedMessage.playerId,
                                    )
                                ) {
                                    sendRoomStateToSocket(serverWs);
                                    return;
                                }

                                this.state.recovery.cleanupAt = null;
                                this.state.phase = "playing";
                                this.state.recovery.offline =
                                    this.state.recovery.offline.map(
                                        (entry) => ({
                                            ...entry,
                                            deadline:
                                                entry.status === "waiting" &&
                                                entry.deadline !== null
                                                    ? Date.now() +
                                                      (this.state.recovery
                                                          .graceSeconds ?? 60) *
                                                          1000
                                                    : entry.deadline,
                                        }),
                                    );
                                activateConnectedParticipants();
                                turn.roomDirty = true;
                                turn.snapshotDirty = true;
                                turn.alarmDirty = true;
                                broadcastRoomState();
                                rehydrateConnectedParticipants();
                                getAdapter();
                                yield* Effect.logInfo(
                                    "game-room.message.processed",
                                ).pipe(
                                    Effect.annotateLogs({
                                        component: "game-room",
                                        branch: "resume_room",
                                        result: "ok",
                                    }),
                                );
                                return;
                            }

                            if (sharedMessage?.type === "restart_room") {
                                if (
                                    !canManageHibernatedRoom(
                                        sharedMessage.playerId,
                                    )
                                ) {
                                    sendRoomStateToSocket(serverWs);
                                    return;
                                }

                                this.resetRoom();
                                turn.roomDirty = true;
                                turn.snapshotDirty = true;
                                turn.alarmDirty = true;
                                broadcastRoomState();
                                yield* Effect.logInfo(
                                    "game-room.message.processed",
                                ).pipe(
                                    Effect.annotateLogs({
                                        component: "game-room",
                                        branch: "restart_room",
                                        result: "ok",
                                    }),
                                );
                                return;
                            }

                            sendRoomStateToSocket(serverWs);
                            return;
                        }

                        // Game-specific message routing via adapter
                        const adapter = getAdapter();
                        if (
                            adapter &&
                            typeof messageType === "string" &&
                            messageType.startsWith(adapter.messagePrefix)
                        ) {
                            const participant = session.playerId
                                ? this.getGameParticipant(session.playerId)
                                : null;
                            if (
                                participant?.status === "left_game" ||
                                participant?.status === "sitting_out"
                            )
                                return;
                            const parsed = yield* adapter.decodeMessage(json);
                            if (!parsed) return;

                            adapter.processMessage(parsed, broadcast, sendTo);
                            turn.snapshotDirty = true;
                            turn.displayDirty = true;
                            yield* Effect.logInfo(
                                "game-room.message.processed",
                            ).pipe(
                                Effect.annotateLogs({
                                    component: "game-room",
                                    branch:
                                        this.state.activeGameType ?? "unknown",
                                    result: "ok",
                                }),
                            );
                            return;
                        }

                        if (!sharedMessage) {
                            return;
                        }

                        const activeModule = getServerGameModule(
                            this.state.activeGameType,
                        );
                        const wasSeatedPlayer =
                            activeModule?.capabilities?.hasPlayer?.(
                                this.gameStateHolder.current,
                                sharedMessage.playerId,
                            ) ?? false;

                        const processResult = yield* Effect.promise(() =>
                            server(this.state).processClientMessage(
                                sharedMessage,
                                broadcast,
                                {
                                    skipBroadcast: true,
                                    isPlayerConnected: (id) =>
                                        this.playerSockets.has(id),
                                    createGameSession: () => ({
                                        gameSessionId: crypto.randomUUID(),
                                        participants: this.state.players
                                            .filter(
                                                (player) =>
                                                    player.isBot === true ||
                                                    this.playerSockets.has(
                                                        player.id,
                                                    ),
                                            )
                                            .map((player) => ({
                                                playerId: player.id,
                                                status: "active",
                                            })),
                                    }),
                                },
                            ),
                        );

                        if (
                            sharedMessage.type === "join" ||
                            sharedMessage.type === "leave"
                        ) {
                            if (this.transferOfflineHost()) {
                                turn.snapshotDirty = true;
                            }
                            turn.roomDirty = true;
                            broadcastRoomState();
                        }
                        if (
                            sharedMessage.type === "join" &&
                            this.state.phase === "playing"
                        ) {
                            const participant = this.getGameParticipant(
                                sharedMessage.playerId,
                            );
                            if (participant?.status === "disconnected") {
                                this.setGameParticipantStatus(
                                    sharedMessage.playerId,
                                    "active",
                                );
                            }

                            const joinAdapter = getAdapter();
                            const isReconnect =
                                !!participant || wasSeatedPlayer;

                            if (
                                participant?.status === "left_game" ||
                                participant?.status === "sitting_out"
                            ) {
                                return;
                            }
                            if (joinAdapter?.onPlayerJoin) {
                                joinAdapter.onPlayerJoin(
                                    sharedMessage.playerId,
                                    sharedMessage.playerName,
                                    isReconnect,
                                    broadcast,
                                    sendTo,
                                );
                                turn.snapshotDirty = true;
                            } else if (participant) {
                                this.rehydratePlayerGameState(
                                    sharedMessage.playerId,
                                    sharedMessage.playerName,
                                    broadcast,
                                    sendTo,
                                    adapterCtx,
                                );
                            }
                        }

                        if (processResult.kind === "start") {
                            if (this.state.recovery.cleanupAt !== null) {
                                this.state.recovery.cleanupAt = null;
                                turn.alarmDirty = true;
                            }
                            this.clearDurableGameTimer();
                            this.clearDurableBotTimer();
                            this.gameStateHolder.current = null;
                            turn.roomDirty = true;
                            turn.snapshotDirty = true;
                            broadcastRoomState();

                            const gameAdapter = this.activeAdapter(adapterCtx);

                            if (gameAdapter) {
                                const players = this.state.players
                                    .filter(
                                        (player) =>
                                            player.isBot === true ||
                                            this.playerSockets.has(player.id),
                                    )
                                    .map((player) => ({
                                        id: player.id,
                                        name: player.name,
                                        ...(player.isBot
                                            ? {
                                                  isBot: true,
                                                  ...(player.botDifficulty
                                                      ? {
                                                            botDifficulty:
                                                                player.botDifficulty,
                                                        }
                                                      : {}),
                                              }
                                            : {}),
                                    }));
                                gameAdapter.initGame(
                                    players,
                                    this.state.hostId,
                                    broadcast,
                                    sendTo,
                                );
                            }

                            yield* Effect.logInfo(
                                "game-room.message.processed",
                            ).pipe(
                                Effect.annotateLogs({
                                    component: "game-room",
                                    branch: "shared",
                                    result: "start",
                                }),
                            );
                            return;
                        }

                        if (processResult.kind === "end") {
                            if (processResult.gameType) {
                                const endAdapter = getAdapter();
                                if (endAdapter) {
                                    endAdapter.endGame(broadcast, sendTo);
                                }
                            }
                            this.clearCachedAdapter();
                            turn.roomDirty = true;
                            turn.snapshotDirty = true;
                            yield* Effect.logInfo(
                                "game-room.message.processed",
                            ).pipe(
                                Effect.annotateLogs({
                                    component: "game-room",
                                    branch: "shared",
                                    result: "end",
                                }),
                            );
                            return;
                        }

                        if (processResult.kind === "leave_game") {
                            const leaveAdapter = getAdapter();
                            if (leaveAdapter) {
                                leaveAdapter.removePlayer(
                                    processResult.playerId,
                                    broadcast,
                                    sendTo,
                                );
                            }
                            turn.roomDirty = true;
                            turn.snapshotDirty = true;
                            broadcastRoomState();
                            yield* Effect.logInfo(
                                "game-room.message.processed",
                            ).pipe(
                                Effect.annotateLogs({
                                    component: "game-room",
                                    branch: "shared",
                                    result: "leave_game",
                                }),
                            );
                            return;
                        }

                        if (processResult.kind === "return_to_lobby") {
                            if (this.state.recovery.cleanupAt !== null) {
                                this.state.recovery.cleanupAt = null;
                                turn.alarmDirty = true;
                            }
                            this.clearCachedAdapter();
                            this.gameStateHolder.current = null;
                            turn.roomDirty = true;
                            turn.snapshotDirty = true;
                            broadcastRoomState();
                            yield* Effect.logInfo(
                                "game-room.message.processed",
                            ).pipe(
                                Effect.annotateLogs({
                                    component: "game-room",
                                    branch: "shared",
                                    result: "return_to_lobby",
                                }),
                            );
                            return;
                        }

                        if (
                            sharedMessage.type === "select_game" ||
                            sharedMessage.type === "add_bot" ||
                            sharedMessage.type === "remove_bot" ||
                            sharedMessage.type === "set_bot_difficulty"
                        ) {
                            if (
                                this.state.phase === "lobby" &&
                                this.state.hostId === sharedMessage.playerId
                            ) {
                                turn.roomDirty = true;
                                broadcastRoomState();
                            }
                        }

                        if (sharedMessage.type === "leave") {
                            const participant = this.getGameParticipant(
                                sharedMessage.playerId,
                            );
                            if (
                                participant &&
                                participant.status !== "left_game" &&
                                participant.status !== "sitting_out"
                            ) {
                                participant.status = "left_game";
                                getAdapter()?.removePlayer(
                                    sharedMessage.playerId,
                                    broadcast,
                                    sendTo,
                                );
                                turn.snapshotDirty = true;
                            }
                            const prevOfflineLen =
                                this.state.recovery.offline.length;
                            this.state.recovery.offline =
                                this.state.recovery.offline.filter(
                                    (entry) =>
                                        entry.playerId !==
                                        sharedMessage.playerId,
                                );
                            if (
                                this.state.recovery.offline.length !==
                                prevOfflineLen
                            ) {
                                turn.alarmDirty = true;
                            }
                            const leavingPlayerId = sharedMessage.playerId;
                            turn.customSqlWrites.push(() => {
                                runObservedSync(
                                    deletePlayerCapability(
                                        this.ctx,
                                        leavingPlayerId,
                                    ),
                                    "game-room.capability.delete",
                                    this.roomLogContext({
                                        component: "room-storage",
                                        playerId: leavingPlayerId,
                                    }),
                                );
                            });
                            this.revokePlayerSessions(sharedMessage.playerId);
                        }

                        yield* Effect.logInfo(
                            "game-room.message.processed",
                        ).pipe(
                            Effect.annotateLogs({
                                component: "game-room",
                                branch: "shared",
                                result: "ok",
                            }),
                        );
                    }.call(this),
                );

                const exit = await runObservedPromiseExit(
                    program as Effect.Effect<void, unknown, never>,
                    "game-room.socket.message",
                    this.roomLogContext({
                        component: "game-room",
                    }),
                );
                if (exit._tag === "Failure") {
                    throw new Error("Turn execution failed");
                }
            });
        } catch {
            // Rollback already performed by runTurn; error already logged
        }
    }

    async webSocketClose(serverWs: WebSocket, code: number, reason: string) {
        await this.enqueue(() => this.handleSocketDisconnect(serverWs));
        try {
            const safeCode =
                code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
            serverWs.close(safeCode, reason);
        } catch {
            // Ignore already-closed or invalid close state errors
        }
    }

    async webSocketError(serverWs: WebSocket) {
        await this.enqueue(() => this.handleSocketDisconnect(serverWs));
    }

    async handleSocketDisconnect(serverWs: WebSocket) {
        await this.runTurn((turn) => {
            if (this.displaySockets.delete(serverWs)) return;
            const { broadcastRoomState } = this.createSocketOperations();
            const session = this.removeSession(serverWs);
            if (session?.lastSeen !== undefined) {
                turn.alarmDirty = true;
            }
            const closedPlayerId = session?.playerId ?? null;

            if (!closedPlayerId || this.playerSockets.has(closedPlayerId))
                return;
            this.markPlayerOffline(closedPlayerId);
            if (
                !this.hasConnectedParticipants() &&
                this.state.phase === "playing"
            ) {
                this.clearCachedAdapter();
                this.state.phase = "hibernated";
                this.state.recovery.cleanupAt =
                    Date.now() + HIBERNATION_TIMEOUT_MS;
                turn.snapshotDirty = true;
            }
            turn.roomDirty = true;
            turn.alarmDirty = true;
            broadcastRoomState();
        });
    }

    private markPlayerOffline(playerId: string): boolean {
        const player = this.state.players.find(
            (entry) => entry.id === playerId,
        );
        if (!player || player.isBot) return false;
        let mutated = false;
        const participant = this.getGameParticipant(playerId);
        if (participant?.status === "active") {
            participant.status = "disconnected";
            mutated = true;
        }
        if (
            !this.state.recovery.offline.some(
                (entry) => entry.playerId === playerId,
            )
        ) {
            const now = Date.now();
            this.state.recovery.offline.push({
                playerId: player.id,
                since: now,
                deadline:
                    this.state.recovery.graceSeconds === null
                        ? null
                        : now + this.state.recovery.graceSeconds * 1000,
                status: "waiting",
            });
            mutated = true;
        }
        return mutated;
    }

    private rehydratePlayerGameState(
        playerId: string,
        playerName: string,
        broadcast: (msg: string) => void,
        sendTo: (playerId: string, msg: string) => void,
        adapterCtx?: GameAdapterContext,
    ): boolean {
        const participant = this.getGameParticipant(playerId);
        const isRoomPlayer = this.state.players.some(
            (player) => player.id === playerId,
        );

        if (
            participant?.status === "left_game" ||
            participant?.status === "sitting_out"
        ) {
            return false;
        }

        const adapter = this.activeAdapter(adapterCtx);
        if (!adapter) return false;

        if (adapter.onPlayerJoin) {
            const isReconnect = !!participant;
            adapter.onPlayerJoin(
                playerId,
                playerName,
                isReconnect,
                broadcast,
                sendTo,
            );
            return true;
        }

        if (participant || isRoomPlayer) {
            adapter.sendStateToPlayer(playerId, sendTo);
        }
        return false;
    }
}
