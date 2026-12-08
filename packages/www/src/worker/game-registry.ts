import type { Schema } from "effect";

import { blackjackModule } from "~/game/blackjack/adapter";
import { cheeseThiefModule } from "~/game/cheese-thief/adapter";
import { cockroachPokerModule } from "~/game/cockroach-poker/adapter";
import { flip7Module } from "~/game/flip-7/adapter";
import { funFactsModule } from "~/game/fun-facts/adapter";
import { goFishModule } from "~/game/go-fish/adapter";
import { herdModule } from "~/game/herd/adapter";
import { perudoModule } from "~/game/perudo/adapter";
import { pokerModule } from "~/game/poker/adapter";
import { quizModule } from "~/game/quiz/adapter";
import { rpsModule } from "~/game/rps/adapter";
import type {
    GameAdapter,
    GameAdapterContext,
} from "~/game/shared/game-adapter-types";
import { sixNimmtModule } from "~/game/six-nimmt/adapter";
import { skullModule } from "~/game/skull/adapter";
import { spicyModule } from "~/game/spicy/adapter";
import { yahtzeeModule } from "~/game/yahtzee/adapter";
import type { PartyGame } from "~/room/display-protocol";
import type { PersistedGameSnapshot } from "~/worker/room-storage";

export interface ServerGameCapabilities {
    customDisconnectExpire?: boolean;
    hasPlayer?: (state: unknown, playerId: string) => boolean;
}

export interface ServerGameModule {
    gameTypes: readonly PersistedGameSnapshot["gameType"][];
    stateSchema: Schema.Top;
    createAdapter(
        gameType: string,
        stateRef: { current: unknown },
        adapterCtx?: GameAdapterContext,
    ): GameAdapter;
    getDisplayGame?: (
        state: unknown,
        gameType: PersistedGameSnapshot["gameType"],
    ) => PartyGame | null;
    capabilities?: ServerGameCapabilities;
}

const SERVER_GAME_MODULES: readonly ServerGameModule[] = [
    quizModule,
    sixNimmtModule,
    goFishModule,
    pokerModule,
    blackjackModule,
    yahtzeeModule,
    perudoModule,
    rpsModule,
    herdModule,
    funFactsModule,
    cheeseThiefModule,
    cockroachPokerModule,
    flip7Module,
    skullModule,
    spicyModule,
];

const SERVER_GAME_MODULE_BY_TYPE: Record<string, ServerGameModule> = {};

for (const module of SERVER_GAME_MODULES) {
    for (const gameType of module.gameTypes) {
        SERVER_GAME_MODULE_BY_TYPE[gameType] = module;
    }
}

export function getServerGameModule(
    gameType: string | null | undefined,
): ServerGameModule | null {
    return gameType ? (SERVER_GAME_MODULE_BY_TYPE[gameType] ?? null) : null;
}

export function createGameAdapter(
    gameType: string,
    stateRef: { current: unknown },
    adapterCtx?: GameAdapterContext,
): GameAdapter | null {
    const module = getServerGameModule(gameType);
    return module ? module.createAdapter(gameType, stateRef, adapterCtx) : null;
}

export function getGameStateSchema(
    gameType: string | null | undefined,
): Schema.Top | null {
    return getServerGameModule(gameType)?.stateSchema ?? null;
}

export function buildGameDisplayPayload(
    snapshot: PersistedGameSnapshot | null,
): PartyGame | null {
    if (!snapshot) {
        return null;
    }

    const module = getServerGameModule(snapshot.gameType);
    if (!module?.getDisplayGame) {
        return null;
    }

    return module.getDisplayGame(snapshot.state, snapshot.gameType);
}
