import { describe, expect, it } from "vitest";
import { Effect } from "effect";
import { rpsRegistration } from "./adapter";
import { initGame } from "./mechanics";
import type { RpsState } from "./schemas";

const players = [
    { id: "p0", name: "Player 0" },
    { id: "p1", name: "Player 1" },
];

function createHarness(initial?: RpsState) {
    const ref: { current: RpsState } = {
        current: initial ?? initGame(players, 3, () => 0.5),
    };
    const sent: { playerId: string; message: string }[] = [];
    const broadcasts: string[] = [];
    const adapter = rpsRegistration.create("rps", ref, {
        persistGameSnapshot: () => {},
        getHostPlayerId: () => "p0",
        setGameTimer: () => {},
    });
    const send = async (message: Record<string, unknown>) => {
        const decoded = await Effect.runPromise(
            adapter.decodeMessage(message),
        );
        expect(decoded).not.toBeNull();
        adapter.processMessage(
            decoded!,
            (msg) => broadcasts.push(msg),
            (playerId, msg) => sent.push({ playerId, message: msg }),
        );
    };
    const errors = () =>
        sent
            .map((entry) => JSON.parse(entry.message) as {
                type: string;
                data?: { message?: string };
            })
            .filter((message) => message.type === "rps:error")
            .map((message) => message.data?.message);
    const actions = () =>
        broadcasts.map(
            (raw) =>
                JSON.parse(raw) as {
                    type: string;
                    data?: { type?: string; bestOf?: number };
                },
        );
    return { ref, send, errors, actions };
}

function setBestOf(playerId: string, bestOf: 1 | 3 | 5) {
    return {
        type: "rps:set_best_of",
        playerId,
        playerName: playerId,
        data: { bestOf },
    };
}

function throwChoice(playerId: string, choice: "rock" | "paper" | "scissors") {
    return {
        type: "rps:throw",
        playerId,
        playerName: playerId,
        data: { choice },
    };
}

describe("rps set_best_of guard", () => {
    it("allows the host to change best-of before any throw", async () => {
        const h = createHarness();

        await h.send(setBestOf("p0", 1));

        expect(h.ref.current.bestOf).toBe(1);
        expect(h.errors()).toEqual([]);
        expect(
            h.actions().some(
                (m) => m.type === "rps:action" && m.data?.type === "best_of_changed",
            ),
        ).toBe(true);
    });

    it("rejects changing best-of after a pending throw", async () => {
        const h = createHarness();
        const match = h.ref.current.rounds[0]!.matches[0]!;

        await h.send(throwChoice(match.player1Id, "rock"));
        await h.send(setBestOf("p0", 1));

        expect(h.ref.current.bestOf).toBe(3);
        expect(h.errors()).toContain("best_of_locked");
    });

    it("rejects changing best-of after a recorded throw and win", async () => {
        const h = createHarness();
        const match = h.ref.current.rounds[0]!.matches[0]!;

        await h.send(throwChoice(match.player1Id, "rock"));
        await h.send(throwChoice(match.player2Id, "scissors"));
        expect(h.ref.current.rounds[0]!.matches[0]!.throws).toHaveLength(1);

        await h.send(setBestOf("p0", 1));

        expect(h.ref.current.bestOf).toBe(3);
        expect(h.errors()).toContain("best_of_locked");
    });

    it("rejects changing best-of once the tournament is over", async () => {
        const initial = initGame(players, 1, () => 0.5);
        const h = createHarness(initial);
        const match = h.ref.current.rounds[0]!.matches[0]!;

        await h.send(throwChoice(match.player1Id, "rock"));
        await h.send(throwChoice(match.player2Id, "scissors"));
        expect(h.ref.current.phase).toBe("tournament_over");

        await h.send(setBestOf("p0", 5));

        expect(h.ref.current.bestOf).toBe(1);
        expect(h.errors()).toContain("tournament_over");
    });

    it("still rejects non-host changes before any throw", async () => {
        const h = createHarness();

        await h.send(setBestOf("p1", 1));

        expect(h.ref.current.bestOf).toBe(3);
        expect(h.errors()).toEqual(["host_only"]);
    });
});
