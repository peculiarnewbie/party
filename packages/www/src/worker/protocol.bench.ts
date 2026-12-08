import { Effect, Schema } from "effect";
import { describe, test } from "vitest";

import {
    createRoomRecovery,
    decodeClientMessage,
    encodeServerMessage,
    parsePlayerId,
    type GameParticipant,
    type GameState,
    type Player,
    type RoomStatePayload,
} from "~/game";
import { initGame as initPokerGame } from "~/game/poker/engine";
import { pokerStateSchema } from "~/game/poker/schemas";
import { getPokerTableView } from "~/game/poker/table-view";
import { initGame as initSixNimmtGame } from "~/game/six-nimmt/engine";
import { sixNimmtStateSchema } from "~/game/six-nimmt/schemas";
import { initGame as initSpicyGame } from "~/game/spicy/engine";
import { spicyStateSchema } from "~/game/spicy/schemas";
import { getSpicyTableView } from "~/game/spicy/table-view";
import { displayMessageSchema, type DisplayState } from "~/room/display-protocol";
import {
    GAME_SNAPSHOT_KEY,
    loadGameSnapshot,
    persistGameSnapshot,
    persistRoomState,
    type PersistedGameSnapshot,
} from "~/worker/room-storage";

function createMockDurableObjectState(
    rowsByKey: Record<string, string> = {},
): DurableObjectState {
    const emptyCursor = { toArray: () => [] as unknown[] };
    return {
        storage: {
            sql: {
                exec(query: string, ...bindings: unknown[]) {
                    if (query.startsWith("SELECT value FROM kv")) {
                        const key = String(bindings[0] ?? "");
                        const value = rowsByKey[key];
                        return {
                            toArray: () =>
                                value !== undefined ? [{ value }] : [],
                        };
                    }
                    return emptyCursor;
                },
            },
        },
    } as unknown as DurableObjectState;
}

const players6: Player[] = Array.from({ length: 6 }, (_, index) => ({
    id: parsePlayerId(`player-${index + 1}`),
    name: `Player ${index + 1}`,
    score: index * 10,
}));

const players8: Player[] = Array.from({ length: 8 }, (_, index) => ({
    id: parsePlayerId(`player-${index + 1}`),
    name: `Player ${index + 1}`,
    score: index * 10,
}));

const participants8: GameParticipant[] = players8.map((player) => ({
    playerId: player.id,
    status: "active",
}));

const identityShuffle = <T,>(items: T[]): T[] => [...items];
const orderedSixNimmtDeck = Array.from({ length: 104 }, (_, index) => index + 1);

const spicyState = initSpicyGame(players6, { shuffleFn: identityShuffle });
const pokerState = initPokerGame(players6, identityShuffle);
const sixNimmtState = initSixNimmtGame(players6, orderedSixNimmtDeck);

const spicySnapshot = {
    gameType: "spicy" as const,
    state: spicyState,
} satisfies PersistedGameSnapshot;
const pokerSnapshot = {
    gameType: "poker" as const,
    state: pokerState,
} satisfies PersistedGameSnapshot;
const sixNimmtSnapshot = {
    gameType: "six_nimmt" as const,
    state: sixNimmtState,
} satisfies PersistedGameSnapshot;

const directSpicySnapshotJsonSchema = Schema.fromJsonString(
    Schema.Struct({
        gameType: Schema.Literal("spicy"),
        state: spicyStateSchema,
    }),
);
const directPokerSnapshotJsonSchema = Schema.fromJsonString(
    Schema.Struct({
        gameType: Schema.Literal("poker"),
        state: pokerStateSchema,
    }),
);
const directSixNimmtSnapshotJsonSchema = Schema.fromJsonString(
    Schema.Struct({
        gameType: Schema.Literal("six_nimmt"),
        state: sixNimmtStateSchema,
    }),
);

const encodeDirectSpicy = Schema.encodeSync(directSpicySnapshotJsonSchema);
const encodeDirectPoker = Schema.encodeSync(directPokerSnapshotJsonSchema);
const encodeDirectSixNimmt = Schema.encodeSync(directSixNimmtSnapshotJsonSchema);
const encodeDisplayMessage = Schema.encodeSync(displayMessageSchema);

const noopCtx = createMockDurableObjectState();
const spicyReadCtx = createMockDurableObjectState({
    [GAME_SNAPSHOT_KEY]: JSON.stringify(spicySnapshot),
});
const pokerReadCtx = createMockDurableObjectState({
    [GAME_SNAPSHOT_KEY]: JSON.stringify(pokerSnapshot),
});
const sixNimmtReadCtx = createMockDurableObjectState({
    [GAME_SNAPSHOT_KEY]: JSON.stringify(sixNimmtSnapshot),
});

const roomState8: GameState = {
    recovery: createRoomRecovery(),
    players: players8,
    hostId: players8[0]!.id,
    phase: "playing",
    selectedGameType: "spicy",
    activeGameType: "spicy",
    gameSessionId: "session-bench-001",
    gameParticipants: participants8,
};

const roomStatePayload8: RoomStatePayload = {
    recovery: roomState8.recovery,
    players: roomState8.players,
    hostId: roomState8.hostId,
    phase: roomState8.phase,
    selectedGameType: roomState8.selectedGameType,
    activeGameType: roomState8.activeGameType,
    gameSessionId: roomState8.gameSessionId,
    gameParticipants: roomState8.gameParticipants,
};

const displayPlayers6 = players6.map(({ id, name }) => ({ id, name }));

const joinWireMessage = {
    playerId: players8[0]!.id,
    playerName: players8[0]!.name,
    type: "join",
    data: {},
};

const startWireMessage = {
    playerId: players8[0]!.id,
    playerName: players8[0]!.name,
    type: "start",
    data: {},
};

const setDisconnectGraceWireMessage = {
    playerId: players8[0]!.id,
    playerName: players8[0]!.name,
    type: "set_disconnect_grace",
    data: { seconds: 60 },
};

describe("snapshot encode (spicy - last union branch)", () => {
    test("encode spicy snapshot", async ({ bench }) => {
        await bench.compare(
            bench("persistGameSnapshot (16-branch union)", () => {
                Effect.runSync(persistGameSnapshot(noopCtx, spicySnapshot));
            }),
            bench("direct single-game schema", () => {
                encodeDirectSpicy(spicySnapshot);
            }),
            bench("raw JSON.stringify", () => {
                JSON.stringify(spicySnapshot);
            }),
        );
    });
});

describe("snapshot encode (poker)", () => {
    test("encode poker snapshot", async ({ bench }) => {
        await bench.compare(
            bench("persistGameSnapshot (16-branch union)", () => {
                Effect.runSync(persistGameSnapshot(noopCtx, pokerSnapshot));
            }),
            bench("direct single-game schema", () => {
                encodeDirectPoker(pokerSnapshot);
            }),
            bench("raw JSON.stringify", () => {
                JSON.stringify(pokerSnapshot);
            }),
        );
    });
});

describe("snapshot encode (six_nimmt - first union branch)", () => {
    test("encode six_nimmt snapshot", async ({ bench }) => {
        await bench.compare(
            bench("persistGameSnapshot (16-branch union)", () => {
                Effect.runSync(persistGameSnapshot(noopCtx, sixNimmtSnapshot));
            }),
            bench("direct single-game schema", () => {
                encodeDirectSixNimmt(sixNimmtSnapshot);
            }),
            bench("raw JSON.stringify", () => {
                JSON.stringify(sixNimmtSnapshot);
            }),
        );
    });
});

describe("snapshot decode (loadGameSnapshot)", () => {
    test("decode snapshots", async ({ bench }) => {
        await bench.compare(
            bench("loadGameSnapshot spicy", () => {
                Effect.runSync(loadGameSnapshot(spicyReadCtx, "spicy"));
            }),
            bench("loadGameSnapshot poker", () => {
                Effect.runSync(loadGameSnapshot(pokerReadCtx, "poker"));
            }),
            bench("loadGameSnapshot six_nimmt", () => {
                Effect.runSync(loadGameSnapshot(sixNimmtReadCtx, "six_nimmt"));
            }),
        );
    });
});

describe("room state persist", () => {
    test("persistRoomState (8 players + 8 participants)", async ({ bench }) => {
        await bench("persistRoomState (8 players + 8 participants)", () => {
            Effect.runSync(persistRoomState(noopCtx, roomState8));
        }).run();
    });
});

describe("display state view + encode", () => {
    test("display view + schema encode + stringify", async ({ bench }) => {
        await bench.compare(
            bench(
                "spicy table view + displayMessageSchema + JSON.stringify",
                () => {
                    const data: DisplayState = {
                        game: {
                            type: "spicy",
                            view: getSpicyTableView(spicyState),
                        },
                        recovery: roomState8.recovery,
                        phase: "playing",
                        selectedGameType: "spicy",
                        activeGameType: "spicy",
                        players: displayPlayers6,
                    };
                    JSON.stringify(
                        encodeDisplayMessage({
                            type: "display:state",
                            data,
                        }),
                    );
                },
            ),
            bench(
                "poker table view + displayMessageSchema + JSON.stringify",
                () => {
                    const data: DisplayState = {
                        game: {
                            type: "poker",
                            view: getPokerTableView(pokerState),
                        },
                        recovery: roomState8.recovery,
                        phase: "playing",
                        selectedGameType: "poker",
                        activeGameType: "poker",
                        players: displayPlayers6,
                    };
                    JSON.stringify(
                        encodeDisplayMessage({
                            type: "display:state",
                            data,
                        }),
                    );
                },
            ),
        );
    });
});

describe("wire message decode/encode", () => {
    test("decodeClientMessage and encodeServerMessage", async ({ bench }) => {
        await bench.compare(
            bench("decodeClientMessage (join)", () => {
                Effect.runSync(decodeClientMessage(joinWireMessage));
            }),
            bench("decodeClientMessage (start)", () => {
                Effect.runSync(decodeClientMessage(startWireMessage));
            }),
            bench("decodeClientMessage (set_disconnect_grace)", () => {
                Effect.runSync(
                    decodeClientMessage(setDisconnectGraceWireMessage),
                );
            }),
            bench("encodeServerMessage (room_state, 8 players)", () => {
                encodeServerMessage({
                    type: "room_state",
                    data: roomStatePayload8,
                });
            }),
        );
    });
});
