import { flush } from "solid-js";
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render } from "@solidjs/testing-library";
import { GoFishRoom } from "./go-fish-room";
import { createFakeGameConnection } from "~/test/fake-game-connection";
import type {
    GoFishClientOutgoing,
    GoFishSideEvent,
} from "~/game/go-fish/connection";
import { makeSeat, makeView, SAMPLE_HAND } from "~/game/go-fish/test-helpers";
import type { GoFishPlayerView } from "~/game/go-fish";

function renderRoom(
    options: {
        view?: GoFishPlayerView;
        playerId?: string | null;
        isHost?: boolean;
        initialLayout?: "table" | "controller";
    } = {},
) {
    const { view = makeView(), playerId = "p1", isHost = false } = options;

    const connection = createFakeGameConnection<
        GoFishPlayerView,
        GoFishClientOutgoing,
        GoFishSideEvent
    >({ initialView: view });

    const onReturnToLobby = vi.fn();
    const result = render(() => (
        <GoFishRoom
            initialLayout={options.initialLayout}
            onReturnToLobby={onReturnToLobby}
            roomId="room1"
            playerId={playerId}
            isHost={isHost}
            connection={connection}
        />
    ));

    return { ...result, connection, onReturnToLobby };
}

describe("GoFishRoom", () => {
    it("renders initial state: YOUR TURN, opponents and draw pile count", () => {
        const view = makeView({
            drawPileCount: 25,
            currentPlayerId: "p1",
            players: [
                makeSeat({ id: "p1", name: "Alice" }),
                makeSeat({ id: "p2", name: "Bob", cardCount: 5 }),
            ],
            myHand: SAMPLE_HAND,
        });
        const { getByText } = renderRoom({ view });

        expect(getByText("YOUR TURN")).toBeInTheDocument();
        expect(getByText("Bob")).toBeInTheDocument();
        expect(getByText(/25 LEFT/i)).toBeInTheDocument();
    });

    it("shows opponent's turn when it's not your turn", () => {
        const view = makeView({
            currentPlayerId: "p2",
            players: [
                makeSeat({ id: "p1", name: "Alice" }),
                makeSeat({ id: "p2", name: "Bob" }),
            ],
        });
        const { getByText, getByTestId } = renderRoom({ view, playerId: "p1" });
        expect(getByTestId("go-fish-status")).toHaveTextContent(/BOB'S TURN/i);
        expect(getByText(/WAITING FOR BOB/i)).toBeInTheDocument();
    });

    it("sends go_fish:ask when opponent and rank are both selected", () => {
        const view = makeView({
            currentPlayerId: "p1",
            turnPhase: "awaiting_ask",
            players: [
                makeSeat({ id: "p1", name: "Alice" }),
                makeSeat({ id: "p2", name: "Bob" }),
            ],
            myHand: SAMPLE_HAND,
        });
        const { getByRole, connection } = renderRoom({
            view,
            playerId: "p1",
        });

        fireEvent.click(getByRole("button", { name: /bob/i }));
        flush();

        fireEvent.click(getByRole("button", { name: "Ask for 7s" }));
        flush();

        expect(connection.sentMessages).toEqual([
            {
                type: "go_fish:ask",
                data: { targetId: "p2", rank: 7 },
            },
        ]);
    });

    it("sends go_fish:draw when turnPhase is go_fish and Go Fish! is clicked", () => {
        const view = makeView({
            currentPlayerId: "p1",
            turnPhase: "go_fish",
            players: [
                makeSeat({ id: "p1", name: "Alice" }),
                makeSeat({ id: "p2", name: "Bob" }),
            ],
        });
        const { getByRole, connection } = renderRoom({ view, playerId: "p1" });

        fireEvent.click(getByRole("button", { name: /go fish!/i }));
        flush();

        expect(connection.sentMessages).toEqual([
            {
                type: "go_fish:draw",
                data: {},
            },
        ]);
    });

    it("updates UI when a new view is pushed via the connection", () => {
        const initialView = makeView({
            drawPileCount: 40,
            myHand: [],
        });
        const { getByText, connection } = renderRoom({ view: initialView });
        expect(getByText(/40 LEFT/i)).toBeInTheDocument();

        connection.setView(
            makeView({ drawPileCount: 12, myHand: SAMPLE_HAND }),
        );
        flush();

        expect(getByText(/12 LEFT/i)).toBeInTheDocument();
    });

    it("shows game over scores while guests wait for the host", () => {
        const view = makeView({
            gameOver: true,
            winner: ["p2"],
            players: [
                makeSeat({ id: "p1", name: "Alice", books: [] }),
                makeSeat({ id: "p2", name: "Bob", books: [1, 2, 3] }),
            ],
        });
        const { getByText, queryByRole } = renderRoom({ view, playerId: "p1" });

        expect(getByText(/GAME OVER/i)).toBeInTheDocument();
        expect(getByText(/BOB WINS/i)).toBeInTheDocument();
        expect(queryByRole("button", { name: /back to lobby/i })).toBeNull();
    });

    it("shows YOU WIN! when the current player wins", () => {
        const view = makeView({
            gameOver: true,
            winner: ["p1"],
            players: [
                makeSeat({ id: "p1", name: "Alice", books: [1, 2] }),
                makeSeat({ id: "p2", name: "Bob", books: [] }),
            ],
        });
        const { getByText } = renderRoom({ view, playerId: "p1" });
        expect(getByText("YOU WIN!")).toBeInTheDocument();
    });
    it("lets phones select a rank before an opponent and clears stale choices", () => {
        const { getByRole, connection } = renderRoom({
            initialLayout: "controller",
            view: makeView({ myHand: SAMPLE_HAND }),
        });
        fireEvent.click(getByRole("button", { name: "Ask for 7s" }));
        flush();
        expect(connection.sentMessages).toHaveLength(0);
        fireEvent.click(getByRole("button", { name: /Bob/ }));
        flush();
        expect(connection.sentMessages).toEqual([
            { type: "go_fish:ask", data: { targetId: "p2", rank: 7 } },
        ]);
        connection.setView(
            makeView({ currentPlayerId: "p2", myHand: SAMPLE_HAND }),
        );
        flush();
        expect(getByRole("button", { name: "Ask for 7s" })).toBeDisabled();
    });
    it("uses the host's room callback to return after the game", () => {
        const { getByRole, onReturnToLobby } = renderRoom({
            isHost: true,
            view: makeView({ gameOver: true, winner: ["p1"] }),
        });
        fireEvent.click(getByRole("button", { name: "Back to Lobby" }));
        flush();
        expect(onReturnToLobby).toHaveBeenCalledOnce();
    });
    it("allows asking an empty-handed opponent so the player can go fishing", () => {
        const { getByRole, connection } = renderRoom({
            initialLayout: "controller",
            view: makeView({
                myHand: SAMPLE_HAND,
                players: [
                    makeSeat({ id: "p1", name: "Alice" }),
                    makeSeat({ id: "p2", name: "Bob", cardCount: 0 }),
                ],
            }),
        });
        const target = getByRole("button", { name: /Bob/ });
        expect(target).toBeEnabled();
        fireEvent.click(target);
        flush();
        fireEvent.click(getByRole("button", { name: "Ask for 7s" }));
        flush();
        expect(connection.sentMessages).toEqual([
            { type: "go_fish:ask", data: { targetId: "p2", rank: 7 } },
        ]);
    });
});
