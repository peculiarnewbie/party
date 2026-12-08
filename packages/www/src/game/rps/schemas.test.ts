import { describe, expect, it } from "vitest";

import { decodeRpsSideMessage, encodeRpsServerMessage } from "./schemas";

describe("RPS wire schema", () => {
    it("decodes action, error, and game_over side messages", () => {
        expect(
            decodeRpsSideMessage({
                type: "rps:action",
                data: { type: "round_advanced", roundNumber: 2 },
            }),
        ).toEqual({
            type: "rps:action",
            data: { type: "round_advanced", roundNumber: 2 },
        });

        expect(
            decodeRpsSideMessage({
                type: "rps:action",
                data: { type: "best_of_changed", bestOf: 5 },
            }),
        ).toEqual({
            type: "rps:action",
            data: { type: "best_of_changed", bestOf: 5 },
        });

        expect(
            decodeRpsSideMessage({
                type: "rps:error",
                data: { message: "already_thrown" },
            }),
        ).toEqual({
            type: "rps:error",
            data: { message: "already_thrown" },
        });

        expect(
            decodeRpsSideMessage({
                type: "rps:game_over",
                data: { winnerId: null },
            }),
        ).toEqual({
            type: "rps:game_over",
            data: { winnerId: null },
        });
    });

    it("rejects removed legacy ledger/sync messages", () => {
        expect(
            decodeRpsSideMessage({
                type: "rps:event",
                index: 1,
                data: {
                    type: "throw_registered",
                    playerId: "alice",
                    matchIndex: 0,
                },
            }),
        ).toBeNull();

        expect(
            decodeRpsSideMessage({
                type: "rps:snapshot",
                index: 0,
                data: {},
            }),
        ).toBeNull();
    });

    it("encodes valid server messages to JSON", () => {
        const encoded = encodeRpsServerMessage({
            type: "rps:game_over",
            data: { winnerId: "p1" },
        });
        expect(JSON.parse(encoded)).toEqual({
            type: "rps:game_over",
            data: { winnerId: "p1" },
        });
    });
});
