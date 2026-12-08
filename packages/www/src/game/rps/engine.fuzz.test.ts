// @vitest-environment node

import { describe, expect, it } from "vitest";
import fc from "fast-check";

import { decodeUnknownSync } from "~/effect/schema-helpers";
import { createSeededRng, runFuzz } from "~/game/shared/fuzz-test-helpers";

import {
    collectRoundWinners,
    getCurrentRound,
    resolveThrow,
    winsNeeded,
} from "./mechanics";
import type { RpsClientMessage } from "./messages";
import { rpsPlayerViewSchema, rpsStateSchema, type RpsPlayerView } from "./schemas";
import { rpsServer } from "./server";
import type { BestOf, RpsChoice, RpsState } from "./types";

type WireMessage = Record<string, unknown> & { type: string };

type Harness = {
    stateRef: { current: RpsState | null };
    server: ReturnType<typeof rpsServer>;
    broadcasts: WireMessage[];
    direct: { playerId: string; message: WireMessage }[];
    broadcast: (raw: string) => void;
    sendTo: (playerId: string, raw: string) => void;
};

function createHarness(initialState: RpsState | null = null): Harness {
    const stateRef: { current: RpsState | null } = { current: initialState };
    const broadcasts: WireMessage[] = [];
    const direct: { playerId: string; message: WireMessage }[] = [];
    const broadcast = (raw: string) => {
        broadcasts.push(JSON.parse(raw) as WireMessage);
    };
    const sendTo = (playerId: string, raw: string) => {
        direct.push({
            playerId,
            message: JSON.parse(raw) as WireMessage,
        });
    };
    const server = rpsServer(stateRef);
    return { stateRef, server, broadcasts, direct, broadcast, sendTo };
}

function players(count: number): { id: string; name: string }[] {
    return Array.from({ length: count }, (_, index) => ({
        id: `p${index}`,
        name: `Player ${index}`,
    }));
}

function process(harness: Harness, message: RpsClientMessage): void {
    harness.server.processMessage(message, harness.broadcast, harness.sendTo);
}

function beatingChoice(choice: RpsChoice): RpsChoice {
    if (choice === "rock") return "paper";
    if (choice === "paper") return "scissors";
    return "rock";
}

function choiceFrom(decision: number): RpsChoice {
    return (["rock", "paper", "scissors"] as const)[Math.abs(decision) % 3];
}

function assertPlayerViewPrivacy(harness: Harness, state: RpsState): void {
    const round = getCurrentRound(state);
    for (const player of state.players) {
        let receivedView: RpsPlayerView | null = null;
        harness.server.sendStateToPlayer(player.id, (_id, raw) => {
            const parsed = JSON.parse(raw) as {
                type: string;
                data: unknown;
            };
            expect(parsed.type).toBe("rps:state");
            receivedView = decodeUnknownSync(rpsPlayerViewSchema, parsed.data);
        });
        expect(receivedView).not.toBeNull();
        if (!receivedView || !round) continue;

        const view = receivedView as RpsPlayerView;
        const viewRound = view.rounds.find(
            (r) => r.roundNumber === round.roundNumber,
        );
        expect(viewRound).toBeDefined();
        if (!viewRound) continue;

        for (const [idx, match] of round.matches.entries()) {
            const viewMatch = viewRound.matches[idx];
            if (match.status === "active") {
                if (match.player1Id === player.id) {
                    expect(viewMatch.myChoice).toBe(match.player1Choice);
                    expect(viewMatch.opponentHasThrown).toBe(
                        match.player2Choice !== null,
                    );
                } else if (match.player2Id === player.id) {
                    expect(viewMatch.myChoice).toBe(match.player2Choice);
                    expect(viewMatch.opponentHasThrown).toBe(
                        match.player1Choice !== null,
                    );
                } else {
                    expect(viewMatch.myChoice).toBeNull();
                    expect(viewMatch.opponentHasThrown).toBe(false);
                }
            }
        }
    }
}

function assertStateInvariants(
    harness: Harness,
    state: RpsState,
    deep = false,
): void {
    const playerIds = new Set(state.players.map((player) => player.id));
    expect(playerIds.size).toBe(state.players.length);
    expect([1, 3, 5]).toContain(state.bestOf);
    expect(state.currentRound).toBeGreaterThanOrEqual(1);
    expect(state.currentRound).toBeLessThanOrEqual(state.rounds.length);

    for (const [roundIndex, round] of state.rounds.entries()) {
        expect(round.roundNumber).toBe(roundIndex + 1);
        const participantIds = round.matches.flatMap((match) => [
            match.player1Id,
            match.player2Id,
        ]);
        if (round.byePlayerId) participantIds.push(round.byePlayerId);
        expect(new Set(participantIds).size).toBe(participantIds.length);
        expect(
            participantIds.every((playerId) => playerIds.has(playerId)),
        ).toBe(true);

        for (const match of round.matches) {
            const player1Wins = match.throws.filter(
                (entry) => entry.winnerId === match.player1Id,
            ).length;
            const player2Wins = match.throws.filter(
                (entry) => entry.winnerId === match.player2Id,
            ).length;
            expect(match.player1Wins).toBe(player1Wins);
            expect(match.player2Wins).toBe(player2Wins);
            expect(match.player1HasThrown).toBe(match.player1Choice !== null);
            expect(match.player2HasThrown).toBe(match.player2Choice !== null);

            for (const entry of match.throws) {
                const result = resolveThrow(
                    entry.player1Choice,
                    entry.player2Choice,
                );
                expect(entry.winnerId).toBe(
                    result === "p1"
                        ? match.player1Id
                        : result === "p2"
                          ? match.player2Id
                          : null,
                );
            }

            if (match.status === "complete") {
                expect([match.player1Id, match.player2Id]).toContain(
                    match.winnerId,
                );
                const winnerWins =
                    match.winnerId === match.player1Id
                        ? match.player1Wins
                        : match.player2Wins;
                expect(winnerWins).toBeGreaterThanOrEqual(
                    winsNeeded(state.bestOf),
                );
            } else {
                expect(match.winnerId).toBeNull();
                expect(match.player1Wins).toBeLessThan(
                    winsNeeded(state.bestOf),
                );
                expect(match.player2Wins).toBeLessThan(
                    winsNeeded(state.bestOf),
                );
            }
        }
    }

    const currentRound = getCurrentRound(state);
    expect(currentRound).not.toBeNull();
    if (state.phase === "round_results") {
        expect(
            currentRound?.matches.every((match) => match.status === "complete"),
        ).toBe(true);
        expect(collectRoundWinners(currentRound!).length).toBeGreaterThan(1);
    }
    if (state.phase === "tournament_over") {
        expect(state.winnerId).not.toBeNull();
        expect(playerIds.has(state.winnerId!)).toBe(true);
    }

    if (deep) {
        expect(
            decodeUnknownSync(
                rpsStateSchema,
                JSON.parse(JSON.stringify(state)) as unknown,
            ),
        ).toEqual(state);
        assertPlayerViewPrivacy(harness, state);
    }
}

function assertInvalidActionsDoNotMutate(harness: Harness): void {
    const before = structuredClone(harness.stateRef.current);
    process(harness, {
        type: "rps:throw",
        playerId: "not-a-player",
        playerName: "not-a-player",
        data: { choice: "rock" },
    });
    expect(harness.stateRef.current).toEqual(before);
    process(harness, {
        type: "rps:set_best_of",
        playerId: "not-the-host",
        playerName: "not-the-host",
        data: { bestOf: 5 },
    });
    expect(harness.stateRef.current).toEqual(before);
    process(harness, {
        type: "rps:next_round",
        playerId: "not-the-host",
        playerName: "not-the-host",
        data: {},
    });
    expect(harness.stateRef.current).toEqual(before);
}

function restoreHarness(harness: Harness): Harness {
    const persisted = harness.stateRef.current;
    expect(persisted).not.toBeNull();
    const serialized = decodeUnknownSync(
        rpsStateSchema,
        JSON.parse(JSON.stringify(persisted)) as unknown,
    );
    const restored = createHarness(serialized);
    restored.server.setHost("p0");
    expect(restored.stateRef.current).toEqual(persisted);
    return restored;
}

describe("rps server fuzz", () => {
    it(
        "random tournaments preserve brackets, privacy, and restore equivalence",
        { timeout: 120_000 },
        () => {
            runFuzz(
                "rps-engine",
                fc.property(
                    fc.integer({ min: 1, max: 100_000 }),
                    fc.integer({ min: 2, max: 8 }),
                    fc.constantFrom<BestOf>(1, 3, 5),
                    fc.array(fc.integer(), { minLength: 30, maxLength: 120 }),
                    (seed, playerCount, bestOf, decisions) => {
                        const originalRandom = Math.random;
                        Math.random = createSeededRng(seed);
                        try {
                            let harness = createHarness();
                            harness.server.initGame(
                                players(playerCount),
                                "p0",
                                harness.broadcast,
                                harness.sendTo,
                            );
                            process(harness, {
                                type: "rps:set_best_of",
                                playerId: "p0",
                                playerName: "p0",
                                data: { bestOf },
                            });

                            for (const [
                                index,
                                decision,
                            ] of decisions.entries()) {
                                const state = harness.stateRef.current;
                                expect(state).not.toBeNull();
                                if (!state) return;
                                assertStateInvariants(
                                    harness,
                                    state,
                                    index % 10 === 0,
                                );

                                if (index % 11 === 0) {
                                    assertInvalidActionsDoNotMutate(harness);
                                }
                                if (index % 7 === 0) {
                                    harness = restoreHarness(harness);
                                }

                                const current = harness.stateRef.current;
                                expect(current).not.toBeNull();
                                if (
                                    !current ||
                                    current.phase === "tournament_over"
                                ) {
                                    break;
                                }

                                if (current.phase === "round_results") {
                                    process(harness, {
                                        type: "rps:next_round",
                                        playerId: "p0",
                                        playerName: "p0",
                                        data: {},
                                    });
                                    continue;
                                }

                                const round = getCurrentRound(current);
                                const match = round?.matches.find(
                                    (entry) => entry.status === "active",
                                );
                                expect(match).toBeDefined();
                                if (!match) return;

                                let playerId: string;
                                let choice: RpsChoice;
                                if (match.player1Choice) {
                                    playerId = match.player2Id;
                                    choice = beatingChoice(match.player1Choice);
                                } else if (match.player2Choice) {
                                    playerId = match.player1Id;
                                    choice = beatingChoice(match.player2Choice);
                                } else {
                                    playerId = match.player1Id;
                                    choice = choiceFrom(decision);
                                }

                                process(harness, {
                                    type: "rps:throw",
                                    playerId,
                                    playerName: playerId,
                                    data: { choice },
                                });
                                const after = harness.stateRef.current;
                                expect(after).not.toBeNull();
                                if (!after) return;
                                const afterMatch = getCurrentRound(
                                    after,
                                )?.matches.find(
                                    (entry) =>
                                        entry.player1Id === match.player1Id &&
                                        entry.player2Id === match.player2Id,
                                );
                                if (
                                    afterMatch?.status === "active" &&
                                    (afterMatch.player1Choice ||
                                        afterMatch.player2Choice)
                                ) {
                                    const pendingPlayerId =
                                        afterMatch.player1Choice
                                            ? afterMatch.player1Id
                                            : afterMatch.player2Id;
                                    const beforeDuplicate = structuredClone(
                                        harness.stateRef.current,
                                    );
                                    process(harness, {
                                        type: "rps:throw",
                                        playerId: pendingPlayerId,
                                        playerName: pendingPlayerId,
                                        data: { choice: "rock" },
                                    });
                                    expect(harness.stateRef.current).toEqual(
                                        beforeDuplicate,
                                    );
                                }
                            }

                            const finalState = harness.stateRef.current;
                            expect(finalState).not.toBeNull();
                            if (finalState) {
                                assertStateInvariants(
                                    harness,
                                    finalState,
                                    true,
                                );
                            }
                        } finally {
                            Math.random = originalRandom;
                        }
                    },
                ),
            );
        },
    );
});
