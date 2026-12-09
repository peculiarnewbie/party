import { Effect, Schema } from "effect";

import {
    decodeWithSchema,
    encodeJsonMessage,
    extractMessageType,
    RoomMessageDecodeError,
} from "~/effect/schema-helpers";
import type { SchemaType } from "~/effect/schema-types";
import { emptyDataSchema } from "~/game/shared/wire-schemas";
import {
    nullablePlayerIdSchema,
    parsePlayerId,
    playerIdSchema,
    type PlayerId,
} from "~/game/shared/branded-ids";
import {
    botDifficultySchema,
    DEFAULT_BOT_DIFFICULTY,
    type BotDifficulty,
} from "~/game/shared/bot-profile";

export const gameTypes = [
    "quiz",
    "go_fish",
    "poker",
    "backwards_poker",
    "blackjack",
    "yahtzee",
    "lying_yahtzee",
    "perudo",
    "rps",
    "herd",
    "fun_facts",
    "cheese_thief",
    "cockroach_poker",
    "flip_7",
    "skull",
    "spicy",
    "six_nimmt",
] as const;
export type GameType = (typeof gameTypes)[number];
export type GameParticipantStatus =
    | "active"
    | "disconnected"
    | "sitting_out"
    | "left_game";

export const roomPhaseSchema = Schema.Literals([
    "lobby",
    "playing",
    "hibernated",
] as const);
export const gameTypeSchema = Schema.Literals(gameTypes);

export const GAME_RULES: Record<
    GameType,
    { label: string; minPlayers: number; maxPlayers: number | null }
> = {
    quiz: {
        label: "Quiz",
        minPlayers: 2,
        maxPlayers: null,
    },
    go_fish: {
        label: "Go Fish",
        minPlayers: 2,
        maxPlayers: 6,
    },
    poker: {
        label: "Texas Hold'em",
        minPlayers: 2,
        maxPlayers: 8,
    },
    backwards_poker: {
        label: "Backwards Poker",
        minPlayers: 2,
        maxPlayers: 8,
    },
    blackjack: {
        label: "Blackjack",
        minPlayers: 1,
        maxPlayers: 7,
    },
    yahtzee: {
        label: "Yahtzee",
        minPlayers: 2,
        maxPlayers: 10,
    },
    lying_yahtzee: {
        label: "Lying Yahtzee",
        minPlayers: 2,
        maxPlayers: 2,
    },
    perudo: {
        label: "Perudo",
        minPlayers: 2,
        maxPlayers: 8,
    },
    rps: {
        label: "RPS Tournament",
        minPlayers: 2,
        maxPlayers: null,
    },
    herd: {
        label: "Herd Mentality",
        minPlayers: 3,
        maxPlayers: null,
    },
    fun_facts: {
        label: "Fun Facts",
        minPlayers: 3,
        maxPlayers: null,
    },
    cheese_thief: {
        label: "Cheese Thief",
        minPlayers: 4,
        maxPlayers: 8,
    },
    cockroach_poker: {
        label: "Cockroach Poker",
        minPlayers: 3,
        maxPlayers: 6,
    },
    flip_7: {
        label: "Flip 7",
        minPlayers: 3,
        maxPlayers: null,
    },
    skull: {
        label: "Skull",
        minPlayers: 3,
        maxPlayers: 6,
    },
    six_nimmt: { label: "6 nimmt!", minPlayers: 2, maxPlayers: 10 },
    spicy: {
        label: "Spicy",
        minPlayers: 3,
        maxPlayers: 6,
    },
};

export function isPokerGameType(
    gameType: GameType | null,
): gameType is "poker" | "backwards_poker" {
    return gameType === "poker" || gameType === "backwards_poker";
}

export const gameWirePrefixes = [
    "quiz:",
    "go_fish:",
    "poker:",
    "blackjack:",
    "yahtzee:",
    "perudo:",
    "rps:",
    "herd:",
    "fun_facts:",
    "cheese_thief:",
    "cockroach_poker:",
    "flip_7:",
    "skull:",
    "spicy:",
    "six_nimmt:",
] as const;

export function isGameWireMessageType(type: string): boolean {
    return gameWirePrefixes.some((prefix) => type.startsWith(prefix));
}

export type RoomPhase = SchemaType<typeof roomPhaseSchema>;

export const messageTypes = [
    "set_disconnect_grace",
    "manage_disconnect",
    "identify",
    "join",
    "leave",
    "leave_game",
    "resume_room",
    "restart_room",
    "select_game",
    "add_bot",
    "remove_bot",
    "set_bot_difficulty",
    "start",
    "end",
    "return_to_lobby",
] as const;
export type MessageType = (typeof messageTypes)[number];

const playerNameSchema = Schema.String.check(Schema.isMaxLength(40));
const joinedPlayerNameSchema = playerNameSchema.check(
    Schema.isMinLength(1),
    Schema.isPattern(/\S/),
);
const sessionTokenSchema = Schema.String.check(
    Schema.isBetweenLength(43, 43),
    Schema.isPattern(/^[A-Za-z0-9_-]+$/),
);

export const playerSchema = Schema.Struct({
    id: Schema.mutableKey(playerIdSchema),
    name: Schema.mutableKey(joinedPlayerNameSchema),
    score: Schema.optionalKey(Schema.mutableKey(Schema.Number)),
    isBot: Schema.optionalKey(Schema.mutableKey(Schema.Boolean)),
    botDifficulty: Schema.optionalKey(Schema.mutableKey(botDifficultySchema)),
});

export const gameParticipantSchema = Schema.Struct({
    playerId: Schema.mutableKey(playerIdSchema),
    status: Schema.mutableKey(
        Schema.Literals([
            "active",
            "disconnected",
            "sitting_out",
            "left_game",
        ] as const),
    ),
});

export const disconnectGraceSchema = Schema.NullOr(
    Schema.Literals([30, 60, 120]),
);
export const roomRecoverySchema = Schema.Struct({
    graceSeconds: Schema.mutableKey(disconnectGraceSchema),
    offline: Schema.mutableKey(
        Schema.mutable(
            Schema.Array(
                Schema.Struct({
                    playerId: playerIdSchema,
                    since: Schema.Number,
                    deadline: Schema.NullOr(Schema.Number),
                    status: Schema.Literals(["waiting", "expired"]),
                }),
            ),
        ),
    ),
    cleanupAt: Schema.mutableKey(Schema.NullOr(Schema.Number)),
});
export type RoomRecovery = typeof roomRecoverySchema.Type;
export const createRoomRecovery = (): RoomRecovery => ({
    graceSeconds: 60,
    offline: [],
    cleanupAt: null,
});

export const gameStateSchema = Schema.Struct({
    recovery: Schema.mutableKey(roomRecoverySchema),
    players: Schema.mutableKey(Schema.mutable(Schema.Array(playerSchema))),
    hostId: Schema.mutableKey(nullablePlayerIdSchema),
    phase: Schema.mutableKey(roomPhaseSchema),
    selectedGameType: Schema.mutableKey(gameTypeSchema),
    activeGameType: Schema.mutableKey(Schema.NullOr(gameTypeSchema)),
    gameSessionId: Schema.mutableKey(Schema.NullOr(Schema.String)),
    gameParticipants: Schema.mutableKey(
        Schema.mutable(Schema.Array(gameParticipantSchema)),
    ),
});

export const roomStatePayloadSchema = Schema.Struct({
    recovery: Schema.optionalKey(roomRecoverySchema),
    players: Schema.mutableKey(Schema.mutable(Schema.Array(playerSchema))),
    hostId: Schema.mutableKey(nullablePlayerIdSchema),
    phase: Schema.mutableKey(roomPhaseSchema),
    selectedGameType: Schema.mutableKey(gameTypeSchema),
    activeGameType: Schema.mutableKey(Schema.NullOr(gameTypeSchema)),
    gameSessionId: Schema.mutableKey(Schema.NullOr(Schema.String)),
    gameParticipants: Schema.mutableKey(
        Schema.mutable(Schema.Array(gameParticipantSchema)),
    ),
});

export type Player = SchemaType<typeof playerSchema>;
export type GameParticipant = SchemaType<typeof gameParticipantSchema>;
export type GameState = SchemaType<typeof gameStateSchema>;
export type RoomStatePayload = SchemaType<typeof roomStatePayloadSchema>;

export {
    playerIdSchema,
    nullablePlayerIdSchema,
    parsePlayerId,
} from "~/game/shared/branded-ids";
export type { PlayerId } from "~/game/shared/branded-ids";
export {
    botDifficulties,
    botDifficultySchema,
    BOT_DIFFICULTY_LABELS,
    BOT_DIFFICULTY_PROFILES,
    DEFAULT_BOT_DIFFICULTY,
    nextBotDifficulty,
    resolveBotProfile,
} from "~/game/shared/bot-profile";
export type {
    BotDifficulty,
    BotProfile,
    BotTuning,
} from "~/game/shared/bot-profile";

export type RoomProcessResult =
    | { kind: "none" }
    | { kind: "start"; gameType: GameType }
    | { kind: "end"; gameType: GameType | null }
    | { kind: "return_to_lobby" }
    | { kind: "leave_game"; gameType: GameType; playerId: PlayerId };

const selectGameClientDataSchema = Schema.Struct({
    gameType: Schema.mutableKey(gameTypeSchema),
});

export const clientMessageSchema = Schema.Union([
    Schema.Struct({
        playerId: playerIdSchema,
        playerName: playerNameSchema,
        type: Schema.Literal("set_disconnect_grace"),
        data: Schema.Struct({ seconds: disconnectGraceSchema }),
    }),
    Schema.Struct({
        playerId: playerIdSchema,
        playerName: playerNameSchema,
        type: Schema.Literal("manage_disconnect"),
        data: Schema.Struct({
            playerId: playerIdSchema,
            action: Schema.Literals(["extend", "wait", "continue"]),
        }),
    }),
    Schema.Struct({
        playerId: Schema.mutableKey(playerIdSchema),
        playerName: Schema.mutableKey(playerNameSchema),
        sessionToken: Schema.optionalKey(Schema.NullOr(sessionTokenSchema)),
        type: Schema.mutableKey(Schema.Literal("identify")),
        data: Schema.mutableKey(emptyDataSchema),
    }),
    Schema.Struct({
        playerId: Schema.mutableKey(playerIdSchema),
        playerName: Schema.mutableKey(joinedPlayerNameSchema),
        sessionToken: Schema.optionalKey(Schema.NullOr(sessionTokenSchema)),
        type: Schema.mutableKey(Schema.Literal("join")),
        data: Schema.mutableKey(emptyDataSchema),
    }),
    Schema.Struct({
        playerId: Schema.mutableKey(playerIdSchema),
        playerName: Schema.mutableKey(playerNameSchema),
        type: Schema.mutableKey(Schema.Literal("leave")),
        data: Schema.mutableKey(emptyDataSchema),
    }),
    Schema.Struct({
        playerId: Schema.mutableKey(playerIdSchema),
        playerName: Schema.mutableKey(playerNameSchema),
        type: Schema.mutableKey(Schema.Literal("leave_game")),
        data: Schema.mutableKey(emptyDataSchema),
    }),
    Schema.Struct({
        playerId: Schema.mutableKey(playerIdSchema),
        playerName: Schema.mutableKey(playerNameSchema),
        type: Schema.mutableKey(Schema.Literal("resume_room")),
        data: Schema.mutableKey(emptyDataSchema),
    }),
    Schema.Struct({
        playerId: Schema.mutableKey(playerIdSchema),
        playerName: Schema.mutableKey(playerNameSchema),
        type: Schema.mutableKey(Schema.Literal("restart_room")),
        data: Schema.mutableKey(emptyDataSchema),
    }),
    Schema.Struct({
        playerId: Schema.mutableKey(playerIdSchema),
        playerName: Schema.mutableKey(playerNameSchema),
        type: Schema.mutableKey(Schema.Literal("select_game")),
        data: Schema.mutableKey(selectGameClientDataSchema),
    }),
    Schema.Struct({
        playerId: Schema.mutableKey(playerIdSchema),
        playerName: Schema.mutableKey(playerNameSchema),
        type: Schema.mutableKey(Schema.Literal("add_bot")),
        data: Schema.mutableKey(
            Schema.Struct({
                name: Schema.optionalKey(playerNameSchema),
                difficulty: Schema.optionalKey(botDifficultySchema),
            }),
        ),
    }),
    Schema.Struct({
        playerId: Schema.mutableKey(playerIdSchema),
        playerName: Schema.mutableKey(playerNameSchema),
        type: Schema.mutableKey(Schema.Literal("remove_bot")),
        data: Schema.mutableKey(
            Schema.Struct({
                botId: playerIdSchema,
            }),
        ),
    }),
    Schema.Struct({
        playerId: Schema.mutableKey(playerIdSchema),
        playerName: Schema.mutableKey(playerNameSchema),
        type: Schema.mutableKey(Schema.Literal("set_bot_difficulty")),
        data: Schema.mutableKey(
            Schema.Struct({
                botId: playerIdSchema,
                difficulty: botDifficultySchema,
            }),
        ),
    }),
    Schema.Struct({
        playerId: Schema.mutableKey(playerIdSchema),
        playerName: Schema.mutableKey(playerNameSchema),
        type: Schema.mutableKey(Schema.Literal("start")),
        data: Schema.mutableKey(emptyDataSchema),
    }),
    Schema.Struct({
        playerId: Schema.mutableKey(playerIdSchema),
        playerName: Schema.mutableKey(playerNameSchema),
        type: Schema.mutableKey(Schema.Literal("end")),
        data: Schema.mutableKey(emptyDataSchema),
    }),
    Schema.Struct({
        playerId: Schema.mutableKey(playerIdSchema),
        playerName: Schema.mutableKey(playerNameSchema),
        type: Schema.mutableKey(Schema.Literal("return_to_lobby")),
        data: Schema.mutableKey(emptyDataSchema),
    }),
]);

export const serverMessageSchema = Schema.Union([
    Schema.Struct({
        type: Schema.Literal("room_ready"),
        data: Schema.Struct({ authenticated: Schema.Boolean }),
    }),
    Schema.Struct({
        type: Schema.mutableKey(Schema.Literal("room_session")),
        data: Schema.mutableKey(
            Schema.Struct({
                playerId: Schema.mutableKey(playerIdSchema),
                sessionToken: Schema.mutableKey(sessionTokenSchema),
            }),
        ),
    }),
    Schema.Struct({
        type: Schema.mutableKey(Schema.Literal("room_auth_error")),
        data: Schema.mutableKey(
            Schema.Struct({
                reason: Schema.mutableKey(
                    Schema.Literals(["invalid_session", "session_required"]),
                ),
            }),
        ),
    }),
    Schema.Struct({
        type: Schema.mutableKey(Schema.Literal("room_state")),
        data: Schema.mutableKey(roomStatePayloadSchema),
    }),
]);

export type ClientMessage = SchemaType<typeof clientMessageSchema>;
export type ServerMessage = SchemaType<typeof serverMessageSchema>;

const clientMessageJsonSchema = Schema.fromJsonString(clientMessageSchema);

export function decodeClientMessage(
    raw: unknown,
): Effect.Effect<ClientMessage, RoomMessageDecodeError, never> {
    return decodeWithSchema(clientMessageSchema, raw, (issue, value) => {
        return new RoomMessageDecodeError({
            issue,
            messageType: extractMessageType(value),
        });
    });
}

export function decodeServerMessage(
    raw: unknown,
): Effect.Effect<ServerMessage, RoomMessageDecodeError, never> {
    return decodeWithSchema(serverMessageSchema, raw, (issue, value) => {
        return new RoomMessageDecodeError({
            issue,
            messageType: extractMessageType(value),
        });
    });
}

export function encodeServerMessage(message: ServerMessage): string {
    return encodeJsonMessage(serverMessageSchema, message);
}

function buildRoomStatePayload(state: GameState): RoomStatePayload {
    return {
        players: state.players,
        hostId: state.hostId,
        recovery: state.recovery,
        phase: state.phase,
        selectedGameType: state.selectedGameType,
        activeGameType: state.activeGameType,
        gameSessionId: state.gameSessionId,
        gameParticipants: state.gameParticipants,
    };
}

function canStartGame(
    gameType: GameType,
    playerCount: number,
): { ok: true } | { ok: false; reason: string } {
    const rules = GAME_RULES[gameType];
    if (playerCount < rules.minPlayers) {
        return {
            ok: false,
            reason: `Need at least ${rules.minPlayers} players for ${rules.label}`,
        };
    }

    if (rules.maxPlayers !== null && playerCount > rules.maxPlayers) {
        return {
            ok: false,
            reason: `${rules.label} supports up to ${rules.maxPlayers} players`,
        };
    }

    return { ok: true };
}

const BOT_NAME_POOL = [
    "Ada Bot",
    "Turing Bot",
    "Hopper Bot",
    "Euler Bot",
    "Shannon Bot",
    "Knuth Bot",
    "Babbage Bot",
    "Lovelace Bot",
    "Pascal Bot",
    "Gauss Bot",
] as const;

const MAX_ROOM_PLAYERS_WITH_BOTS = 20;

function pickBotName(existingPlayers: readonly Player[], requested?: string): string {
    const trimmed = requested?.trim();
    if (trimmed && trimmed.length > 0) {
        return trimmed.slice(0, 40);
    }
    const usedNames = new Set(existingPlayers.map((player) => player.name));
    for (const candidate of BOT_NAME_POOL) {
        if (!usedNames.has(candidate)) {
            return candidate;
        }
    }
    let counter = 1;
    while (usedNames.has(`Bot ${counter}`)) {
        counter += 1;
    }
    return `Bot ${counter}`;
}

export const server = (state: GameState) => {
    const broadcastRoomState = (broadcast: (msg: string) => void) => {
        broadcast(
            encodeServerMessage({
                type: "room_state",
                data: buildRoomStatePayload(state),
            }),
        );
    };

    const assignNextHost = () => {
        state.hostId = state.players.find((player) => !player.isBot)?.id ?? null;
        return state.hostId;
    };

    const processClientMessage = async (
        parsed: ClientMessage,
        broadcast: (msg: string) => void,
        opts?: {
            createGameSession?: (gameType: GameType) => {
                gameSessionId: string;
                participants: GameParticipant[];
            };
            isPlayerConnected?: (playerId: PlayerId) => boolean;
            skipBroadcast?: boolean;
        },
    ): Promise<RoomProcessResult> => {
        const { playerId, playerName, type } = parsed;
        const s = server(state);
        const maybeBroadcastRoomState = () => {
            if (!opts?.skipBroadcast) {
                broadcastRoomState(broadcast);
            }
        };

        if (type === "identify") {
            return { kind: "none" };
        }

        if (type === "join") {
            s.addPlayer(playerId, playerName);
            s.getOrSetHost(playerId);
            maybeBroadcastRoomState();
            return { kind: "none" };
        }

        if (type === "leave") {
            s.removePlayer(playerId);
            maybeBroadcastRoomState();
            return { kind: "none" };
        }

        if (type === "select_game") {
            if (state.phase !== "lobby" || state.hostId !== playerId) {
                return { kind: "none" };
            }

            state.selectedGameType = parsed.data.gameType;
            maybeBroadcastRoomState();
            return { kind: "none" };
        }

        if (type === "add_bot") {
            if (state.phase !== "lobby" || state.hostId !== playerId) {
                return { kind: "none" };
            }

            const added = s.addBot(parsed.data.name, parsed.data.difficulty);
            if (added) {
                maybeBroadcastRoomState();
            }
            return { kind: "none" };
        }

        if (type === "remove_bot") {
            if (state.phase !== "lobby" || state.hostId !== playerId) {
                return { kind: "none" };
            }

            const removed = s.removeBot(parsed.data.botId);
            if (removed) {
                maybeBroadcastRoomState();
            }
            return { kind: "none" };
        }

        if (type === "set_bot_difficulty") {
            if (state.phase !== "lobby" || state.hostId !== playerId) {
                return { kind: "none" };
            }

            const updated = s.setBotDifficulty(
                parsed.data.botId,
                parsed.data.difficulty,
            );
            if (updated) {
                maybeBroadcastRoomState();
            }
            return { kind: "none" };
        }

        if (type === "start") {
            if (state.phase !== "lobby" || state.hostId !== playerId) {
                return { kind: "none" };
            }

            if (
                state.recovery.offline.some(
                    (entry) => entry.status === "waiting",
                )
            ) {
                return { kind: "none" };
            }
            const isConnectedHuman = (player: Player) =>
                !player.isBot &&
                (opts?.isPlayerConnected
                    ? opts.isPlayerConnected(player.id)
                    : !state.recovery.offline.some(
                          (entry) => entry.playerId === player.id,
                      ));
            const connectedHumanCount =
                state.players.filter(isConnectedHuman).length;
            if (connectedHumanCount < 1) {
                return { kind: "none" };
            }
            const eligiblePlayerCount = state.players.filter(
                (player) => player.isBot === true || isConnectedHuman(player),
            ).length;
            const validation = canStartGame(
                state.selectedGameType,
                eligiblePlayerCount,
            );
            if (!validation.ok) {
                return { kind: "none" };
            }

            state.phase = "playing";
            state.activeGameType = state.selectedGameType;
            const session = opts?.createGameSession?.(state.activeGameType);
            if (session) {
                s.setGameSession(session.gameSessionId, session.participants);
            }
            maybeBroadcastRoomState();
            return { kind: "start", gameType: state.activeGameType };
        }

        if (type === "end") {
            if (state.phase !== "playing" || state.hostId !== playerId) {
                return { kind: "none" };
            }

            return { kind: "end", gameType: state.activeGameType };
        }

        if (type === "return_to_lobby") {
            if (state.hostId !== playerId) {
                return { kind: "none" };
            }

            state.phase = "lobby";
            state.activeGameType = null;
            s.clearGameSession();
            maybeBroadcastRoomState();
            return { kind: "return_to_lobby" };
        }

        if (type === "leave_game") {
            if (state.phase !== "playing" || !state.activeGameType) {
                return { kind: "none" };
            }

            let participant = s.getGameParticipant(playerId);
            if (!participant) {
                const isLateJoinGame =
                    state.activeGameType === "poker" ||
                    state.activeGameType === "backwards_poker";
                const isRoomPlayer = state.players.some(
                    (player) => player.id === playerId,
                );
                if (!isLateJoinGame || !isRoomPlayer) {
                    return { kind: "none" };
                }
                participant = { playerId, status: "left_game" };
                state.gameParticipants.push(participant);
            } else if (participant.status === "left_game") {
                return { kind: "none" };
            } else {
                participant.status = "left_game";
            }

            maybeBroadcastRoomState();
            return {
                kind: "leave_game",
                gameType: state.activeGameType,
                playerId,
            };
        }

        return { kind: "none" };
    };

    return {
        getOrSetHost: (playerId: PlayerId): PlayerId => {
            if (state.hostId) return state.hostId;
            state.hostId = playerId;
            return playerId;
        },

        addPlayer: (playerId: PlayerId, name: string) => {
            const existingIndex = state.players.findIndex(
                (p) => p.id === playerId,
            );
            if (existingIndex >= 0) {
                state.players[existingIndex].name = name;
                return state.players;
            }
            state.players.push({ id: playerId, name, score: 0 });
            return state.players;
        },

        removePlayer: (playerId: PlayerId) => {
            state.players = state.players.filter(({ id }) => id !== playerId);

            if (state.phase === "lobby" && state.hostId === playerId) {
                assignNextHost();
            }

            return state.players;
        },

        addBot: (
            name?: string,
            difficulty?: BotDifficulty,
        ): Player | null => {
            const maxAllowed = Math.min(
                GAME_RULES[state.selectedGameType].maxPlayers ??
                    MAX_ROOM_PLAYERS_WITH_BOTS,
                MAX_ROOM_PLAYERS_WITH_BOTS,
            );
            if (state.players.length >= maxAllowed) {
                return null;
            }
            const botId = parsePlayerId(
                `bot_${crypto.randomUUID().slice(0, 8)}`,
            );
            const bot: Player = {
                id: botId,
                name: pickBotName(state.players, name),
                score: 0,
                isBot: true,
                botDifficulty: difficulty ?? DEFAULT_BOT_DIFFICULTY,
            };
            state.players.push(bot);
            return bot;
        },

        removeBot: (botId: PlayerId): boolean => {
            const index = state.players.findIndex(
                (player) => player.id === botId && player.isBot === true,
            );
            if (index < 0) {
                return false;
            }
            state.players.splice(index, 1);
            return true;
        },

        setBotDifficulty: (
            botId: PlayerId,
            difficulty: BotDifficulty,
        ): boolean => {
            const bot = state.players.find(
                (player) => player.id === botId && player.isBot === true,
            );
            if (!bot) {
                return false;
            }
            bot.botDifficulty = difficulty;
            return true;
        },

        getPlayers: () => state.players,

        getHostId: (): PlayerId | null => state.hostId,

        getRoomState: () => buildRoomStatePayload(state),

        setGameSession: (
            gameSessionId: string,
            participants: GameParticipant[],
        ) => {
            state.gameSessionId = gameSessionId;
            state.gameParticipants = participants;
        },

        clearGameSession: () => {
            state.gameSessionId = null;
            state.gameParticipants = [];
        },

        getGameParticipant: (playerId: PlayerId) =>
            state.gameParticipants.find(
                (participant) => participant.playerId === playerId,
            ) ?? null,

        setGameParticipantStatus: (
            playerId: PlayerId,
            status: GameParticipantStatus,
        ) => {
            const participant = state.gameParticipants.find(
                (item) => item.playerId === playerId,
            );
            if (!participant) return null;
            participant.status = status;
            return participant;
        },

        processClientMessage,

        processMessage: async (
            message: string,
            broadcast: (msg: string) => void,
            opts?: {
                createGameSession?: (gameType: GameType) => {
                    gameSessionId: string;
                    participants: GameParticipant[];
                };
                isPlayerConnected?: (playerId: PlayerId) => boolean;
                skipBroadcast?: boolean;
            },
        ): Promise<RoomProcessResult> => {
            const parsed: ClientMessage | null = await Effect.runPromise(
                decodeWithSchema(clientMessageJsonSchema, message, (issue) => {
                    return new RoomMessageDecodeError({
                        issue,
                    });
                }).pipe(
                    Effect.catchTag("RoomMessageDecodeError", () =>
                        Effect.succeed(null),
                    ),
                ),
            );

            if (!parsed) {
                return { kind: "none" };
            }

            return processClientMessage(parsed, broadcast, opts);
        },
    };
};

export function getGameStartValidation(
    gameType: GameType,
    playerCount: number,
): { canStart: boolean; reason: string | null } {
    const result = canStartGame(gameType, playerCount);
    if (result.ok) {
        return { canStart: true, reason: null };
    }

    return { canStart: false, reason: result.reason };
}
