import type { Schema } from "effect";
import { lazy, Show, type Component } from "solid-js";
import type { GameType } from "~/game";
import type { GameConnection } from "~/game/connection";
import { createGameConnectionFromTransport } from "~/game/connection-from-transport";
import type { BlackjackConnection } from "~/game/blackjack/connection";
import type { CheeseThiefConnection } from "~/game/cheese-thief/connection";
import type { CockroachPokerConnection } from "~/game/cockroach-poker/connection";
import type { Flip7Connection } from "~/game/flip-7/connection";
import type { FunFactsConnection } from "~/game/fun-facts/connection";
import type { GoFishConnection } from "~/game/go-fish/connection";
import type { HerdConnection } from "~/game/herd/connection";
import type { PerudoConnection } from "~/game/perudo/connection";
import type { PokerConnection } from "~/game/poker/connection";
import type { QuizConnection } from "~/game/quiz/connection";
import type { RpsConnection } from "~/game/rps/connection";
import type { SixNimmtConnection } from "~/game/six-nimmt/connection";
import type { SkullConnection } from "~/game/skull/connection";
import type { SpicyConnection } from "~/game/spicy/connection";
import type { YahtzeeConnection } from "~/game/yahtzee/connection";
import type { RoomClient } from "./types";

export interface ClientGameRoomProps {
    roomId: string;
    playerId: string;
    isHost: boolean;
    layout: "controller" | "table";
    gameType: GameType;
    client: RoomClient;
    envelope: () => { playerId: string | null; playerName: string };
    onEndGame: () => void;
    onReturnToLobby: () => void;
}

export interface ClientGameEntry {
    leaveButtonMode: "inline" | "floating";
    allowLateJoin?: boolean;
    Component: Component<ClientGameRoomProps>;
}

interface StandardRoomProps<TConnection> {
    roomId: string;
    playerId: string | null;
    isHost: boolean;
    connection: TConnection;
    initialLayout?: "controller" | "table";
    onEndGame: () => void;
    onReturnToLobby: () => void;
}

function createLazyStandardGame<TConnection extends GameConnection<any, any, any>>(
    key: string,
    stateType: string,
    prefix: string,
    load: () => Promise<{
        Room: Component<StandardRoomProps<TConnection>>;
        playerViewSchema: Schema.Top;
        serverMessageSchema: Schema.Top;
    }>,
    options?: { endGameReturnsToLobby?: boolean },
): Component<ClientGameRoomProps> {
    return lazy(async () => {
        const { Room, playerViewSchema, serverMessageSchema } = await load();
        return {
            default: (props: ClientGameRoomProps) => (
                <Show when={props.client} keyed>
                    {(activeClient) => {
                        const connection =
                            activeClient.getGameConnection<TConnection>(
                                key,
                                () =>
                                    createGameConnectionFromTransport(
                                        activeClient.transport,
                                        {
                                            stateType,
                                            prefix,
                                            envelope: props.envelope,
                                            playerViewSchema,
                                            serverMessageSchema,
                                        },
                                    ) as unknown as TConnection,
                            );
                        return (
                            <Room
                                roomId={props.roomId}
                                playerId={props.playerId}
                                isHost={props.isHost}
                                connection={connection}
                                initialLayout={props.layout}
                                onEndGame={
                                    options?.endGameReturnsToLobby
                                        ? props.onReturnToLobby
                                        : props.onEndGame
                                }
                                onReturnToLobby={props.onReturnToLobby}
                            />
                        );
                    }}
                </Show>
            ),
        };
    });
}

const LazyPokerGame: Component<ClientGameRoomProps> = lazy(async () => {
    const [{ PokerRoom }, schemas] = await Promise.all([
        import("~/components/poker/poker-room"),
        import("~/game/poker"),
    ]);
    return {
        default: (props: ClientGameRoomProps) => (
            <Show when={props.client} keyed>
                {(activeClient) => {
                    const connection =
                        activeClient.getGameConnection<PokerConnection>(
                            "poker",
                            () =>
                                createGameConnectionFromTransport(
                                    activeClient.transport,
                                    {
                                        stateType: "poker:state",
                                        prefix: "poker:",
                                        envelope: props.envelope,
                                        playerViewSchema:
                                            schemas.pokerPlayerViewSchema,
                                        serverMessageSchema:
                                            schemas.pokerServerMessageSchema,
                                    },
                                ) as unknown as PokerConnection,
                        );
                    return (
                        <PokerRoom
                            roomId={props.roomId}
                            playerId={props.playerId}
                            isHost={props.isHost}
                            connection={connection}
                            initialLayout={props.layout}
                            visibilityMode={
                                props.gameType === "backwards_poker"
                                    ? "backwards"
                                    : "standard"
                            }
                            title={
                                props.gameType === "backwards_poker"
                                    ? "Backwards Poker"
                                    : "Texas Hold'em"
                            }
                            onEndGame={props.onEndGame}
                            onReturnToLobby={props.onReturnToLobby}
                        />
                    );
                }}
            </Show>
        ),
    };
});

const LazyYahtzeeGame: Component<ClientGameRoomProps> = lazy(async () => {
    const [{ YahtzeeRoom }, schemas] = await Promise.all([
        import("~/components/yahtzee/yahtzee-room"),
        import("~/game/yahtzee"),
    ]);
    return {
        default: (props: ClientGameRoomProps) => (
            <Show when={props.client} keyed>
                {(activeClient) => {
                    const connection =
                        activeClient.getGameConnection<YahtzeeConnection>(
                            "yahtzee",
                            () =>
                                createGameConnectionFromTransport(
                                    activeClient.transport,
                                    {
                                        stateType: "yahtzee:state",
                                        prefix: "yahtzee:",
                                        envelope: props.envelope,
                                        playerViewSchema:
                                            schemas.yahtzeePlayerViewSchema,
                                        serverMessageSchema:
                                            schemas.yahtzeeServerMessageSchema,
                                    },
                                ) as unknown as YahtzeeConnection,
                        );
                    return (
                        <YahtzeeRoom
                            roomId={props.roomId}
                            playerId={props.playerId}
                            isHost={props.isHost}
                            connection={connection}
                            title={
                                props.gameType === "lying_yahtzee"
                                    ? "Lying Yahtzee"
                                    : "Yahtzee"
                            }
                            initialLayout={
                                props.gameType === "lying_yahtzee"
                                    ? undefined
                                    : props.layout
                            }
                            onEndGame={props.onEndGame}
                            onReturnToLobby={props.onReturnToLobby}
                        />
                    );
                }}
            </Show>
        ),
    };
});

const LazySixNimmtGame: Component<ClientGameRoomProps> = lazy(async () => {
    const [{ SixNimmtRoom }, schemas] = await Promise.all([
        import("~/components/six-nimmt/six-nimmt-room"),
        import("~/game/six-nimmt/schemas"),
    ]);
    return {
        default: (props: ClientGameRoomProps) => (
            <Show when={props.client} keyed>
                {(activeClient) => {
                    const connection =
                        activeClient.getGameConnection<SixNimmtConnection>(
                            "six_nimmt",
                            () =>
                                createGameConnectionFromTransport(
                                    activeClient.transport,
                                    {
                                        stateType: "six_nimmt:state",
                                        prefix: "six_nimmt:",
                                        envelope: props.envelope,
                                        playerViewSchema:
                                            schemas.sixNimmtPlayerViewSchema,
                                        serverMessageSchema:
                                            schemas.sixNimmtServerMessageSchema,
                                    },
                                ) as unknown as SixNimmtConnection,
                        );
                    return (
                        <SixNimmtRoom
                            onEndGame={props.onEndGame}
                            onReturnToLobby={props.onReturnToLobby}
                            connection={connection}
                            playerId={props.playerId}
                            isHost={props.isHost}
                            layout={props.layout}
                        />
                    );
                }}
            </Show>
        ),
    };
});

const LazyRpsGame: Component<ClientGameRoomProps> = lazy(async () => {
    const [{ RpsRoom }, schemas] = await Promise.all([
        import("~/components/rps/rps-room"),
        import("~/game/rps/schemas"),
    ]);
    return {
        default: (props: ClientGameRoomProps) => (
            <Show when={props.client} keyed>
                {(activeClient) => {
                    const connection =
                        activeClient.getGameConnection<RpsConnection>(
                            "rps",
                            () =>
                                createGameConnectionFromTransport(
                                    activeClient.transport,
                                    {
                                        stateType: "rps:state",
                                        prefix: "rps:",
                                        envelope: props.envelope,
                                        playerViewSchema:
                                            schemas.rpsPlayerViewSchema,
                                        serverMessageSchema:
                                            schemas.rpsServerMessageSchema,
                                    },
                                ) as unknown as RpsConnection,
                        );
                    return (
                        <RpsRoom
                            roomId={props.roomId}
                            playerId={props.playerId}
                            isHost={props.isHost}
                            connection={connection}
                            onEndGame={props.onEndGame}
                            onReturnToLobby={props.onReturnToLobby}
                        />
                    );
                }}
            </Show>
        ),
    };
});

const LazyQuizGame: Component<ClientGameRoomProps> = lazy(async () => {
    const [{ SampleQuizRoom }, schemas] = await Promise.all([
        import("~/components/sample-quiz-room"),
        import("~/game/quiz/schemas"),
    ]);
    return {
        default: (props: ClientGameRoomProps) => (
            <Show when={props.client} keyed>
                {(activeClient) => {
                    const connection =
                        activeClient.getGameConnection<QuizConnection>(
                            "quiz",
                            () =>
                                createGameConnectionFromTransport(
                                    activeClient.transport,
                                    {
                                        stateType: "quiz:state",
                                        prefix: "quiz:",
                                        envelope: props.envelope,
                                        playerViewSchema:
                                            schemas.quizPlayerViewSchema,
                                        serverMessageSchema:
                                            schemas.quizServerMessageSchema,
                                    },
                                ) as unknown as QuizConnection,
                        );
                    return (
                        <SampleQuizRoom
                            roomId={props.roomId}
                            playerId={props.playerId}
                            isHost={props.isHost}
                            connection={connection}
                            onEndGame={props.onEndGame}
                            onReturnToLobby={props.onReturnToLobby}
                        />
                    );
                }}
            </Show>
        ),
    };
});

export const CLIENT_GAME_REGISTRY: Record<GameType, ClientGameEntry> = {
    six_nimmt: {
        leaveButtonMode: "floating",
        Component: LazySixNimmtGame,
    },
    go_fish: {
        leaveButtonMode: "inline",
        Component: createLazyStandardGame<GoFishConnection>(
            "go_fish",
            "go_fish:state",
            "go_fish:",
            async () => {
                const [{ GoFishRoom }, schemas] = await Promise.all([
                    import("~/components/go-fish/go-fish-room"),
                    import("~/game/go-fish"),
                ]);
                return {
                    Room: GoFishRoom,
                    playerViewSchema: schemas.goFishPlayerViewSchema,
                    serverMessageSchema: schemas.goFishServerMessageSchema,
                };
            },
            { endGameReturnsToLobby: true },
        ),
    },
    poker: {
        leaveButtonMode: "floating",
        allowLateJoin: true,
        Component: LazyPokerGame,
    },
    backwards_poker: {
        leaveButtonMode: "floating",
        allowLateJoin: true,
        Component: LazyPokerGame,
    },
    blackjack: {
        leaveButtonMode: "floating",
        Component: createLazyStandardGame<BlackjackConnection>(
            "blackjack",
            "blackjack:state",
            "blackjack:",
            async () => {
                const [{ BlackjackRoom }, schemas] = await Promise.all([
                    import("~/components/blackjack/blackjack-room"),
                    import("~/game/blackjack"),
                ]);
                return {
                    Room: BlackjackRoom,
                    playerViewSchema: schemas.blackjackPlayerViewSchema,
                    serverMessageSchema: schemas.blackjackServerMessageSchema,
                };
            },
            { endGameReturnsToLobby: true },
        ),
    },
    yahtzee: {
        leaveButtonMode: "inline",
        Component: LazyYahtzeeGame,
    },
    lying_yahtzee: {
        leaveButtonMode: "inline",
        Component: LazyYahtzeeGame,
    },
    perudo: {
        leaveButtonMode: "inline",
        Component: createLazyStandardGame<PerudoConnection>(
            "perudo",
            "perudo:state",
            "perudo:",
            async () => {
                const [{ PerudoRoom }, schemas] = await Promise.all([
                    import("~/components/perudo/perudo-room"),
                    import("~/game/perudo"),
                ]);
                return {
                    Room: PerudoRoom,
                    playerViewSchema: schemas.perudoPlayerViewSchema,
                    serverMessageSchema: schemas.perudoServerMessageSchema,
                };
            },
        ),
    },
    rps: {
        leaveButtonMode: "floating",
        Component: LazyRpsGame,
    },
    herd: {
        leaveButtonMode: "floating",
        Component: createLazyStandardGame<HerdConnection>(
            "herd",
            "herd:state",
            "herd:",
            async () => {
                const [{ HerdRoom }, schemas] = await Promise.all([
                    import("~/components/herd/herd-room"),
                    import("~/game/herd"),
                ]);
                return {
                    Room: HerdRoom,
                    playerViewSchema: schemas.herdPlayerViewSchema,
                    serverMessageSchema: schemas.herdServerMessageSchema,
                };
            },
        ),
    },
    fun_facts: {
        leaveButtonMode: "floating",
        Component: createLazyStandardGame<FunFactsConnection>(
            "fun_facts",
            "fun_facts:state",
            "fun_facts:",
            async () => {
                const [{ FunFactsRoom }, schemas] = await Promise.all([
                    import("~/components/fun-facts/fun-facts-room"),
                    import("~/game/fun-facts"),
                ]);
                return {
                    Room: FunFactsRoom,
                    playerViewSchema: schemas.funFactsPlayerViewSchema,
                    serverMessageSchema: schemas.funFactsServerMessageSchema,
                };
            },
        ),
    },
    cheese_thief: {
        leaveButtonMode: "floating",
        Component: createLazyStandardGame<CheeseThiefConnection>(
            "cheese_thief",
            "cheese_thief:state",
            "cheese_thief:",
            async () => {
                const [{ CheeseThiefRoom }, schemas] = await Promise.all([
                    import("~/components/cheese-thief/cheese-thief-room"),
                    import("~/game/cheese-thief"),
                ]);
                return {
                    Room: CheeseThiefRoom,
                    playerViewSchema: schemas.cheeseThiefPlayerViewSchema,
                    serverMessageSchema: schemas.cheeseThiefServerMessageSchema,
                };
            },
        ),
    },
    cockroach_poker: {
        leaveButtonMode: "inline",
        Component: createLazyStandardGame<CockroachPokerConnection>(
            "cockroach_poker",
            "cockroach_poker:state",
            "cockroach_poker:",
            async () => {
                const [{ CockroachPokerRoom }, schemas] = await Promise.all([
                    import("~/components/cockroach-poker/cockroach-poker-room"),
                    import("~/game/cockroach-poker"),
                ]);
                return {
                    Room: CockroachPokerRoom,
                    playerViewSchema: schemas.cockroachPokerPlayerViewSchema,
                    serverMessageSchema:
                        schemas.cockroachPokerServerMessageSchema,
                };
            },
        ),
    },
    flip_7: {
        leaveButtonMode: "inline",
        Component: createLazyStandardGame<Flip7Connection>(
            "flip_7",
            "flip_7:state",
            "flip_7:",
            async () => {
                const [{ Flip7Room }, schemas] = await Promise.all([
                    import("~/components/flip-7/flip-7-room"),
                    import("~/game/flip-7"),
                ]);
                return {
                    Room: Flip7Room,
                    playerViewSchema: schemas.flip7PlayerViewSchema,
                    serverMessageSchema: schemas.flip7ServerMessageSchema,
                };
            },
        ),
    },
    skull: {
        leaveButtonMode: "inline",
        Component: createLazyStandardGame<SkullConnection>(
            "skull",
            "skull:state",
            "skull:",
            async () => {
                const [{ SkullRoom }, schemas] = await Promise.all([
                    import("~/components/skull/skull-room"),
                    import("~/game/skull"),
                ]);
                return {
                    Room: SkullRoom,
                    playerViewSchema: schemas.skullPlayerViewSchema,
                    serverMessageSchema: schemas.skullServerMessageSchema,
                };
            },
        ),
    },
    spicy: {
        leaveButtonMode: "inline",
        Component: createLazyStandardGame<SpicyConnection>(
            "spicy",
            "spicy:state",
            "spicy:",
            async () => {
                const [{ SpicyRoom }, schemas] = await Promise.all([
                    import("~/components/spicy/spicy-room"),
                    import("~/game/spicy"),
                ]);
                return {
                    Room: SpicyRoom,
                    playerViewSchema: schemas.spicyPlayerViewSchema,
                    serverMessageSchema: schemas.spicyServerMessageSchema,
                };
            },
        ),
    },
    quiz: {
        leaveButtonMode: "floating",
        Component: LazyQuizGame,
    },
};

export function getClientGameEntry(
    gameType: GameType | null | undefined,
): ClientGameEntry | null {
    return gameType ? CLIENT_GAME_REGISTRY[gameType] : null;
}
