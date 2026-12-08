import { flush } from "solid-js";
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render } from "@solidjs/testing-library";
import { PerudoRoom } from "./perudo-room";
import { createFakeGameConnection } from "~/test/fake-game-connection";
import type {
    PerudoClientOutgoing,
    PerudoSideEvent,
} from "~/game/perudo/connection";
import {
    makeBid,
    makeChallengeResult,
    makePlayerInfo,
    makeView,
} from "~/game/perudo/test-helpers";
import type { PerudoPlayerView } from "~/game/perudo";

function renderRoom(
    options: {
        initialLayout?: "table" | "controller";
        view?: PerudoPlayerView;
        playerId?: string | null;
        isHost?: boolean;
    } = {},
) {
    const { view = makeView(), playerId = "p1", isHost = false } = options;

    const onEndGame = vi.fn();
    const onReturnToLobby = vi.fn();

    const connection = createFakeGameConnection<
        PerudoPlayerView,
        PerudoClientOutgoing,
        PerudoSideEvent
    >({ initialView: view });

    const result = render(() => (
        <PerudoRoom
            roomId="room1"
            initialLayout={options.initialLayout}
            playerId={playerId}
            isHost={isHost}
            connection={connection}
            onEndGame={onEndGame}
            onReturnToLobby={onReturnToLobby}
        />
    ));

    return { ...result, connection, onEndGame, onReturnToLobby };
}

describe("PerudoRoom", () => {
    it("shows private dice and allows the opening bid in Party mode before a challenge is possible", () => {
        const { getByTestId, getByRole, queryByText, connection } = renderRoom({
            initialLayout: "controller",
            view: makeView({
                canBid: true,
                canChallenge: false,
                currentBid: null,
                players: [
                    makePlayerInfo({ dice: [1, 2, 3, 4, 5] }),
                    makePlayerInfo({ id: "p2", name: "Bob" }),
                ],
            }),
        });
        expect(
            getByTestId("perudo-my-dice").querySelectorAll("svg"),
        ).toHaveLength(5);
        expect(queryByText("Bob")).toBeNull();
        expect(getByRole("button", { name: "CHALLENGE" })).toBeDisabled();
        fireEvent.click(getByRole("button", { name: "BID" }));
        flush();
        expect(connection.sentMessages).toContainEqual({
            type: "perudo:bid",
            data: { quantity: 1, faceValue: 2 },
        });
    });

    it("renders round number and dice in play", () => {
        const view = makeView({ roundNumber: 3, totalDiceInPlay: 12 });
        const { getByText } = renderRoom({ view });

        expect(getByText(/ROUND 3/i)).toBeInTheDocument();
        expect(getByText(/12 DICE IN PLAY/i)).toBeInTheDocument();
    });

    it("shows PLACE YOUR BID controls when I can challenge in bidding phase", () => {
        const view = makeView({
            phase: "bidding",
            isMyTurn: false,
            canChallenge: true,
            currentBid: makeBid({ playerId: "p2", quantity: 2, faceValue: 3 }),
        });
        const { getByRole } = renderRoom({ view });

        expect(getByRole("button", { name: /^bid$/i })).toBeInTheDocument();
        expect(
            getByRole("button", { name: /^challenge$/i }),
        ).toBeInTheDocument();
    });

    it("sends perudo:bid with the selected quantity/face on BID click", () => {
        const view = makeView({
            phase: "bidding",
            isMyTurn: false,
            canChallenge: true,
            currentBid: makeBid({ playerId: "p2", quantity: 2, faceValue: 3 }),
            nextHigherBid: { quantity: 3, faceValue: 3 },
        });
        const { getByRole, connection } = renderRoom({ view });

        fireEvent.click(getByRole("button", { name: /^bid$/i }));
        flush();

        expect(connection.sentMessages).toEqual([
            {
                type: "perudo:bid",
                data: { quantity: 3, faceValue: 3 },
            },
        ]);
    });

    it("sends perudo:challenge when CHALLENGE is clicked", () => {
        const view = makeView({
            phase: "bidding",
            isMyTurn: false,
            canChallenge: true,
            currentBid: makeBid({ playerId: "p2", quantity: 2, faceValue: 3 }),
        });
        const { getByRole, connection } = renderRoom({ view });

        fireEvent.click(getByRole("button", { name: /^challenge$/i }));
        flush();
        expect(connection.sentMessages).toEqual([
            {
                type: "perudo:challenge",
                data: {},
            },
        ]);
    });

    it("sends perudo:start_round when OPEN BIDDING is clicked on round_start", () => {
        const view = makeView({
            phase: "round_start",
            isMyTurn: true,
            currentBid: null,
        });
        const { getByRole, connection } = renderRoom({ view });

        fireEvent.click(getByRole("button", { name: /open bidding/i }));
        flush();
        expect(connection.sentMessages).toEqual([
            {
                type: "perudo:start_round",
                data: {},
            },
        ]);
    });

    it("shows END button only for host", () => {
        const guest = renderRoom({ isHost: false });
        expect(guest.queryByRole("button", { name: /^end$/i })).toBeNull();

        const host = renderRoom({ isHost: true });
        fireEvent.click(host.getByRole("button", { name: /^end$/i }));
        flush();
        expect(host.onEndGame).toHaveBeenCalledTimes(1);
    });

    it("renders the game over screen with winner name, RETURN TO LOBBY for host", () => {
        const view = makeView({
            phase: "game_over",
            winners: ["p2"],
            players: [
                makePlayerInfo({
                    id: "p1",
                    name: "Alice",
                    diceCount: 0,
                    eliminated: true,
                }),
                makePlayerInfo({ id: "p2", name: "Bob", diceCount: 3 }),
            ],
        });
        const { getByText, getByRole, onReturnToLobby } = renderRoom({
            view,
            isHost: true,
        });

        expect(getByText("GAME OVER")).toBeInTheDocument();
        expect(getByText("WINNER")).toBeInTheDocument();
        fireEvent.click(getByRole("button", { name: /return to lobby/i }));
        flush();
        expect(onReturnToLobby).toHaveBeenCalledTimes(1);
    });

    it("updates UI when the connection view changes", () => {
        const { getByText, connection } = renderRoom({
            view: makeView({ roundNumber: 1 }),
        });
        expect(getByText(/ROUND 1/i)).toBeInTheDocument();

        connection.setView(makeView({ roundNumber: 5 }));
        flush();
        expect(getByText(/ROUND 5/i)).toBeInTheDocument();
    });

    it("shows challenge result when a challenge has been made", () => {
        const view = makeView({
            phase: "revealing",
            lastChallengeResult: makeChallengeResult({
                wasCorrect: true,
                actualCount: 4,
                bid: makeBid({ quantity: 5, faceValue: 4 }),
            }),
        });
        const { getByText } = renderRoom({ view });
        expect(getByText(/CHALLENGE RESULT/i)).toBeInTheDocument();
        expect(
            document.querySelector('[aria-label="4 4s found; bid was 5"]'),
        ).toBeInTheDocument();
    });

    it("blocks bids that do not raise the current bid and keeps a choice through unrelated updates", () => {
        const view = makeView({
            currentBid: makeBid({ quantity: 2, faceValue: 3 }),
            nextHigherBid: { quantity: 3, faceValue: 3 },
        });
        const { getByRole, connection } = renderRoom({ view });
        fireEvent.change(getByRole("combobox", { name: "Bid quantity" }), {
            target: { value: "2" },
        });
        flush();
        expect(getByRole("button", { name: "BID" })).toBeDisabled();
        fireEvent.click(getByRole("button", { name: "Bid face 6" }));
        flush();
        connection.setView({
            ...view,
            players: view.players.map((player) => ({ ...player })),
        });
        flush();
        expect(getByRole("button", { name: "Bid face 6" })).toHaveAttribute(
            "aria-pressed",
            "true",
        );
        expect(getByRole("combobox", { name: "Bid quantity" })).toHaveValue(
            "2",
        );
        fireEvent.click(getByRole("button", { name: "BID" }));
        flush();
        expect(connection.sentMessages).toEqual([
            { type: "perudo:bid", data: { quantity: 2, faceValue: 6 } },
        ]);
    });

    it("keeps private dice out of other seats until the public reveal", () => {
        const view = makeView({
            players: [
                makePlayerInfo({ dice: [1, 2, 3] }),
                makePlayerInfo({ id: "p2", name: "Bob" }),
            ],
        });
        const { getByTestId, connection } = renderRoom({ view });
        expect(
            getByTestId("display-seat-p1").querySelectorAll('[role="img"]'),
        ).toHaveLength(0);
        expect(
            getByTestId("perudo-my-dice").querySelectorAll('[role="img"]'),
        ).toHaveLength(3);
        connection.setView({
            ...view,
            phase: "revealing",
            players: [
                view.players[0]!,
                makePlayerInfo({ id: "p2", name: "Bob", dice: [4, 5] }),
            ],
        });
        flush();
        expect(
            getByTestId("display-seat-p2").querySelectorAll('[role="img"]'),
        ).toHaveLength(2);
    });

    it("shows the eliminated loser's revealed die at game over", () => {
        const view = makeView({
            phase: "game_over",
            winners: ["p2"],
            lastChallengeResult: makeChallengeResult({
                loserId: "p1",
                loserNewCount: 0,
                palificoRound: false,
                revealedDiceByPlayer: { p1: [2], p2: [6, 6, 6] },
            }),
            players: [
                makePlayerInfo({
                    id: "p1",
                    name: "Alice",
                    diceCount: 0,
                    eliminated: true,
                    dice: [2],
                }),
                makePlayerInfo({
                    id: "p2",
                    name: "Bob",
                    diceCount: 3,
                    dice: [6, 6, 6],
                }),
            ],
        });
        const { getByTestId } = renderRoom({ view });
        const seat = getByTestId("display-seat-p1");
        expect(seat).toHaveAttribute("data-visible-dice-count", "1");
        expect(seat.querySelectorAll('[role="img"]')).toHaveLength(1);
        expect(
            getByTestId("display-seat-p2").querySelectorAll('[role="img"]'),
        ).toHaveLength(3);
    });
});
