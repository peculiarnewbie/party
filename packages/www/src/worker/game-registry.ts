import type { Schema } from "effect";

import type { BlackjackState } from "~/game/blackjack";
import { blackjackRegistration } from "~/game/blackjack/adapter";
import { blackjackStateSchema } from "~/game/blackjack/schemas";
import { getBlackjackTableView } from "~/game/blackjack/table-view";
import type { CheeseThiefState } from "~/game/cheese-thief";
import { cheeseThiefRegistration } from "~/game/cheese-thief/adapter";
import { cheeseThiefStateSchema } from "~/game/cheese-thief/schemas";
import { getCheeseThiefTableView } from "~/game/cheese-thief/table-view";
import type { CockroachPokerState } from "~/game/cockroach-poker";
import { cockroachPokerRegistration } from "~/game/cockroach-poker/adapter";
import { cockroachPokerStateSchema } from "~/game/cockroach-poker/schemas";
import { getCockroachPokerTableView } from "~/game/cockroach-poker/table-view";
import type { Flip7State } from "~/game/flip-7";
import { flip7Registration } from "~/game/flip-7/adapter";
import { flip7StateSchema } from "~/game/flip-7/schemas";
import { getFlip7TableView } from "~/game/flip-7/table-view";
import type { FunFactsState } from "~/game/fun-facts";
import { funFactsRegistration } from "~/game/fun-facts/adapter";
import { funFactsStateSchema } from "~/game/fun-facts/schemas";
import { getFunFactsTableView } from "~/game/fun-facts/table-view";
import type { GoFishState } from "~/game/go-fish";
import { goFishRegistration } from "~/game/go-fish/adapter";
import { goFishStateSchema } from "~/game/go-fish/schemas";
import { getGoFishTableView } from "~/game/go-fish/table-view";
import type { HerdState } from "~/game/herd";
import { herdRegistration } from "~/game/herd/adapter";
import { herdStateSchema } from "~/game/herd/schemas";
import { getHerdTableView } from "~/game/herd/table-view";
import type { PerudoState } from "~/game/perudo";
import { perudoRegistration } from "~/game/perudo/adapter";
import { perudoStateSchema } from "~/game/perudo/schemas";
import { getPerudoTableView } from "~/game/perudo/table-view";
import type { PokerState } from "~/game/poker";
import { pokerRegistration } from "~/game/poker/adapter";
import { pokerStateSchema } from "~/game/poker/schemas";
import { getPokerTableView } from "~/game/poker/table-view";
import { quizRegistration } from "~/game/quiz/adapter";
import { quizStateSchema } from "~/game/quiz/schemas";
import { rpsRegistration } from "~/game/rps/adapter";
import { rpsStateSchema } from "~/game/rps/schemas";
import type {
    GameAdapter,
    GameAdapterContext,
} from "~/game/shared/game-adapter-types";
import { sixNimmtRegistration } from "~/game/six-nimmt/adapter";
import {
    sixNimmtStateSchema,
    type SixNimmtState,
} from "~/game/six-nimmt/schemas";
import { getTableView as getSixNimmtTableView } from "~/game/six-nimmt/views";
import type { SkullState } from "~/game/skull";
import { skullRegistration } from "~/game/skull/adapter";
import { skullStateSchema } from "~/game/skull/schemas";
import { getSkullTableView } from "~/game/skull/table-view";
import type { SpicyState } from "~/game/spicy";
import { spicyRegistration } from "~/game/spicy/adapter";
import { spicyStateSchema } from "~/game/spicy/schemas";
import { getSpicyTableView } from "~/game/spicy/table-view";
import type { YahtzeeState } from "~/game/yahtzee";
import { yahtzeeRegistration } from "~/game/yahtzee/adapter";
import { yahtzeeStateSchema } from "~/game/yahtzee/schemas";
import { getYahtzeeTableView } from "~/game/yahtzee/table-view";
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
    {
        gameTypes: ["quiz"],
        stateSchema: quizStateSchema,
        createAdapter: quizRegistration.create as ServerGameModule["createAdapter"],
    },
    {
        gameTypes: ["six_nimmt"],
        stateSchema: sixNimmtStateSchema,
        createAdapter: sixNimmtRegistration.create as ServerGameModule["createAdapter"],
        getDisplayGame: (state) => ({
            type: "six_nimmt",
            view: getSixNimmtTableView(state as SixNimmtState),
        }),
    },
    {
        gameTypes: ["go_fish"],
        stateSchema: goFishStateSchema,
        createAdapter: goFishRegistration.create as ServerGameModule["createAdapter"],
        getDisplayGame: (state) => ({
            type: "go_fish",
            view: getGoFishTableView(state as GoFishState),
        }),
    },
    {
        gameTypes: ["poker", "backwards_poker"],
        stateSchema: pokerStateSchema,
        createAdapter: pokerRegistration.create as ServerGameModule["createAdapter"],
        getDisplayGame: (state, gameType) => ({
            type: gameType === "backwards_poker" ? "backwards_poker" : "poker",
            view: getPokerTableView(state as PokerState),
        }),
        capabilities: {
            customDisconnectExpire: true,
            hasPlayer: (state, playerId) =>
                (state as PokerState | null)?.players?.some(
                    (player) => player.id === playerId,
                ) ?? false,
        },
    },
    {
        gameTypes: ["blackjack"],
        stateSchema: blackjackStateSchema,
        createAdapter: blackjackRegistration.create as ServerGameModule["createAdapter"],
        getDisplayGame: (state) => ({
            type: "blackjack",
            view: getBlackjackTableView(state as BlackjackState),
        }),
    },
    {
        gameTypes: ["yahtzee", "lying_yahtzee"],
        stateSchema: yahtzeeStateSchema,
        createAdapter: yahtzeeRegistration.create as ServerGameModule["createAdapter"],
        getDisplayGame: (state) => {
            const view = getYahtzeeTableView(state as YahtzeeState);
            return view ? { type: "yahtzee", view } : null;
        },
    },
    {
        gameTypes: ["perudo"],
        stateSchema: perudoStateSchema,
        createAdapter: perudoRegistration.create as ServerGameModule["createAdapter"],
        getDisplayGame: (state) => ({
            type: "perudo",
            view: getPerudoTableView(state as PerudoState),
        }),
    },
    {
        gameTypes: ["rps"],
        stateSchema: rpsStateSchema,
        createAdapter: rpsRegistration.create as ServerGameModule["createAdapter"],
    },
    {
        gameTypes: ["herd"],
        stateSchema: herdStateSchema,
        createAdapter: herdRegistration.create as ServerGameModule["createAdapter"],
        getDisplayGame: (state) => ({
            type: "herd",
            view: getHerdTableView(state as HerdState),
        }),
    },
    {
        gameTypes: ["fun_facts"],
        stateSchema: funFactsStateSchema,
        createAdapter: funFactsRegistration.create as ServerGameModule["createAdapter"],
        getDisplayGame: (state) => ({
            type: "fun_facts",
            view: getFunFactsTableView(state as FunFactsState),
        }),
    },
    {
        gameTypes: ["cheese_thief"],
        stateSchema: cheeseThiefStateSchema,
        createAdapter: cheeseThiefRegistration.create as ServerGameModule["createAdapter"],
        getDisplayGame: (state) => ({
            type: "cheese_thief",
            view: getCheeseThiefTableView(state as CheeseThiefState),
        }),
    },
    {
        gameTypes: ["cockroach_poker"],
        stateSchema: cockroachPokerStateSchema,
        createAdapter: cockroachPokerRegistration.create as ServerGameModule["createAdapter"],
        getDisplayGame: (state) => ({
            type: "cockroach_poker",
            view: getCockroachPokerTableView(state as CockroachPokerState),
        }),
    },
    {
        gameTypes: ["flip_7"],
        stateSchema: flip7StateSchema,
        createAdapter: flip7Registration.create as ServerGameModule["createAdapter"],
        getDisplayGame: (state) => ({
            type: "flip_7",
            view: getFlip7TableView(state as Flip7State),
        }),
    },
    {
        gameTypes: ["skull"],
        stateSchema: skullStateSchema,
        createAdapter: skullRegistration.create as ServerGameModule["createAdapter"],
        getDisplayGame: (state) => ({
            type: "skull",
            view: getSkullTableView(state as SkullState),
        }),
    },
    {
        gameTypes: ["spicy"],
        stateSchema: spicyStateSchema,
        createAdapter: spicyRegistration.create as ServerGameModule["createAdapter"],
        getDisplayGame: (state) => ({
            type: "spicy",
            view: getSpicyTableView(state as SpicyState),
        }),
    },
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
