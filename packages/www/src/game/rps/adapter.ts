import type { GameAdapterRegistration } from "~/game/shared/game-adapter-types";
import { decodeGameClientMessageOrNull } from "~/effect/schema-helpers";
import { rpsClientMessageSchema, type RpsClientMessage } from "./messages";
import { rpsServer } from "./server";
import type { RpsState } from "./types";

export const rpsRegistration: GameAdapterRegistration<RpsClientMessage> = {
    gameTypes: ["rps"],
    create: (_gameType, stateRef, adapterCtx) => {
        const ref = stateRef as { current: RpsState | null };
        let hostId: string | null = adapterCtx?.getHostPlayerId() ?? null;
        const server = rpsServer(
            ref,
            () => adapterCtx?.getHostPlayerId() ?? hostId,
        );

        return {
            messagePrefix: "rps:",
            setHost: (playerId) => {
                hostId = playerId;
                server.setHost(playerId);
            },
            decodeMessage: (json) =>
                decodeGameClientMessageOrNull(
                    "rps",
                    rpsClientMessageSchema,
                    json,
                    {
                        operation: "game-room.rps-message.decode",
                        component: "rps-transport",
                    },
                ),
            processMessage: (msg, broadcast, sendTo) =>
                server.processMessage(msg, broadcast, sendTo),
            sendStateToPlayer: (playerId, sendTo) =>
                server.sendStateToPlayer(playerId, sendTo),
            initGame: (players, initialHostId, broadcast, sendTo) => {
                hostId = initialHostId;
                server.initGame(players, initialHostId, broadcast, sendTo);
            },
            removePlayer: (playerId, broadcast, sendTo) =>
                server.removePlayer(playerId, broadcast, sendTo),
            endGame: (broadcast, sendTo) =>
                server.endGame(broadcast, sendTo),
        };
    },
};
