import { describe, expect, it } from "vitest";
import { initGame, processAction } from "~/game/flip-7/engine";
import { getFlip7TableView } from "~/game/flip-7/table-view";
import { paceFlip7View } from "./flip-7-table";
import type { Flip7Card } from "~/game/flip-7/types";

const players = [
    { id: "p1", name: "Alice" },
    { id: "p2", name: "Bob" },
    { id: "p3", name: "Cara" },
];

const n = (value: number): Flip7Card => ({ type: "number", value });
const nameOf = (id: string) => id;

describe("paceFlip7View", () => {
    it("holds back cards and outcomes the feed has not revealed yet", () => {
        const state = initGame(players, "p1", {
            deck: [n(3), n(5), n(7), n(3)],
            shuffleMode: "none",
        });
        const revealed = getFlip7TableView(state).log.at(-1)!.seq;
        processAction(state, { type: "hit", playerId: "p2" });
        const view = getFlip7TableView(state);

        const pending = paceFlip7View(view, revealed, nameOf);
        const bob = pending.players.find((player) => player.id === "p2")!;
        expect(pending.caughtUp).toBe(false);
        expect(bob.cards).toHaveLength(1);
        expect(bob.status).toBe("active");
        expect(bob.roundScore).toBe(3);
        expect(pending.deckCount).toBe(view.deckCount + 1);
        expect(pending.stamps.get("p2")).toBeUndefined();

        const caughtUp = paceFlip7View(view, view.log.at(-1)!.seq, nameOf);
        const bustedBob = caughtUp.players.find(
            (player) => player.id === "p2",
        )!;
        expect(caughtUp.caughtUp).toBe(true);
        expect(bustedBob.cards).toHaveLength(2);
        expect(bustedBob.status).toBe("busted");
        expect(bustedBob.roundScore).toBe(0);
        expect(caughtUp.stamps.get("p2")?.label).toBe("BUST!");
        expect(caughtUp.deckCount).toBe(view.deckCount);
    });

    it("keeps the actor of the event being narrated highlighted", () => {
        const state = initGame(players, "p1", {
            deck: [n(3), n(5), n(7), n(8), n(9)],
            shuffleMode: "none",
        });
        processAction(state, { type: "hit", playerId: "p2" });
        const revealed = getFlip7TableView(state).log.at(-1)!.seq;
        processAction(state, { type: "stay", playerId: "p2" });
        processAction(state, { type: "hit", playerId: "p3" });
        const view = getFlip7TableView(state);

        expect(paceFlip7View(view, revealed, nameOf).activeId).toBe("p2");
        expect(paceFlip7View(view, view.log.at(-1)!.seq, nameOf).activeId).toBe(
            view.currentPlayerId,
        );
    });
});
