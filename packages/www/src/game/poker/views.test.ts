import { describe, expect, it } from "vitest";
import { initGame, processAction, startNextHand } from "./engine";
import { getPlayerView } from "./views";
import type { PokerState } from "./types";

function playAllIn(state: PokerState) {
    for (let turn = 0; turn < 10 && state.actingPlayerIndex !== null; turn++) {
        const player = state.players[state.actingPlayerIndex];
        expect(processAction(state, player.id, { type: "all_in" }).type).toBe(
            "ok",
        );
    }
}

function showdownState(): { state: PokerState; foldedId: string } {
    const state = initGame([
        { id: "p1", name: "Alice" },
        { id: "p2", name: "Bob" },
        { id: "p3", name: "Cara" },
    ]);
    const folded = state.players[state.actingPlayerIndex ?? 0];
    processAction(state, folded.id, { type: "fold" });
    playAllIn(state);
    return { state, foldedId: folded.id };
}

describe("poker player view showdown reveals", () => {
    it("reveals showdown hands to seated players in standard mode", () => {
        const { state, foldedId } = showdownState();
        expect(state.street).toBe("hand_over");
        const viewerId = state.players.find(
            (player) => player.id !== foldedId,
        )!.id;
        const view = getPlayerView(state, viewerId);
        for (const player of view.players) {
            expect(player.visibleHoleCards).toHaveLength(
                player.id === foldedId ? 0 : 2,
            );
        }
        expect(view.myHoleCards).toHaveLength(2);
    });

    it("reveals showdown hands during the showdown street", () => {
        const { state, foldedId } = showdownState();
        state.street = "showdown";
        const view = getPlayerView(state, null);
        for (const player of view.players) {
            expect(player.visibleHoleCards).toHaveLength(
                player.id === foldedId ? 0 : 2,
            );
        }
    });

    it("keeps hole cards hidden before showdown in standard mode", () => {
        const state = initGame([
            { id: "p1", name: "Alice" },
            { id: "p2", name: "Bob" },
        ]);
        const view = getPlayerView(state, "p1");
        expect(view.players[1]?.visibleHoleCards).toEqual([]);
        expect(view.myHoleCards).toEqual(state.players[0].holeCards);
    });

    it("reveals only opponents before showdown in backwards mode", () => {
        const state = initGame([
            { id: "p1", name: "Alice" },
            { id: "p2", name: "Bob" },
        ]);
        const view = getPlayerView(state, "p1", "backwards");
        expect(view.myHoleCards).toEqual([]);
        expect(
            view.players.find((player) => player.id === "p2")
                ?.visibleHoleCards,
        ).toHaveLength(2);
        expect(
            view.players.find((player) => player.id === "p1")
                ?.visibleHoleCards,
        ).toEqual([]);
    });

    it("reveals the viewer's own cards at showdown in backwards mode", () => {
        const { state, foldedId } = showdownState();
        const viewer = state.players.find(
            (player) => player.id !== foldedId,
        )!;
        const view = getPlayerView(state, viewer.id, "backwards");
        expect(view.myHoleCards).toEqual(viewer.holeCards);
        expect(
            view.players.find((player) => player.id === viewer.id)
                ?.visibleHoleCards,
        ).toHaveLength(2);
    });

    it("does not carry showdown reveals into the next hand", () => {
        const { state } = showdownState();
        startNextHand(state);
        const view = getPlayerView(state, "p1");
        expect(
            view.players.every(
                (player) => player.visibleHoleCards.length === 0,
            ),
        ).toBe(true);
        const backwards = getPlayerView(state, "p1", "backwards");
        expect(backwards.myHoleCards).toEqual([]);
    });
});
