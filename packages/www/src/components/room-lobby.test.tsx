import { flush } from "solid-js";
import { describe, it, expect, vi } from "vitest";
import { render, fireEvent } from "@solidjs/testing-library";
import { RoomLobby } from "./room-lobby";
import type { Player, PlayerId } from "~/game";

const pid = (s: string) => s as PlayerId;

function makeProps(overrides: Partial<Parameters<typeof RoomLobby>[0]> = {}) {
    const base: Parameters<typeof RoomLobby>[0] = {
        roomId: "abc123",
        playerId: "p1",
        name: "",
        setName: () => {},
        players: [],
        isHost: false,
        isJoined: false,
        selectedGameType: "yahtzee",
        onJoin: () => {},
        onLeave: () => {},
        onStart: () => {},
        onSelectGame: () => {},
    };
    return { ...base, ...overrides };
}

describe("RoomLobby", () => {
    it.each([
        "poker",
        "herd",
        "fun_facts",
        "cheese_thief",
        "yahtzee",
        "go_fish",
    ] as const)(
        "sets the device layout and disconnect grace for %s in the lobby",
        (selectedGameType) => {
            const onLayoutChange = vi.fn();
            const onGraceChange = vi.fn();
            const { getByLabelText } = render(() => (
                <RoomLobby
                    {...makeProps({
                        isHost: true,
                        selectedGameType,
                        layout: "table",
                        onLayoutChange,
                        onGraceChange,
                    })}
                />
            ));
            fireEvent.change(getByLabelText("Play on this device"), {
                target: { value: "controller" },
            });
            fireEvent.change(getByLabelText("Reconnect grace period"), {
                target: { value: "120" },
            });
            flush();
            expect(onLayoutChange).toHaveBeenCalledWith("controller");
            expect(onGraceChange).toHaveBeenCalledWith(120);
        },
    );

    it("renders the uppercased room code prominently", () => {
        const { getAllByText } = render(() => (
            <RoomLobby {...makeProps({ roomId: "abc123" })} />
        ));
        expect(getAllByText("ABC123").length).toBeGreaterThanOrEqual(1);
    });

    it("shows a Join button for an unjoined user and fires onJoin with typed name", () => {
        const onJoin = vi.fn();
        const props = makeProps({
            name: "Alice",
            isJoined: false,
            onJoin,
        });
        const { getByRole } = render(() => <RoomLobby {...props} />);
        const joinBtn = getByRole("button", { name: /join/i });
        expect(joinBtn).not.toBeDisabled();
        fireEvent.click(joinBtn);
        flush();
        expect(onJoin).toHaveBeenCalledWith("Alice");
    });

    it("disables the Join button when name is empty", () => {
        const { getByRole } = render(() => (
            <RoomLobby {...makeProps({ name: "", isJoined: false })} />
        ));
        expect(getByRole("button", { name: /join/i })).toBeDisabled();
    });

    it("shows Rename (not Join) button for a joined guest, and no Start button", () => {
        const props = makeProps({
            name: "Alice",
            isJoined: true,
            isHost: false,
            players: [{ id: pid("p1"), name: "Alice" }],
        });
        const { getByRole, queryByRole } = render(() => (
            <RoomLobby {...props} />
        ));
        expect(getByRole("button", { name: /rename/i })).toBeInTheDocument();
        expect(queryByRole("button", { name: /start/i })).toBeNull();
    });

    it("shows YOU ARE HOST and a Start button when the player is host", () => {
        const players: Player[] = [
            { id: pid("p1"), name: "Alice" },
            { id: pid("p2"), name: "Bob" },
        ];
        const props = makeProps({
            name: "Alice",
            isJoined: true,
            isHost: true,
            players,
            selectedGameType: "yahtzee",
        });
        const { getByText, getByRole } = render(() => <RoomLobby {...props} />);
        expect(getByText(/YOU ARE HOST/i)).toBeInTheDocument();
        expect(getByRole("button", { name: /\+ start/i })).toBeInTheDocument();
    });

    it("disables Start button when there are not enough players", () => {
        const props = makeProps({
            name: "Alice",
            isJoined: true,
            isHost: true,
            players: [{ id: pid("p1"), name: "Alice" }],
            selectedGameType: "yahtzee",
        });
        const { getByRole } = render(() => <RoomLobby {...props} />);
        expect(getByRole("button", { name: /\+ start/i })).toBeDisabled();
    });

    it("fires onStart when host clicks Start with valid player count", () => {
        const onStart = vi.fn();
        const props = makeProps({
            name: "Alice",
            isJoined: true,
            isHost: true,
            players: [
                { id: pid("p1"), name: "Alice" },
                { id: pid("p2"), name: "Bob" },
            ],
            selectedGameType: "yahtzee",
            onStart,
        });
        const { getByRole } = render(() => <RoomLobby {...props} />);
        fireEvent.click(getByRole("button", { name: /\+ start/i }));
        flush();
        expect(onStart).toHaveBeenCalledTimes(1);
    });

    it("fires onSelectGame with the chosen game type when host clicks a game card", () => {
        const onSelectGame = vi.fn();
        const props = makeProps({
            name: "Alice",
            isJoined: true,
            isHost: true,
            players: [
                { id: pid("p1"), name: "Alice" },
                { id: pid("p2"), name: "Bob" },
            ],
            selectedGameType: "yahtzee",
            onSelectGame,
        });
        const { getByRole } = render(() => <RoomLobby {...props} />);
        fireEvent.click(getByRole("button", { name: /texas hold'em/i }));
        flush();
        expect(onSelectGame).toHaveBeenCalledWith("poker");
    });

    it("disables game-select buttons for non-host guests", () => {
        const props = makeProps({
            name: "Alice",
            isJoined: true,
            isHost: false,
            players: [
                { id: pid("p1"), name: "Alice" },
                { id: pid("p2"), name: "Bob" },
            ],
            selectedGameType: "yahtzee",
        });
        const { getByRole, getByText } = render(() => <RoomLobby {...props} />);
        expect(getByText(/HOST DECIDES/i)).toBeInTheDocument();
        expect(getByRole("button", { name: /texas hold'em/i })).toBeDisabled();
    });

    it("limits the name input to 40 characters", () => {
        const { getByTestId } = render(() => (
            <RoomLobby {...makeProps({ name: "Alice" })} />
        ));
        expect(getByTestId("room-name-input")).toHaveAttribute(
            "maxlength",
            "40",
        );
    });

    it("trims and slices the name on join", () => {
        const onJoin = vi.fn();
        const longName = `  ${"x".repeat(50)}  `;
        const { getByRole } = render(() => (
            <RoomLobby
                {...makeProps({ name: longName, isJoined: false, onJoin })}
            />
        ));
        fireEvent.click(getByRole("button", { name: /join/i }));
        flush();
        expect(onJoin).toHaveBeenCalledWith("x".repeat(40));
    });

    it("disables Join for whitespace-only names", () => {
        const { getByRole } = render(() => (
            <RoomLobby {...makeProps({ name: "   ", isJoined: false })} />
        ));
        expect(getByRole("button", { name: /join/i })).toBeDisabled();
    });

    it("shows 3+ PLAYERS for herd", () => {
        const { getAllByText } = render(() => (
            <RoomLobby {...makeProps({ selectedGameType: "herd" })} />
        ));
        expect(getAllByText("3+ PLAYERS").length).toBeGreaterThanOrEqual(1);
    });

    it("shows NO PLAYERS YET instead of CONNECTING for an empty room", () => {
        const { getByText, queryByText } = render(() => (
            <RoomLobby {...makeProps({ players: [] })} />
        ));
        expect(getByText("NO PLAYERS YET")).toBeInTheDocument();
        expect(queryByText("CONNECTING...")).toBeNull();
    });

    it("hides Cancel when not joined and shows it while renaming when joined", () => {
        const unjoined = render(() => (
            <RoomLobby {...makeProps({ name: "Alice", isJoined: false })} />
        ));
        expect(unjoined.queryByTestId("room-cancel-button")).toBeNull();
        unjoined.unmount();

        const joined = render(() => (
            <RoomLobby
                {...makeProps({
                    name: "Alice",
                    isJoined: true,
                    players: [{ id: pid("p1"), name: "Alice" }],
                })}
            />
        ));
        expect(joined.queryByTestId("room-cancel-button")).toBeNull();
        fireEvent.click(joined.getByRole("button", { name: /rename/i }));
        flush();
        expect(joined.getByTestId("room-cancel-button")).toBeInTheDocument();
    });

    it("locks the name input for an already-joined user on mount", () => {
        const { getByTestId, getByRole } = render(() => (
            <RoomLobby
                {...makeProps({
                    name: "Alice",
                    isJoined: true,
                    players: [{ id: pid("p1"), name: "Alice" }],
                })}
            />
        ));
        flush();
        expect(getByTestId("room-name-input")).toBeDisabled();
        expect(getByRole("button", { name: /rename/i })).toBeInTheDocument();
    });
});
