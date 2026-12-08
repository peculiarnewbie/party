import { describe, expect, it, vi } from "vitest";
import { rpsServer } from "./server";
import type { RpsPlayerView, RpsServerMessage } from "./schemas";
import type { RpsState } from "./types";

function makePlayers(n: number) {
    return Array.from({ length: n }, (_, i) => ({
        id: `p${i}`,
        name: `Player ${i}`,
    }));
}

function createHarness() {
    const stateRef: { current: RpsState | null } = { current: null };
    const broadcasts: RpsServerMessage[] = [];
    const direct: { playerId: string; message: RpsServerMessage }[] = [];
    const broadcast = vi.fn((raw: string) => {
        broadcasts.push(JSON.parse(raw) as RpsServerMessage);
    });
    const sendTo = vi.fn((playerId: string, raw: string) => {
        direct.push({
            playerId,
            message: JSON.parse(raw) as RpsServerMessage,
        });
    });
    const server = rpsServer(stateRef);

    const latestView = (playerId: string): RpsPlayerView | null => {
        for (let i = direct.length - 1; i >= 0; i--) {
            const entry = direct[i];
            if (
                entry.playerId === playerId &&
                entry.message.type === "rps:state"
            ) {
                return entry.message.data;
            }
        }
        return null;
    };

    return { stateRef, server, broadcasts, direct, broadcast, sendTo, latestView };
}

describe("rpsServer", () => {
    it("initializes game and pushes filtered rps:state to every player", () => {
        const h = createHarness();
        h.server.initGame(makePlayers(2), "p0", h.broadcast, h.sendTo);

        expect(h.stateRef.current).not.toBeNull();
        expect(h.stateRef.current?.phase).toBe("throwing");
        expect(h.latestView("p0")?.myId).toBe("p0");
        expect(h.latestView("p1")?.myId).toBe("p1");
        expect(h.latestView("p0")?.needsToThrow).toBe(true);
        expect(h.latestView("p1")?.needsToThrow).toBe(true);
    });

    it("keeps opponent throw hidden until both players throw, then reveals and resolves", () => {
        const h = createHarness();
        h.server.initGame(makePlayers(2), "p0", h.broadcast, h.sendTo);

        h.server.processMessage(
            {
                type: "rps:throw",
                playerId: "p0",
                playerName: "Player 0",
                data: { choice: "rock" },
            },
            h.broadcast,
            h.sendTo,
        );

        const p0View = h.latestView("p0")!;
        const p1View = h.latestView("p1")!;
        expect(p0View.myMatch?.myChoice).toBe("rock");
        expect(p0View.myMatch?.opponentHasThrown).toBe(false);
        expect(p1View.myMatch?.myChoice).toBeNull();
        expect(p1View.myMatch?.opponentHasThrown).toBe(true);

        const lastP1Payload = JSON.stringify(p1View);
        expect(lastP1Payload).not.toContain('"rock"');

        h.server.processMessage(
            {
                type: "rps:throw",
                playerId: "p1",
                playerName: "Player 1",
                data: { choice: "scissors" },
            },
            h.broadcast,
            h.sendTo,
        );

        const p0After = h.latestView("p0")!;
        expect(p0After.myMatch?.throws).toHaveLength(1);
        expect(p0After.myMatch?.throws[0].winnerId).toBe("p0");
        expect(p0After.myMatch?.myChoice).toBeNull();
    });

    it("rejects duplicate throw and non-host commands with rps:error", () => {
        const h = createHarness();
        h.server.initGame(makePlayers(2), "p0", h.broadcast, h.sendTo);

        h.server.processMessage(
            {
                type: "rps:throw",
                playerId: "p0",
                playerName: "Player 0",
                data: { choice: "rock" },
            },
            h.broadcast,
            h.sendTo,
        );
        h.server.processMessage(
            {
                type: "rps:throw",
                playerId: "p0",
                playerName: "Player 0",
                data: { choice: "paper" },
            },
            h.broadcast,
            h.sendTo,
        );
        h.server.processMessage(
            {
                type: "rps:set_best_of",
                playerId: "p1",
                playerName: "Player 1",
                data: { bestOf: 1 },
            },
            h.broadcast,
            h.sendTo,
        );

        const errors = h.direct.filter((e) => e.message.type === "rps:error");
        expect(errors).toEqual([
            {
                playerId: "p0",
                message: { type: "rps:error", data: { message: "already_thrown" } },
            },
            {
                playerId: "p1",
                message: { type: "rps:error", data: { message: "host_only" } },
            },
        ]);
    });

    it("completes 2-player best-of-1 tournament and broadcasts rps:game_over", () => {
        const h = createHarness();
        h.server.initGame(makePlayers(2), "p0", h.broadcast, h.sendTo);

        h.server.processMessage(
            {
                type: "rps:set_best_of",
                playerId: "p0",
                playerName: "Player 0",
                data: { bestOf: 1 },
            },
            h.broadcast,
            h.sendTo,
        );
        expect(h.broadcasts).toContainEqual({
            type: "rps:action",
            data: { type: "best_of_changed", bestOf: 1 },
        });

        h.server.processMessage(
            {
                type: "rps:throw",
                playerId: "p0",
                playerName: "Player 0",
                data: { choice: "rock" },
            },
            h.broadcast,
            h.sendTo,
        );
        h.server.processMessage(
            {
                type: "rps:throw",
                playerId: "p1",
                playerName: "Player 1",
                data: { choice: "scissors" },
            },
            h.broadcast,
            h.sendTo,
        );

        expect(h.stateRef.current?.phase).toBe("tournament_over");
        expect(h.stateRef.current?.winnerId).toBe("p0");
        expect(h.broadcasts).toContainEqual({
            type: "rps:game_over",
            data: { winnerId: "p0" },
        });
    });

    it("advances rounds for 4-player tournament and broadcasts round_advanced", () => {
        const h = createHarness();
        h.server.initGame(makePlayers(4), "p0", h.broadcast, h.sendTo);
        h.server.processMessage(
            {
                type: "rps:set_best_of",
                playerId: "p0",
                playerName: "Player 0",
                data: { bestOf: 1 },
            },
            h.broadcast,
            h.sendTo,
        );

        for (const match of h.stateRef.current!.rounds[0].matches) {
            h.server.processMessage(
                {
                    type: "rps:throw",
                    playerId: match.player1Id,
                    playerName: match.player1Id,
                    data: { choice: "rock" },
                },
                h.broadcast,
                h.sendTo,
            );
            h.server.processMessage(
                {
                    type: "rps:throw",
                    playerId: match.player2Id,
                    playerName: match.player2Id,
                    data: { choice: "scissors" },
                },
                h.broadcast,
                h.sendTo,
            );
        }

        expect(h.stateRef.current?.phase).toBe("round_results");

        h.server.processMessage(
            {
                type: "rps:next_round",
                playerId: "p0",
                playerName: "Player 0",
                data: {},
            },
            h.broadcast,
            h.sendTo,
        );

        expect(h.stateRef.current?.phase).toBe("throwing");
        expect(h.stateRef.current?.currentRound).toBe(2);
        expect(h.broadcasts).toContainEqual({
            type: "rps:action",
            data: { type: "round_advanced", roundNumber: 2 },
        });
    });

    it("handles removePlayer and endGame cleanly", () => {
        const h = createHarness();
        h.server.initGame(makePlayers(2), "p0", h.broadcast, h.sendTo);

        h.server.removePlayer("p1", h.broadcast, h.sendTo);
        expect(h.stateRef.current?.phase).toBe("tournament_over");
        expect(h.stateRef.current?.winnerId).toBe("p0");
        expect(h.broadcasts).toContainEqual({
            type: "rps:game_over",
            data: { winnerId: "p0" },
        });

        const h2 = createHarness();
        h2.server.initGame(makePlayers(4), "p0", h2.broadcast, h2.sendTo);
        h2.server.endGame(h2.broadcast, h2.sendTo);
        expect(h2.stateRef.current?.phase).toBe("tournament_over");
        expect(h2.broadcasts).toContainEqual({
            type: "rps:game_over",
            data: { winnerId: null },
        });
    });
});
