import { Effect, Schema } from "effect";

import { decodeGameClientMessageOrNull } from "~/effect/schema-helpers";
import type { SchemaType } from "~/effect/schema-types";
import type { GameType } from "~/game";
import type { PartyGame } from "~/room/display-protocol";
import type {
    ServerGameCapabilities,
    ServerGameModule,
} from "~/worker/game-registry";
import type {
    BroadcastFn,
    GameAdapter,
    GameAdapterContext,
    SendToFn,
} from "./game-adapter-types";
import {
    resolveBotProfile,
    type BotDifficulty,
    type BotProfile,
    type BotTuning,
} from "./bot-profile";
import { createRng, createSeededRng, type Rng } from "./rng";

export type ActionMap = Record<string, Schema.Top>;

export type ActionUnion<TActions extends ActionMap> = {
    [K in keyof TActions & string]: {
        type: K;
        data: SchemaType<TActions[K]>;
    };
}[keyof TActions & string];

export type DefineGameResult<
    TState,
    TEffect = unknown,
    TGameOver = unknown,
> =
    | {
          ok: true;
          state: TState;
          effects?: readonly TEffect[];
          gameOver?: TGameOver;
      }
    | {
          ok: false;
          error: string;
      };

export interface DefineGamePlayerInput {
    id: string;
    name: string;
    isBot?: boolean;
    botDifficulty?: BotDifficulty;
    botTuning?: Partial<BotTuning>;
}

export interface DefineGameContext {
    gameType: GameType;
    hostId: string | null;
    rng: Rng;
}

export interface DefineGameReduceContext {
    gameType: GameType;
    playerId: string;
    isHost: boolean;
    rng: Rng;
}

export interface DefineGamePlayerViewContext {
    gameType: GameType;
    isHost: boolean;
}

export interface DefineGameBotContext {
    playerId: string;
    gameType: GameType;
    isHost: boolean;
    rng: Rng;
    difficulty: BotDifficulty;
    tuning: BotTuning;
}

export interface DefineGameCapabilities<
    TState,
    TEffect = unknown,
    TGameOver = unknown,
> extends ServerGameCapabilities {
    onPlayerJoin?: (
        state: TState,
        playerId: string,
        playerName: string,
        isReconnect: boolean,
        ctx: DefineGameContext,
    ) => TState | DefineGameResult<TState, TEffect, TGameOver> | void;
    expireDisconnect?: (
        state: TState,
        playerId: string,
        ctx: DefineGameContext,
    ) => TState | DefineGameResult<TState, TEffect, TGameOver> | void;
}

export interface DefineGameSpec<
    TStateSchema extends Schema.Top,
    TActions extends ActionMap,
    TPlayerView,
    TPublicView = undefined,
    TEffect = unknown,
    TGameOver = unknown,
> {
    gameTypes: readonly [GameType, ...GameType[]];
    prefix: string;
    stateSchema: TStateSchema;
    actions: TActions;
    init: (
        players: readonly DefineGamePlayerInput[],
        ctx: DefineGameContext,
    ) => NoInfer<SchemaType<TStateSchema>>;
    reduce: (
        state: NoInfer<SchemaType<TStateSchema>>,
        action: NoInfer<ActionUnion<TActions>>,
        ctx: DefineGameReduceContext,
    ) => DefineGameResult<NoInfer<SchemaType<TStateSchema>>, TEffect, TGameOver>;
    publicView?: (
        state: NoInfer<SchemaType<TStateSchema>>,
        gameType: GameType,
    ) => TPublicView;
    toDisplayGame?: (
        publicView: NoInfer<TPublicView>,
        gameType: GameType,
        state: NoInfer<SchemaType<TStateSchema>>,
    ) => PartyGame | null;
    playerView: (
        state: NoInfer<SchemaType<TStateSchema>>,
        playerId: string,
        publicView: NoInfer<TPublicView>,
        ctx: DefineGamePlayerViewContext,
    ) => TPlayerView;
    getPlayerIds?: (
        state: NoInfer<SchemaType<TStateSchema>>,
    ) => readonly string[];
    onPlayerLeave: (
        state: NoInfer<SchemaType<TStateSchema>>,
        playerId: string,
        ctx: DefineGameContext,
    ) =>
        | NoInfer<SchemaType<TStateSchema>>
        | DefineGameResult<
              NoInfer<SchemaType<TStateSchema>>,
              TEffect,
              TGameOver
          >;
    onEnd: (
        state: NoInfer<SchemaType<TStateSchema>>,
        ctx: DefineGameContext,
    ) =>
        | NoInfer<SchemaType<TStateSchema>>
        | DefineGameResult<
              NoInfer<SchemaType<TStateSchema>>,
              TEffect,
              TGameOver
          >;
    nextTickDelayMs?: (
        state: NoInfer<SchemaType<TStateSchema>>,
        gameType: GameType,
    ) => number | null;
    onTick?: (
        state: NoInfer<SchemaType<TStateSchema>>,
        ctx: DefineGameContext,
    ) =>
        | NoInfer<SchemaType<TStateSchema>>
        | DefineGameResult<
              NoInfer<SchemaType<TStateSchema>>,
              TEffect,
              TGameOver
          >;
    botAction?: (
        view: NoInfer<TPlayerView>,
        ctx: DefineGameBotContext,
    ) => NoInfer<ActionUnion<TActions>> | null;
    botThinkDelayMs?:
        | number
        | ((rng: Rng, state: NoInfer<SchemaType<TStateSchema>>) => number);
    capabilities?: DefineGameCapabilities<
        NoInfer<SchemaType<TStateSchema>>,
        TEffect,
        TGameOver
    >;
    staleGuard?: boolean;
    createRng?: () => Rng;
}

export interface DefinedGame<
    TStateSchema extends Schema.Top,
    TActions extends ActionMap,
    TPlayerView,
    TPublicView = undefined,
    TEffect = unknown,
    TGameOver = unknown,
> extends ServerGameModule {
    readonly spec: DefineGameSpec<
        TStateSchema,
        TActions,
        TPlayerView,
        TPublicView,
        TEffect,
        TGameOver
    >;
}

interface DecodedActionMessage<TActions extends ActionMap> {
    action: ActionUnion<TActions>;
    playerId: string;
    expectedVersion?: number;
}

const STALE_VERSION_ERROR = "The turn has changed. Choose again.";
const DEFAULT_BOT_THINK_DELAY_MS = 1100;

export function fingerprintState(state: unknown): number {
    const json = JSON.stringify(state) ?? "";
    let hash = 2166136261;
    for (let index = 0; index < json.length; index++) {
        hash ^= json.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

function isDefineGameResult<TState, TEffect, TGameOver>(
    value: unknown,
): value is DefineGameResult<TState, TEffect, TGameOver> {
    return (
        typeof value === "object" &&
        value !== null &&
        "ok" in value &&
        typeof (value as { ok: unknown }).ok === "boolean"
    );
}

function normalizeResult<TState, TEffect, TGameOver>(
    value: TState | DefineGameResult<TState, TEffect, TGameOver>,
): DefineGameResult<TState, TEffect, TGameOver> {
    if (isDefineGameResult<TState, TEffect, TGameOver>(value)) {
        return value;
    }
    return { ok: true, state: value };
}

function defaultGetPlayerIds(state: unknown): readonly string[] {
    const maybePlayers = (
        state as { players?: readonly { id: string }[] } | null
    )?.players;
    if (!Array.isArray(maybePlayers)) {
        return [];
    }
    return maybePlayers.map((player) => player.id);
}

export function defineGame<
    TStateSchema extends Schema.Top,
    TActions extends ActionMap,
    TPlayerView,
    TPublicView = undefined,
    TEffect = unknown,
    TGameOver = unknown,
>(
    spec: DefineGameSpec<
        TStateSchema,
        TActions,
        TPlayerView,
        TPublicView,
        TEffect,
        TGameOver
    >,
): DefinedGame<
    TStateSchema,
    TActions,
    TPlayerView,
    TPublicView,
    TEffect,
    TGameOver
> {
    type TState = SchemaType<TStateSchema>;

    const messagePrefix = `${spec.prefix}:`;
    const stateType = `${spec.prefix}:state`;
    const actionType = `${spec.prefix}:action`;
    const errorType = `${spec.prefix}:error`;
    const gameOverType = `${spec.prefix}:game_over`;

    const wireSchemas = new Map<
        string,
        { actionName: keyof TActions & string; schema: Schema.Top }
    >();
    for (const [actionName, dataSchema] of Object.entries(spec.actions)) {
        const wireType = `${spec.prefix}:${actionName}`;
        wireSchemas.set(wireType, {
            actionName: actionName as keyof TActions & string,
            schema: Schema.Struct({
                type: Schema.Literal(wireType),
                data: dataSchema,
                playerId: Schema.optionalKey(Schema.String),
                playerName: Schema.optionalKey(Schema.String),
                expectedVersion: Schema.optionalKey(Schema.Number),
            }),
        });
    }

    const resolvePlayerIds = (state: TState): readonly string[] =>
        spec.getPlayerIds ? spec.getPlayerIds(state) : defaultGetPlayerIds(state);

    const computePublicView = (
        state: TState,
        gameType: GameType,
    ): TPublicView =>
        spec.publicView
            ? spec.publicView(state, gameType)
            : (undefined as TPublicView);

    const createAdapter = (
        gameType: string,
        stateRef: { current: unknown },
        adapterCtx?: GameAdapterContext,
    ): GameAdapter<DecodedActionMessage<TActions>> => {
        const resolvedGameType = gameType as GameType;
        const rng = spec.createRng ? spec.createRng() : createRng();
        let cancelTickTimer: (() => void) | null = null;
        let cancelBotTimer: (() => void) | null = null;
        let knownBotIds: string[] = [];
        let knownBotProfiles = new Map<string, BotProfile>();

        const getBotProfile = (botId: string): BotProfile => {
            const liveDifficulty = adapterCtx?.getBotDifficulty?.(botId);
            if (liveDifficulty !== undefined) {
                return resolveBotProfile(liveDifficulty);
            }
            return knownBotProfiles.get(botId) ?? resolveBotProfile();
        };

        const getHostId = () => adapterCtx?.getHostPlayerId() ?? null;

        const stateVersionOf = (state: TState): number | null =>
            spec.staleGuard ? fingerprintState(state) : null;

        const encodeStateMessage = (
            view: TPlayerView,
            version: number | null,
        ): string =>
            JSON.stringify(
                version === null
                    ? { type: stateType, data: view }
                    : { type: stateType, data: view, _v: version },
            );

        const sendError = (
            playerId: string,
            message: string,
            sendTo: SendToFn,
        ) => {
            sendTo(
                playerId,
                JSON.stringify({ type: errorType, data: { message } }),
            );
        };

        const sendStateToAll = (state: TState, sendTo: SendToFn) => {
            const pub = computePublicView(state, resolvedGameType);
            const hostId = getHostId();
            const botSet = new Set(
                adapterCtx?.getBotPlayerIds?.() ?? knownBotIds,
            );
            const isConnected = adapterCtx?.isPlayerConnected;
            const version = stateVersionOf(state);

            for (const playerId of resolvePlayerIds(state)) {
                if (botSet.has(playerId)) {
                    continue;
                }
                if (isConnected && !isConnected(playerId)) {
                    continue;
                }
                const view = spec.playerView(state, playerId, pub, {
                    gameType: resolvedGameType,
                    isHost: hostId === playerId,
                });
                sendTo(playerId, encodeStateMessage(view, version));
            }
        };

        const findNextBotAction = (
            state: TState,
        ): {
            botId: string;
            action: ActionUnion<TActions>;
            profile: BotProfile;
        } | null => {
            if (!spec.botAction) {
                return null;
            }
            const candidateBots =
                adapterCtx?.getBotPlayerIds?.() ?? knownBotIds;
            if (candidateBots.length === 0) {
                return null;
            }
            const activePlayerIds = new Set(resolvePlayerIds(state));
            const activeBots = candidateBots.filter((id) =>
                activePlayerIds.has(id),
            );
            if (activeBots.length === 0) {
                return null;
            }
            const pub = computePublicView(state, resolvedGameType);
            const hostId = getHostId();
            for (const botId of activeBots) {
                const profile = getBotProfile(botId);
                const view = spec.playerView(state, botId, pub, {
                    gameType: resolvedGameType,
                    isHost: hostId === botId,
                });
                const action = spec.botAction(view, {
                    playerId: botId,
                    gameType: resolvedGameType,
                    isHost: hostId === botId,
                    rng,
                    difficulty: profile.difficulty,
                    tuning: profile.tuning,
                });
                if (action !== null) {
                    return { botId, action, profile };
                }
            }
            return null;
        };

        const armTickTimer = (state: TState) => {
            if (
                !spec.nextTickDelayMs ||
                !spec.onTick ||
                !adapterCtx?.scheduleGameTimer
            ) {
                return;
            }
            cancelTickTimer?.();
            cancelTickTimer = null;

            const delayMs = spec.nextTickDelayMs(state, resolvedGameType);
            if (delayMs === null || delayMs === undefined) {
                return;
            }

            cancelTickTimer = adapterCtx.scheduleGameTimer(
                Math.max(0, delayMs),
                (broadcast, sendTo) => {
                    cancelTickTimer = null;
                    const current = stateRef.current as TState | null;
                    if (!current || !spec.onTick) return;
                    const outcome = normalizeResult(
                        spec.onTick(current, {
                            gameType: resolvedGameType,
                            hostId: getHostId(),
                            rng,
                        }),
                    );
                    applyResult(outcome, null, broadcast, sendTo);
                },
            );
        };

        const armBotTimer = (state: TState) => {
            if (!spec.botAction || !adapterCtx?.scheduleBotTimer) {
                return;
            }
            cancelBotTimer?.();
            cancelBotTimer = null;

            const pending = findNextBotAction(state);
            if (!pending) {
                return;
            }

            const baseDelayMs =
                typeof spec.botThinkDelayMs === "function"
                    ? spec.botThinkDelayMs(rng, state)
                    : (spec.botThinkDelayMs ?? DEFAULT_BOT_THINK_DELAY_MS);
            const delayMs = Math.round(
                baseDelayMs * pending.profile.tuning.thinkDelayScale,
            );

            cancelBotTimer = adapterCtx.scheduleBotTimer(
                Math.max(0, delayMs),
                (broadcast, sendTo) => {
                    cancelBotTimer = null;
                    const current = stateRef.current as TState | null;
                    if (!current) return;
                    const next = findNextBotAction(current);
                    if (!next) return;
                    const hostId = getHostId();
                    const outcome = spec.reduce(current, next.action, {
                        gameType: resolvedGameType,
                        playerId: next.botId,
                        isHost: hostId === next.botId,
                        rng,
                    });
                    applyResult(outcome, next.botId, broadcast, sendTo);
                },
            );
        };

        const applyResult = (
            result: DefineGameResult<TState, TEffect, TGameOver>,
            actorId: string | null,
            broadcast: BroadcastFn,
            sendTo: SendToFn,
        ) => {
            if (!result.ok) {
                if (actorId) {
                    sendError(actorId, result.error, sendTo);
                }
                return;
            }

            stateRef.current = result.state;

            if (result.effects) {
                for (const effect of result.effects) {
                    broadcast(
                        JSON.stringify({ type: actionType, data: effect }),
                    );
                }
            }

            sendStateToAll(result.state, sendTo);

            if (result.gameOver !== undefined) {
                broadcast(
                    JSON.stringify({
                        type: gameOverType,
                        data: result.gameOver,
                    }),
                );
            }

            armTickTimer(result.state);
            armBotTimer(result.state);
        };

        const adapter: GameAdapter<DecodedActionMessage<TActions>> = {
            messagePrefix,

            decodeMessage(json) {
                const rawType =
                    typeof json.type === "string" ? json.type : undefined;
                if (!rawType) {
                    return Effect.succeed(null);
                }
                const entry = wireSchemas.get(rawType);
                if (!entry) {
                    return Effect.succeed(null);
                }
                return decodeGameClientMessageOrNull(
                    spec.prefix,
                    entry.schema,
                    json,
                    {
                        component: spec.prefix,
                        operation: `${spec.prefix}.message.decode`,
                    },
                ).pipe(
                    Effect.map((decoded) => {
                        if (!decoded) {
                            return null;
                        }
                        const typed = decoded as {
                            data: unknown;
                            playerId?: string;
                            expectedVersion?: number;
                        };
                        return {
                            action: {
                                type: entry.actionName,
                                data: typed.data,
                            } as ActionUnion<TActions>,
                            playerId:
                                typeof json.playerId === "string"
                                    ? json.playerId
                                    : (typed.playerId ?? ""),
                            expectedVersion: typed.expectedVersion,
                        };
                    }),
                );
            },

            processMessage(message, broadcast, sendTo) {
                const state = stateRef.current as TState | null;
                if (!state) return;

                const currentVersion = stateVersionOf(state);
                if (
                    currentVersion !== null &&
                    message.expectedVersion !== undefined &&
                    message.expectedVersion !== currentVersion
                ) {
                    const pub = computePublicView(state, resolvedGameType);
                    const currentHostId = getHostId();
                    const view = spec.playerView(state, message.playerId, pub, {
                        gameType: resolvedGameType,
                        isHost: currentHostId === message.playerId,
                    });
                    sendTo(
                        message.playerId,
                        encodeStateMessage(view, currentVersion),
                    );
                    sendError(message.playerId, STALE_VERSION_ERROR, sendTo);
                    return;
                }

                const hostId = getHostId();
                const result = spec.reduce(state, message.action, {
                    gameType: resolvedGameType,
                    playerId: message.playerId,
                    isHost: hostId === message.playerId,
                    rng,
                });
                applyResult(result, message.playerId, broadcast, sendTo);
            },

            sendStateToPlayer(playerId, sendTo) {
                const state = stateRef.current as TState | null;
                if (!state) return;
                const pub = computePublicView(state, resolvedGameType);
                const hostId = getHostId();
                const view = spec.playerView(state, playerId, pub, {
                    gameType: resolvedGameType,
                    isHost: hostId === playerId,
                });
                sendTo(playerId, encodeStateMessage(view, stateVersionOf(state)));
            },

            initGame(players, hostId, _broadcast, sendTo) {
                knownBotIds = players
                    .filter((player) => player.isBot === true)
                    .map((player) => player.id);
                knownBotProfiles = new Map(
                    players
                        .filter((player) => player.isBot === true)
                        .map((player) => [
                            player.id,
                            resolveBotProfile(player.botDifficulty),
                        ]),
                );
                const initial = spec.init(players, {
                    gameType: resolvedGameType,
                    hostId,
                    rng,
                });
                stateRef.current = initial;
                sendStateToAll(initial, sendTo);
                armTickTimer(initial);
                armBotTimer(initial);
            },

            removePlayer(playerId, broadcast, sendTo) {
                const state = stateRef.current as TState | null;
                if (!state) return;
                const outcome = normalizeResult(
                    spec.onPlayerLeave(state, playerId, {
                        gameType: resolvedGameType,
                        hostId: getHostId(),
                        rng,
                    }),
                );
                applyResult(outcome, null, broadcast, sendTo);
            },

            endGame(broadcast, sendTo) {
                const state = stateRef.current as TState | null;
                if (!state) return;
                const outcome = normalizeResult(
                    spec.onEnd(state, {
                        gameType: resolvedGameType,
                        hostId: getHostId(),
                        rng,
                    }),
                );
                applyResult(outcome, null, broadcast, sendTo);
            },

            resumeGame() {
                const state = stateRef.current as TState | null;
                if (!state) return;
                if (!cancelTickTimer) {
                    armTickTimer(state);
                }
                if (!cancelBotTimer) {
                    armBotTimer(state);
                }
            },
        };

        if (spec.capabilities?.onPlayerJoin) {
            const onPlayerJoin = spec.capabilities.onPlayerJoin;
            adapter.onPlayerJoin = (
                playerId,
                playerName,
                isReconnect,
                broadcast,
                sendTo,
            ) => {
                const state = stateRef.current as TState | null;
                if (!state) return;
                const outcome = onPlayerJoin(
                    state,
                    playerId,
                    playerName,
                    isReconnect,
                    {
                        gameType: resolvedGameType,
                        hostId: getHostId(),
                        rng,
                    },
                );
                if (outcome !== undefined) {
                    applyResult(
                        normalizeResult(outcome),
                        playerId,
                        broadcast,
                        sendTo,
                    );
                }
            };
        }

        if (spec.capabilities?.expireDisconnect) {
            const expireDisconnect = spec.capabilities.expireDisconnect;
            adapter.expireDisconnect = (playerId, broadcast, sendTo) => {
                const state = stateRef.current as TState | null;
                if (!state) return;
                const outcome = expireDisconnect(state, playerId, {
                    gameType: resolvedGameType,
                    hostId: getHostId(),
                    rng,
                });
                if (outcome !== undefined) {
                    applyResult(
                        normalizeResult(outcome),
                        null,
                        broadcast,
                        sendTo,
                    );
                }
            };
        }

        return adapter;
    };

    const serverCapabilities: ServerGameCapabilities | undefined =
        spec.capabilities
            ? {
                  customDisconnectExpire:
                      spec.capabilities.customDisconnectExpire,
                  hasPlayer: spec.capabilities.hasPlayer,
              }
            : undefined;

    return {
        spec,
        gameTypes: spec.gameTypes,
        stateSchema: spec.stateSchema,
        createAdapter: createAdapter as ServerGameModule["createAdapter"],
        getDisplayGame: spec.toDisplayGame
            ? (state, gameType) => {
                  const typedState = state as TState;
                  const pub = computePublicView(typedState, gameType);
                  return spec.toDisplayGame!(pub, gameType, typedState);
              }
            : undefined,
        capabilities: serverCapabilities,
    };
}

export interface SimulateBotGameOptions {
    seed?: number;
    maxSteps?: number;
    gameType?: GameType;
}

export interface SimulateBotGameResult<
    TState,
    TEffect = unknown,
    TGameOver = unknown,
> {
    state: TState;
    steps: number;
    effects: TEffect[];
    gameOver: TGameOver | undefined;
    finished: boolean;
}

export function simulateBotGame<
    TStateSchema extends Schema.Top,
    TActions extends ActionMap,
    TPlayerView,
    TPublicView = undefined,
    TEffect = unknown,
    TGameOver = unknown,
>(
    game: DefinedGame<
        TStateSchema,
        TActions,
        TPlayerView,
        TPublicView,
        TEffect,
        TGameOver
    >,
    players: readonly DefineGamePlayerInput[],
    opts: SimulateBotGameOptions = {},
): SimulateBotGameResult<SchemaType<TStateSchema>, TEffect, TGameOver> {
    type TState = SchemaType<TStateSchema>;

    const { spec } = game;
    const rng = createSeededRng(opts.seed ?? 1);
    const maxSteps = opts.maxSteps ?? 1000;
    const gameType = opts.gameType ?? spec.gameTypes[0];
    const hostId = players[0]?.id ?? null;

    let state: TState = spec.init(
        players.map((player) => ({ ...player, isBot: player.isBot ?? true })),
        { gameType, hostId, rng },
    );
    const effects: TEffect[] = [];
    let gameOver: TGameOver | undefined;
    let steps = 0;
    let finished = false;

    const getPlayerIds = (current: TState): readonly string[] =>
        spec.getPlayerIds
            ? spec.getPlayerIds(current)
            : defaultGetPlayerIds(current);

    const botProfiles = new Map<string, BotProfile>(
        players.map((player) => [
            player.id,
            resolveBotProfile(player.botDifficulty, player.botTuning),
        ]),
    );

    while (steps < maxSteps) {
        let progressed = false;

        if (spec.botAction) {
            const pub = spec.publicView
                ? spec.publicView(state, gameType)
                : (undefined as TPublicView);

            for (const playerId of getPlayerIds(state)) {
                const profile = botProfiles.get(playerId) ?? resolveBotProfile();
                const view = spec.playerView(state, playerId, pub, {
                    gameType,
                    isHost: hostId === playerId,
                });
                const action = spec.botAction(view, {
                    playerId,
                    gameType,
                    isHost: hostId === playerId,
                    rng,
                    difficulty: profile.difficulty,
                    tuning: profile.tuning,
                });
                if (action !== null) {
                    const result = spec.reduce(state, action, {
                        gameType,
                        playerId,
                        isHost: hostId === playerId,
                        rng,
                    });
                    if (!result.ok) {
                        throw new Error(
                            `Bot action rejected for ${playerId}: ${result.error}`,
                        );
                    }
                    state = result.state;
                    if (result.effects) {
                        effects.push(...result.effects);
                    }
                    steps += 1;
                    progressed = true;
                    if (result.gameOver !== undefined) {
                        gameOver = result.gameOver;
                        finished = true;
                    }
                    break;
                }
            }
        }

        if (finished) {
            break;
        }

        if (!progressed && spec.nextTickDelayMs && spec.onTick) {
            const delay = spec.nextTickDelayMs(state, gameType);
            if (delay !== null && delay !== undefined) {
                const result = normalizeResult(
                    spec.onTick(state, { gameType, hostId, rng }),
                );
                if (!result.ok) {
                    throw new Error(`Tick rejected: ${result.error}`);
                }
                state = result.state;
                if (result.effects) {
                    effects.push(...result.effects);
                }
                steps += 1;
                progressed = true;
                if (result.gameOver !== undefined) {
                    gameOver = result.gameOver;
                    finished = true;
                    break;
                }
            }
        }

        if (!progressed) {
            finished = true;
            break;
        }
    }

    return {
        state,
        steps,
        effects,
        gameOver,
        finished,
    };
}
