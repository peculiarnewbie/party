import type { SixNimmtState } from "~/game/six-nimmt/schemas";
import { Effect, Schema } from "effect";

import {
    gameTypes,
    gameParticipantSchema,
    playerSchema,
    roomRecoverySchema,
    createRoomRecovery,
    nullablePlayerIdSchema,
} from "~/game";
import type { GameState } from "~/game";
import type { BlackjackState } from "~/game/blackjack";
import type { CheeseThiefState } from "~/game/cheese-thief";
import type { CockroachPokerState } from "~/game/cockroach-poker";
import type { Flip7State } from "~/game/flip-7";
import type { FunFactsState } from "~/game/fun-facts";
import type { GoFishState } from "~/game/go-fish";
import type { HerdState } from "~/game/herd";
import type { PerudoState } from "~/game/perudo";
import type { PokerState } from "~/game/poker";
import type { QuizState } from "~/game/quiz/schemas";
import type { RpsState } from "~/game/rps";
import type { SkullState } from "~/game/skull";
import type { SpicyState } from "~/game/spicy";
import type { YahtzeeState } from "~/game/yahtzee";
import {
    decodeWithSchema,
    extractMessageType,
    formatUnknownError,
    PersistedStateDecodeError,
    StorageReadError,
    StorageWriteError,
} from "~/effect/schema-helpers";
import { getGameStateSchema } from "~/worker/game-registry";

export const ROOM_STATE_KEY = "room_state";
export const GAME_SNAPSHOT_KEY = "game_snapshot";

type PersistedValueRow = {
    value: string;
};

type PersistedPlayerCapabilityRow = {
    capability_hash: string;
};

export type PersistedGameSnapshot =
    | { gameType: "quiz"; state: QuizState }
    | { gameType: "six_nimmt"; state: SixNimmtState }
    | {
          gameType: "go_fish";
          state: GoFishState;
      }
    | {
          gameType: "poker" | "backwards_poker";
          state: PokerState;
      }
    | {
          gameType: "blackjack";
          state: BlackjackState;
      }
    | {
          gameType: "yahtzee" | "lying_yahtzee";
          state: YahtzeeState;
      }
    | {
          gameType: "perudo";
          state: PerudoState;
      }
    | {
          gameType: "rps";
          state: RpsState;
      }
    | {
          gameType: "herd";
          state: HerdState;
      }
    | {
          gameType: "fun_facts";
          state: FunFactsState;
      }
    | {
          gameType: "cheese_thief";
          state: CheeseThiefState;
      }
    | {
          gameType: "cockroach_poker";
          state: CockroachPokerState;
      }
    | {
          gameType: "flip_7";
          state: Flip7State;
      }
    | {
          gameType: "skull";
          state: SkullState;
      }
    | {
          gameType: "spicy";
          state: SpicyState;
      };

const gameTypeSchema = Schema.Literals(gameTypes);
const roomPhaseSchema = Schema.Literals([
    "lobby",
    "playing",
    "hibernated",
] as const);

const partialRoomStateSchema = Schema.Struct({
    recovery: Schema.optionalKey(roomRecoverySchema),
    players: Schema.optionalKey(
        Schema.mutableKey(Schema.mutable(Schema.Array(playerSchema))),
    ),
    hostId: Schema.optionalKey(Schema.mutableKey(nullablePlayerIdSchema)),
    phase: Schema.optionalKey(Schema.mutableKey(roomPhaseSchema)),
    selectedGameType: Schema.optionalKey(Schema.mutableKey(gameTypeSchema)),
    activeGameType: Schema.optionalKey(
        Schema.mutableKey(Schema.NullOr(gameTypeSchema)),
    ),
    gameSessionId: Schema.optionalKey(
        Schema.mutableKey(Schema.NullOr(Schema.String)),
    ),
    gameParticipants: Schema.optionalKey(
        Schema.mutableKey(Schema.mutable(Schema.Array(gameParticipantSchema))),
    ),
});
const partialRoomStateJsonSchema = Schema.fromJsonString(partialRoomStateSchema);

function createTypedSnapshotSchema(
    gameType: PersistedGameSnapshot["gameType"],
    stateSchema: Schema.Top,
) {
    return Schema.Struct({
        gameType: Schema.mutableKey(Schema.Literal(gameType)),
        state: Schema.mutableKey(stateSchema),
    });
}

const snapshotJsonSchemaCache = new Map<string, Schema.Top>();

function getSnapshotJsonSchemaFor(
    activeGameType: string | null,
): Schema.Top | null {
    if (!activeGameType) return null;

    const cached = snapshotJsonSchemaCache.get(activeGameType);
    if (cached) return cached;

    const stateSchema = getGameStateSchema(activeGameType);
    if (!stateSchema) return null;

    const jsonSchema = Schema.fromJsonString(
        createTypedSnapshotSchema(
            activeGameType as PersistedGameSnapshot["gameType"],
            stateSchema,
        ),
    );
    snapshotJsonSchemaCache.set(activeGameType, jsonSchema);
    return jsonSchema;
}

function readMetaRow(ctx: DurableObjectState, key: string) {
    return Effect.try({
        try: () =>
            ctx.storage.sql
                .exec<PersistedValueRow>(
                    "SELECT value FROM kv WHERE key = ?",
                    key,
                )
                .toArray()[0] ?? null,
        catch: (error) =>
            new StorageReadError({
                operation: "readMetaRow",
                key,
                message: formatUnknownError(error),
            }),
    });
}

function writeMetaRow(ctx: DurableObjectState, key: string, value: string) {
    return Effect.try({
        try: () => {
            ctx.storage.sql.exec(
                "INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)",
                key,
                value,
            );
        },
        catch: (error) =>
            new StorageWriteError({
                operation: "writeMetaRow",
                key,
                message: formatUnknownError(error),
            }),
    });
}

function deleteMetaRow(ctx: DurableObjectState, key: string) {
    return Effect.try({
        try: () => {
            ctx.storage.sql.exec("DELETE FROM kv WHERE key = ?", key);
        },
        catch: (error) =>
            new StorageWriteError({
                operation: "deleteMetaRow",
                key,
                message: formatUnknownError(error),
            }),
    });
}

function decodePersistedValue<A>(
    key: string,
    rawValue: string | null,
    jsonSchema: Schema.Top,
    fallback: A,
): Effect.Effect<A, never> {
    if (rawValue === null) {
        return Effect.succeed(fallback);
    }

    return decodeWithSchema(
        jsonSchema,
        rawValue,
        (issue, raw) => {
            return new PersistedStateDecodeError({
                key,
                issue,
                fallback:
                    typeof raw === "string"
                        ? "fallback"
                        : (extractMessageType(raw) ?? "fallback"),
            });
        },
    ).pipe(
        Effect.catchTag("PersistedStateDecodeError", (error) =>
            Effect.gen(function* () {
                yield* Effect.logWarning(
                    "persisted-state.decode-fallback",
                ).pipe(
                    Effect.annotateLogs({
                        component: "room-storage",
                        operation: "game-room.snapshot.load",
                        key: error.key,
                        result: "fallback",
                        errorTag: error._tag,
                    }),
                );

                return fallback;
            }),
        ),
        // TODO: remove cast when Effect Schema v4 narrows Schema.Top through generics
    ) as Effect.Effect<A, never>;
}

export function createDefaultState(): GameState {
    return {
        recovery: createRoomRecovery(),
        players: [],
        hostId: null,
        phase: "lobby",
        selectedGameType: "quiz",
        activeGameType: null,
        gameSessionId: null,
        gameParticipants: [],
    };
}

export function ensureSchema(ctx: DurableObjectState) {
    return Effect.try({
        try: () => {
            ctx.storage.sql.exec(`
                CREATE TABLE IF NOT EXISTS kv (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                )
            `);
            ctx.storage.sql.exec(`
                CREATE TABLE IF NOT EXISTS player_capabilities (
                    player_id TEXT PRIMARY KEY,
                    capability_hash TEXT NOT NULL,
                    created_at INTEGER NOT NULL
                )
            `);
        },
        catch: (error) =>
            new StorageWriteError({
                operation: "ensureSchema",
                message: formatUnknownError(error),
            }),
    });
}

export function loadPlayerCapabilityHash(
    ctx: DurableObjectState,
    playerId: string,
): Effect.Effect<string | null, StorageReadError, never> {
    return Effect.try({
        try: () =>
            ctx.storage.sql
                .exec<PersistedPlayerCapabilityRow>(
                    "SELECT capability_hash FROM player_capabilities WHERE player_id = ?",
                    playerId,
                )
                .toArray()[0]?.capability_hash ?? null,
        catch: (error) =>
            new StorageReadError({
                operation: "loadPlayerCapabilityHash",
                key: playerId,
                message: formatUnknownError(error),
            }),
    });
}

export function persistPlayerCapabilityHash(
    ctx: DurableObjectState,
    playerId: string,
    capabilityHash: string,
): Effect.Effect<void, StorageWriteError, never> {
    return Effect.try({
        try: () => {
            ctx.storage.sql.exec(
                `
                    INSERT INTO player_capabilities (
                        player_id,
                        capability_hash,
                        created_at
                    ) VALUES (?, ?, ?)
                    ON CONFLICT(player_id) DO UPDATE SET
                        capability_hash = excluded.capability_hash,
                        created_at = excluded.created_at
                `,
                playerId,
                capabilityHash,
                Date.now(),
            );
        },
        catch: (error) =>
            new StorageWriteError({
                operation: "persistPlayerCapabilityHash",
                key: playerId,
                message: formatUnknownError(error),
            }),
    });
}

export function deletePlayerCapability(
    ctx: DurableObjectState,
    playerId: string,
): Effect.Effect<void, StorageWriteError, never> {
    return Effect.try({
        try: () => {
            ctx.storage.sql.exec(
                "DELETE FROM player_capabilities WHERE player_id = ?",
                playerId,
            );
        },
        catch: (error) =>
            new StorageWriteError({
                operation: "deletePlayerCapability",
                key: playerId,
                message: formatUnknownError(error),
            }),
    });
}

export function loadRoomState(
    ctx: DurableObjectState,
): Effect.Effect<
    GameState,
    PersistedStateDecodeError | StorageReadError,
    never
> {
    return Effect.gen(function* () {
        const row = yield* readMetaRow(ctx, ROOM_STATE_KEY);
        const persisted = yield* decodePersistedValue<Partial<GameState>>(
            ROOM_STATE_KEY,
            row?.value ?? null,
            partialRoomStateJsonSchema,
            {},
        );

        const state = {
            ...createDefaultState(),
            ...persisted,
        } as GameState;

        if (!state.gameSessionId) {
            state.gameParticipants = [];
        }

        return state;
    });
}

export function persistRoomState(
    ctx: DurableObjectState,
    state: GameState,
): Effect.Effect<void, StorageWriteError, never> {
    return writeMetaRow(ctx, ROOM_STATE_KEY, JSON.stringify(state));
}

export function loadGameSnapshot(
    ctx: DurableObjectState,
    activeGameType: GameState["activeGameType"],
): Effect.Effect<
    PersistedGameSnapshot | null,
    PersistedStateDecodeError | StorageReadError,
    never
> {
    return Effect.gen(function* () {
        const jsonSchema = getSnapshotJsonSchemaFor(activeGameType);
        if (!jsonSchema) {
            return null;
        }

        const row = yield* readMetaRow(ctx, GAME_SNAPSHOT_KEY);
        const snapshot =
            yield* decodePersistedValue<PersistedGameSnapshot | null>(
                GAME_SNAPSHOT_KEY,
                row?.value ?? null,
                jsonSchema,
                null,
            );

        return snapshot;
    });
}

export function persistGameSnapshot(
    ctx: DurableObjectState,
    snapshot: PersistedGameSnapshot | null,
): Effect.Effect<void, StorageWriteError, never> {
    if (!snapshot) {
        return deleteMetaRow(ctx, GAME_SNAPSHOT_KEY);
    }

    return writeMetaRow(ctx, GAME_SNAPSHOT_KEY, JSON.stringify(snapshot));
}
