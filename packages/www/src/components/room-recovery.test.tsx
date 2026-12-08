import { createSignal, flush } from "solid-js";
import { render, fireEvent } from "@solidjs/testing-library";
import { describe, it, expect, vi } from "vitest";
import { RoomRecoveryPanel } from "./room-recovery";
import { createRoomRecovery } from "~/game";
import type { PlayerId, RoomRecovery } from "~/game";

describe("RoomRecoveryPanel", () => {
    it("stays absent for a connected host, appears on disconnect, and disappears on recovery", () => {
        const [recovery, setRecovery] =
            createSignal<RoomRecovery>(createRoomRecovery());
        const onManage = vi.fn();
        const { queryByTestId, getByTestId, getByRole, getByText } = render(
            () => (
                <RoomRecoveryPanel
                    recovery={recovery()}
                    players={[{ id: "p2", name: "Bob" }]}
                    status="connected"
                    isHost
                    onManage={onManage}
                />
            ),
        );
        expect(queryByTestId("room-recovery")).toBeNull();
        setRecovery({
            ...createRoomRecovery(),
            offline: [
                {
                    playerId: "p2" as PlayerId,
                    since: Date.now(),
                    deadline: null,
                    status: "waiting",
                },
            ],
        });
        flush();
        expect(getByTestId("room-recovery")).toHaveTextContent(
            "1 player disconnected",
        );
        fireEvent.click(getByText("1 player disconnected"));
        fireEvent.click(getByRole("button", { name: "Add 30 seconds" }));
        expect(onManage).toHaveBeenCalledWith("p2", "extend");
        setRecovery(createRoomRecovery());
        flush();
        expect(queryByTestId("room-recovery")).toBeNull();
    });

    it("only runs the 1s ticker while a waiting player has a deadline", () => {
        const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
        const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval");
        const [recovery, setRecovery] =
            createSignal<RoomRecovery>(createRoomRecovery());
        try {
            render(() => (
                <RoomRecoveryPanel
                    recovery={recovery()}
                    players={[{ id: "p2", name: "Bob" }]}
                    status="connected"
                    isHost
                />
            ));
            flush();
            expect(setIntervalSpy).not.toHaveBeenCalled();

            setRecovery({
                ...createRoomRecovery(),
                offline: [
                    {
                        playerId: "p2" as PlayerId,
                        since: Date.now(),
                        deadline: null,
                        status: "waiting",
                    },
                ],
            });
            flush();
            expect(setIntervalSpy).not.toHaveBeenCalled();

            setRecovery({
                ...createRoomRecovery(),
                offline: [
                    {
                        playerId: "p2" as PlayerId,
                        since: Date.now(),
                        deadline: Date.now() + 30_000,
                        status: "waiting",
                    },
                ],
            });
            flush();
            expect(setIntervalSpy).toHaveBeenCalledWith(
                expect.any(Function),
                1000,
            );
            const callsWithDeadline = setIntervalSpy.mock.calls.length;

            setRecovery({
                ...createRoomRecovery(),
                offline: [
                    {
                        playerId: "p2" as PlayerId,
                        since: Date.now(),
                        deadline: Date.now() + 30_000,
                        status: "waiting",
                    },
                ],
            });
            flush();
            expect(setIntervalSpy.mock.calls.length).toBe(callsWithDeadline);

            setRecovery(createRoomRecovery());
            flush();
            expect(clearIntervalSpy).toHaveBeenCalled();
        } finally {
            setIntervalSpy.mockRestore();
            clearIntervalSpy.mockRestore();
        }
    });

    it("offers joining as a new player when the session expired", () => {
        const onRetry = vi.fn();
        const onResetSession = vi.fn();
        const { getByRole, queryByRole } = render(() => (
            <RoomRecoveryPanel
                players={[]}
                status="session_expired"
                onRetry={onRetry}
                onResetSession={onResetSession}
            />
        ));
        expect(getByRole("status")).toHaveTextContent(
            "This browser could not recover your seat.",
        );
        fireEvent.click(getByRole("button", { name: "Join as new player" }));
        expect(onResetSession).toHaveBeenCalledOnce();
        fireEvent.click(getByRole("button", { name: "Retry connection" }));
        expect(onRetry).toHaveBeenCalledOnce();
        expect(
            queryByRole("button", { name: "Join as new player" }),
        ).not.toBeNull();
    });

    it("hides the new-player action outside session_expired or without a handler", () => {
        const { queryByRole } = render(() => (
            <RoomRecoveryPanel
                players={[]}
                status="reconnecting"
                onResetSession={vi.fn()}
            />
        ));
        expect(
            queryByRole("button", { name: "Join as new player" }),
        ).toBeNull();
    });

    it("keeps retry available when this device loses its connection", () => {
        const onRetry = vi.fn();
        const { getByRole } = render(() => (
            <RoomRecoveryPanel
                players={[]}
                status="reconnecting"
                onRetry={onRetry}
            />
        ));
        expect(getByRole("status")).toHaveTextContent(
            "Reconnecting to your room",
        );
        fireEvent.click(getByRole("button", { name: "Retry connection" }));
        expect(onRetry).toHaveBeenCalledOnce();
    });
});
