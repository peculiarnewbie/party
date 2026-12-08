import type { Schema } from "effect";
import { createSignal } from "solid-js";
import { decodeUnknownSync } from "~/effect/schema-helpers";
import type { SchemaType } from "~/effect/schema-types";
import type { RoomTransport } from "~/room/room-transport";
import type { GameConnection } from "./connection";

export interface CreateGameConnectionOptions<
    ViewSchema extends Schema.Top,
    ServerSchema extends Schema.Top,
    TStateType extends string,
> {
    stateType: TStateType;
    prefix: string;
    envelope: () => { playerId: string | null; playerName: string };
    playerViewSchema: ViewSchema;
    serverMessageSchema: ServerSchema;
}

export function createGameConnectionFromTransport<
    ViewSchema extends Schema.Top,
    ServerSchema extends Schema.Top,
    TStateType extends string,
    TOutgoing extends { type: string },
    TEvent extends { type: string } = never,
>(
    transport: RoomTransport,
    options: CreateGameConnectionOptions<ViewSchema, ServerSchema, TStateType>,
): GameConnection<SchemaType<ViewSchema>, TOutgoing, TEvent> {
    let latestVersion: number | undefined;
    const [view, setView] = createSignal<SchemaType<ViewSchema> | null>(() => {
        const cached = transport.latest(options.stateType);
        if (
            typeof cached !== "object" ||
            cached === null ||
            !("data" in cached)
        )
            return null;
        if ("_v" in cached && typeof cached._v === "number") {
            latestVersion = cached._v;
        }
        try {
            return decodeUnknownSync(options.playerViewSchema, cached.data);
        } catch {
            return null;
        }
    });
    const [error, setError] = createSignal<string | null>(null);
    const clearError = () => setError(null);
    const errorType = `${options.prefix}error`;
    const handlers = new Set<(event: TEvent) => void>();

    const handleMessage = (raw: Record<string, unknown>) => {
        if (typeof raw.type !== "string") return;
        if (!raw.type.startsWith(options.prefix)) return;

        let message: SchemaType<ServerSchema> & { type: string };
        try {
            message = decodeUnknownSync(
                options.serverMessageSchema,
                raw,
            ) as SchemaType<ServerSchema> & { type: string };
        } catch {
            setError("Game update could not be read — please reload the page.");
            return;
        }

        if (message.type === options.stateType) {
            if (typeof raw._v === "number") {
                latestVersion = raw._v;
            }
            const data = (
                message as unknown as { data: SchemaType<ViewSchema> }
            ).data;
            setError(null);
            setView(() => data);
            return;
        }

        if (message.type === errorType) {
            const payload = (message as unknown as { data?: unknown }).data;
            if (
                typeof payload === "object" &&
                payload !== null &&
                "message" in payload &&
                typeof (payload as { message: unknown }).message === "string"
            ) {
                setError((payload as { message: string }).message);
            }
        }

        for (const handler of handlers) {
            handler(message as unknown as TEvent);
        }
    };

    const unsubscribe = transport.subscribe(handleMessage);

    return {
        view,
        error,
        clearError,
        send: (message) => {
            setError(null);
            const env = options.envelope();
            transport.send({
                ...message,
                playerId: env.playerId,
                playerName: env.playerName,
                ...(latestVersion !== undefined
                    ? { expectedVersion: latestVersion }
                    : {}),
            });
        },
        subscribe: (handler) => {
            handlers.add(handler);
            return () => {
                handlers.delete(handler);
            };
        },
        dispose: () => {
            unsubscribe();
            handlers.clear();
        },
    };
}
