import type { Effect } from "effect";
import type { BotDifficulty } from "./bot-profile";

type BroadcastFn = (msg: string) => void;
type SendToFn = (playerId: string, msg: string) => void;

export type { BroadcastFn, SendToFn };

export interface GameAdapter<TMessage = unknown> {
    messagePrefix: string;
    decodeMessage(
        json: Record<string, unknown>,
    ): Effect.Effect<TMessage | null, never, never>;
    processMessage(
        message: TMessage,
        broadcast: BroadcastFn,
        sendTo: SendToFn,
    ): void;
    sendStateToPlayer(playerId: string, sendTo: SendToFn): void;
    initGame(
        players: {
            id: string;
            name: string;
            isBot?: boolean;
            botDifficulty?: BotDifficulty;
        }[],
        hostId: string | null,
        broadcast: BroadcastFn,
        sendTo: SendToFn,
    ): void;
    removePlayer(
        playerId: string,
        broadcast: BroadcastFn,
        sendTo: SendToFn,
    ): void;
    endGame(broadcast: BroadcastFn, sendTo: SendToFn): void;
    setHost?(playerId: string): void;
    expireDisconnect?(
        playerId: string,
        broadcast: BroadcastFn,
        sendTo: SendToFn,
    ): void;
    resumeGame?(broadcast: BroadcastFn, sendTo: SendToFn): void;
    onPlayerJoin?(
        playerId: string,
        playerName: string,
        isReconnect: boolean,
        broadcast: BroadcastFn,
        sendTo: SendToFn,
    ): void;
}

export interface GameAdapterContext {
    persistGameSnapshot: () => void;
    getHostPlayerId: () => string | null;
    setGameTimer: (clearFn: (() => void) | null) => void;
    scheduleGameTimer?: (
        delayMs: number,
        onElapsed: (broadcast: BroadcastFn, sendTo: SendToFn) => void,
    ) => () => void;
    getBotPlayerIds?: () => readonly string[];
    getBotDifficulty?: (playerId: string) => BotDifficulty | undefined;
    isPlayerConnected?: (playerId: string) => boolean;
    scheduleBotTimer?: (
        delayMs: number,
        onElapsed: (broadcast: BroadcastFn, sendTo: SendToFn) => void,
    ) => () => void;
}

export interface GameAdapterRegistration<TMessage = unknown> {
    gameTypes: string[];
    create(
        gameType: string,
        stateRef: { current: unknown },
        adapterCtx?: GameAdapterContext,
    ): GameAdapter<TMessage>;
}
