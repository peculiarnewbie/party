import { createFileRoute } from "@tanstack/solid-router";
import {
    createMemo,
    lazy,
    Loading,
    Match,
    onSettled,
    Show,
    Switch,
    Errored as ErrorBoundary,
} from "solid-js";
import { nanoid } from "nanoid";
import { Dynamic } from "@solidjs/web";
import { RoomRecoveryPanel } from "~/components/room-recovery";
import { RoomLobby } from "~/components/room-lobby";
import type {
    BotDifficulty,
    GameParticipantStatus,
    GameType,
    MessageType,
    RoomStatePayload,
} from "~/game";
import { getClientGameEntry } from "~/room/client-game-registry";
import { createRoomClientPool } from "~/room/room-client-pool";
import { installPartyDevtoolsApi } from "~/room/devtools-api";
import { setCookie } from "~/utils/cookies";
import { isValidRoomId, normalizeRoomId } from "~/utils/room-id";
import { clearRoomSessionToken } from "~/room/room-session-storage";

const PartyDisplay = lazy(() =>
    import("~/components/party-display").then((module) => ({
        default: module.PartyDisplay,
    })),
);

const MultiplayerDevtools = lazy(() =>
    import("~/components/dev/multiplayer-devtools").then((module) => ({
        default: module.MultiplayerDevtools,
    })),
);

const defaultRoomState = (): RoomStatePayload => ({
    players: [],
    hostId: null,
    phase: "lobby",
    selectedGameType: "quiz",
    activeGameType: null,
    gameSessionId: null,
    gameParticipants: [],
});

export const Route = createFileRoute("/room/$roomId/")({
    component: RouteComponent,
    validateSearch: (
        search: Record<string, unknown>,
    ): { view?: "display" | "controller" } => ({
        view:
            search.view === "display" || search.view === "controller"
                ? search.view
                : undefined,
    }),
});

function RouteComponent() {
    const params = Route.useParams();
    const search = Route.useSearch();
    const normalizedRoomId = () => normalizeRoomId(params().roomId);
    return (
        <Show
            when={isValidRoomId(normalizedRoomId())}
            fallback={<InvalidRoomCode />}
        >
            <Show
                when={search().view === "display"}
                fallback={
                    <Show when={normalizedRoomId()} keyed>
                        {(id) => <PlayerRoom roomId={id} />}
                    </Show>
                }
            >
                <ErrorBoundary
                    fallback={(_err, reset) => (
                        <RoomErrorFallback onReset={reset} />
                    )}
                >
                    <Loading
                        fallback={
                            <RoomLoadingFallback label="Loading display…" />
                        }
                    >
                        <PartyDisplay roomId={normalizedRoomId()} />
                    </Loading>
                </ErrorBoundary>
            </Show>
        </Show>
    );
}

function InvalidRoomCode() {
    return (
        <div class="min-h-screen bg-[#ddd5c4] text-[#1a1a1a] font-karla flex items-center justify-center px-6">
            <div class="max-w-md w-full border-2 border-[#1a1a1a] bg-[#c9c0b0] px-6 py-8 shadow-[6px_6px_0_#1a1a1a] text-center">
                <h1 class="font-bebas text-[2.2rem] leading-[.92] tracking-[.06em] mb-3">
                    Invalid room code
                </h1>
                <p class="text-[.95rem] leading-relaxed text-[#5a5040] mb-6">
                    That room code does not look right. Check the link and try
                    again.
                </p>
                <a
                    href="/"
                    class="inline-block font-bebas text-[1rem] tracking-[.14em] bg-[#1a1a1a] text-[#ddd5c4] border-2 border-[#1a1a1a] px-5 py-3 shadow-[3px_3px_0_#9a9080] transition-all duration-[120ms] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[5px_5px_0_#9a9080]"
                >
                    GO HOME
                </a>
            </div>
        </div>
    );
}

function RoomErrorFallback(props: { onReset: () => void }) {
    return (
        <div class="min-h-screen bg-[#ddd5c4] text-[#1a1a1a] font-karla flex items-center justify-center px-6">
            <div class="max-w-md w-full border-2 border-[#1a1a1a] bg-[#c9c0b0] px-6 py-8 shadow-[6px_6px_0_#1a1a1a] text-center">
                <h1 class="font-bebas text-[2.2rem] leading-[.92] tracking-[.06em] mb-3">
                    Something went wrong
                </h1>
                <p class="text-[.95rem] leading-relaxed text-[#5a5040] mb-6">
                    This view could not be loaded. Try again, or reload the page
                    to pick up where you left off.
                </p>
                <div class="flex flex-col gap-3 sm:flex-row sm:justify-center">
                    <button
                        type="button"
                        onClick={() => props.onReset()}
                        class="font-bebas text-[1rem] tracking-[.14em] bg-[#1a1a1a] text-[#ddd5c4] border-2 border-[#1a1a1a] px-5 py-3 shadow-[3px_3px_0_#9a9080] transition-all duration-[120ms] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[5px_5px_0_#9a9080]"
                    >
                        TRY AGAIN
                    </button>
                    <button
                        type="button"
                        onClick={() => window.location.reload()}
                        class="font-bebas text-[1rem] tracking-[.14em] bg-[#ddd5c4] text-[#1a1a1a] border-2 border-[#1a1a1a] px-5 py-3 shadow-[3px_3px_0_#9a9080] transition-all duration-[120ms] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[5px_5px_0_#9a9080]"
                    >
                        RELOAD PAGE
                    </button>
                </div>
            </div>
        </div>
    );
}

function PlayerRoom(props: { roomId: string }) {
    const navigate = Route.useNavigate();
    const params = Route.useParams();
    const search = Route.useSearch();
    const roomId = () => props.roomId;

    onSettled(() => {
        if (roomId() !== params().roomId) {
            window.location.replace(
                `/room/${encodeURIComponent(roomId())}${window.location.search}`,
            );
        }
    });

    const pool = createRoomClientPool({ roomId: roomId() });

    onSettled(() => {
        installPartyDevtoolsApi(pool);
    });

    const client = () => pool.activeClient();
    const playerId = () => client().identity().id;
    const name = () => client().identity().name;
    const roomState = () => client().roomState() ?? defaultRoomState();
    const players = createMemo(() => roomState().players);
    const isHost = createMemo(() => roomState().hostId === playerId());
    const roomPhase = createMemo(() => roomState().phase);
    const selectedGameType = createMemo(() => roomState().selectedGameType);
    const activeGameType = createMemo(() => roomState().activeGameType);
    const gameParticipants = createMemo(() => roomState().gameParticipants);
    const activeGameEntry = createMemo(() =>
        getClientGameEntry(activeGameType()),
    );
    const allowLateJoin = () => activeGameEntry()?.allowLateJoin === true;
    const isInlineLeaveButton = () =>
        activeGameEntry()?.leaveButtonMode === "inline";
    const layout = (): "controller" | "table" =>
        search().view === "controller" ? "controller" : "table";

    const persistName = (nextName: string) => {
        if (client().identity().origin === "browser") {
            setCookie("playerName", nextName);
        }
    };

    const setName = (nextName: string) => {
        client().rename(nextName);
    };

    const send = (
        type: MessageType,
        nextName?: string,
        data?: Record<string, unknown>,
    ) => {
        client().sendRoomMessage(type, data, nextName);
    };

    const join = (nextName: string) => {
        persistName(nextName);
        client().rename(nextName);
        send("join", nextName);
    };
    const leave = () => send("leave");
    const selectGame = (gameType: GameType) =>
        send("select_game", undefined, { gameType });
    const addBot = () => send("add_bot", undefined, {});
    const removeBot = (botId: string) =>
        send("remove_bot", undefined, { botId });
    const setBotDifficulty = (botId: string, difficulty: BotDifficulty) =>
        send("set_bot_difficulty", undefined, { botId, difficulty });
    const startGame = () => send("start");
    const endGame = () => send("end");
    const returnToLobby = () => send("return_to_lobby");
    const leaveGame = () => send("leave_game");
    const resumeRoom = () => send("resume_room");
    const restartRoom = () => send("restart_room");

    const onResetSession = () => {
        clearRoomSessionToken(roomId(), playerId());
        setCookie("playerId", nanoid(10));
        window.location.reload();
    };

    const handleLayoutChange = (nextLayout: "controller" | "table") => {
        void navigate({
            search: {
                ...search(),
                view: nextLayout === "controller" ? "controller" : undefined,
            },
            replace: true,
        });
    };

    const handleGraceChange = (seconds: number | null) =>
        send("set_disconnect_grace", undefined, { seconds });

    const isJoined = () => players().some((player) => player.id === playerId());
    const envelope = () => ({
        playerId: playerId(),
        playerName: name(),
    });
    const myGameParticipant = createMemo(
        () =>
            gameParticipants().find(
                (participant) => participant.playerId === playerId(),
            ) ?? null,
    );
    const myGameStatus = createMemo<GameParticipantStatus | null>(
        () => myGameParticipant()?.status ?? null,
    );
    const activeGameKey = createMemo(
        () => `${roomState().gameSessionId ?? ""}:${activeGameType() ?? ""}`,
    );
    const canAccessCurrentGame = createMemo(
        () =>
            roomPhase() !== "playing" ||
            (myGameParticipant() !== null &&
                myGameStatus() !== "left_game" &&
                myGameStatus() !== "sitting_out") ||
            (allowLateJoin() &&
                isJoined() &&
                myGameStatus() !== "left_game" &&
                myGameStatus() !== "sitting_out"),
    );

    return (
        <>
            <RoomRecoveryPanel
                recovery={roomState().recovery}
                players={players()}
                status={client().status()}
                isHost={isHost()}
                suspended={roomPhase() === "hibernated"}
                onManage={(target, action) =>
                    send("manage_disconnect", undefined, {
                        playerId: target,
                        action,
                    })
                }
                onRetry={() => {
                    client().disconnect();
                    client().connect();
                }}
                onResetSession={onResetSession}
            />
            <fieldset
                disabled={client().status() !== "connected"}
                class="m-0 min-w-0 border-0 p-0"
            >
                <Switch>
                    <Match when={roomPhase() === "lobby"}>
                        <RoomLobby
                            roomId={roomId()}
                            playerId={playerId()}
                            name={name()}
                            setName={setName}
                            players={players()}
                            recovery={roomState().recovery}
                            isHost={isHost()}
                            isJoined={isJoined()}
                            selectedGameType={selectedGameType()}
                            layout={layout()}
                            onLayoutChange={handleLayoutChange}
                            onGraceChange={handleGraceChange}
                            onJoin={join}
                            onLeave={leave}
                            onSelectGame={selectGame}
                            onAddBot={addBot}
                            onRemoveBot={removeBot}
                            onSetBotDifficulty={setBotDifficulty}
                            onStart={startGame}
                        />
                    </Match>
                    <Match
                        when={
                            roomPhase() === "playing" &&
                            allowLateJoin() &&
                            !isJoined()
                        }
                    >
                        <RoomLobby
                            roomId={roomId()}
                            playerId={playerId()}
                            name={name()}
                            setName={setName}
                            players={players()}
                            recovery={roomState().recovery}
                            isHost={false}
                            isJoined={false}
                            selectedGameType={
                                (activeGameType() ??
                                    selectedGameType()) as GameType
                            }
                            layout={layout()}
                            onLayoutChange={handleLayoutChange}
                            onGraceChange={handleGraceChange}
                            onJoin={join}
                            onLeave={leave}
                            onSelectGame={selectGame}
                            onAddBot={addBot}
                            onRemoveBot={removeBot}
                            onSetBotDifficulty={setBotDifficulty}
                            onStart={startGame}
                        />
                    </Match>
                    <Match when={roomPhase() === "hibernated"}>
                        <HibernatedRoomState
                            roomId={roomId()}
                            layout={layout()}
                            canManage={
                                myGameParticipant() !== null &&
                                myGameStatus() !== "left_game" &&
                                myGameStatus() !== "sitting_out"
                            }
                            onResume={resumeRoom}
                            onRestart={restartRoom}
                        />
                    </Match>
                    <Match when={roomPhase() === "playing" && activeGameType()}>
                        {(gameType) => (
                            <Show when={activeGameKey()} keyed>
                                {(_key) => (
                                    <Show
                                        when={canAccessCurrentGame()}
                                        fallback={
                                            <GameSessionState
                                                roomId={roomId()}
                                                layout={layout()}
                                                status={myGameStatus()}
                                            />
                                        }
                                    >
                                        <Show when={activeGameEntry()}>
                                            {(entry) => (
                                                <ErrorBoundary
                                                    fallback={(_err, reset) => (
                                                        <RoomErrorFallback
                                                            onReset={reset}
                                                        />
                                                    )}
                                                >
                                                    <Loading
                                                        fallback={
                                                            <RoomLoadingFallback label="Loading game…" />
                                                        }
                                                    >
                                                        <Dynamic
                                                            component={
                                                                entry()
                                                                    .Component
                                                            }
                                                            roomId={roomId()}
                                                            playerId={playerId()}
                                                            isHost={isHost()}
                                                            layout={layout()}
                                                            gameType={gameType()}
                                                            client={client()}
                                                            envelope={envelope}
                                                            onEndGame={endGame}
                                                            onReturnToLobby={
                                                                returnToLobby
                                                            }
                                                        />
                                                    </Loading>
                                                </ErrorBoundary>
                                            )}
                                        </Show>
                                    </Show>
                                )}
                            </Show>
                        )}
                    </Match>
                </Switch>
                <Show
                    when={
                        roomPhase() === "playing" &&
                        ((myGameParticipant() &&
                            myGameStatus() !== "left_game" &&
                            myGameStatus() !== "sitting_out") ||
                            (allowLateJoin() &&
                                isJoined() &&
                                myGameStatus() !== "left_game" &&
                                myGameStatus() !== "sitting_out"))
                    }
                >
                    <div
                        class={
                            isInlineLeaveButton()
                                ? "paper min-h-[52px] px-3 pb-3"
                                : ""
                        }
                    >
                        <button
                            type="button"
                            onClick={leaveGame}
                            class={`${isInlineLeaveButton() ? "" : "fixed left-3 bottom-3 z-50"} font-bebas text-[.8rem] tracking-[.16em] bg-paper text-tomato border-2 border-ink px-3 pt-1.5 pb-1 shadow-ink-sm transition-all duration-[120ms] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-ink`}
                        >
                            LEAVE GAME
                        </button>
                    </div>
                </Show>
            </fieldset>
            <Show when={import.meta.env.DEV}>
                <MultiplayerDevtools pool={pool} />
            </Show>
        </>
    );
}

function RoomLoadingFallback(props: { label: string }) {
    return (
        <div class="min-h-screen paper text-[#1a1a1a] font-bebas text-3xl tracking-wider flex items-center justify-center animate-pulse-fast">
            {props.label}
        </div>
    );
}

function HibernatedRoomState(props: {
    roomId: string;
    layout?: "controller" | "table";
    canManage: boolean;
    onResume: () => void;
    onRestart: () => void;
}) {
    const href = () =>
        `/room/${encodeURIComponent(props.roomId)}${
            props.layout === "controller"
                ? "?view=controller"
                : typeof window !== "undefined"
                  ? window.location.search
                  : ""
        }`;
    const eyebrow = () =>
        props.canManage ? "ROOM HIBERNATED" : "ROOM SUSPENDED";
    const title = () =>
        props.canManage
            ? "PICK UP WHERE YOU LEFT OFF"
            : "WAITING FOR A RETURNING PLAYER";
    const message = () =>
        props.canManage
            ? "Everyone disconnected, so this game was put into hibernation. You can resume it where it stopped or restart the room from scratch."
            : "This room is hibernated for now. One of the previous participants needs to come back before the game can continue or be restarted.";

    return (
        <div class="min-h-screen bg-[#ddd5c4] text-[#1a1a1a] font-karla flex items-center justify-center px-6">
            <div class="max-w-xl w-full border-2 border-[#1a1a1a] bg-[#c9c0b0] px-6 py-8 shadow-[6px_6px_0_#1a1a1a] text-center">
                <div class="font-bebas text-[.75rem] tracking-[.24em] text-[#c0261a] mb-3">
                    {eyebrow()}
                </div>
                <h1 class="font-bebas text-[2.2rem] leading-[.92] tracking-[.06em] mb-3">
                    {title()}
                </h1>
                <p class="text-[.95rem] leading-relaxed text-[#5a5040] mb-6">
                    {message()}
                </p>
                <div class="font-bebas text-[.7rem] tracking-[.22em] text-[#9a9080] mb-6">
                    ROOM {props.roomId.toUpperCase()} WILL CLEAR ITSELF AFTER 3
                    HOURS
                </div>
                <Show
                    when={props.canManage}
                    fallback={
                        <a
                            href={href()}
                            class="inline-block font-bebas text-[1rem] tracking-[.14em] bg-[#1a1a1a] text-[#ddd5c4] border-2 border-[#1a1a1a] px-5 py-3 shadow-[3px_3px_0_#9a9080] transition-all duration-[120ms] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[5px_5px_0_#9a9080]"
                        >
                            REFRESH
                        </a>
                    }
                >
                    <div class="flex flex-col gap-3 sm:flex-row sm:justify-center">
                        <button
                            type="button"
                            onClick={props.onResume}
                            class="font-bebas text-[1rem] tracking-[.14em] bg-[#1a1a1a] text-[#ddd5c4] border-2 border-[#1a1a1a] px-5 py-3 shadow-[3px_3px_0_#9a9080] transition-all duration-[120ms] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[5px_5px_0_#9a9080]"
                        >
                            RESUME GAME
                        </button>
                        <button
                            type="button"
                            onClick={props.onRestart}
                            class="font-bebas text-[1rem] tracking-[.14em] bg-[#ddd5c4] text-[#1a1a1a] border-2 border-[#1a1a1a] px-5 py-3 shadow-[3px_3px_0_#9a9080] transition-all duration-[120ms] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[5px_5px_0_#9a9080]"
                        >
                            RESTART ROOM
                        </button>
                    </div>
                </Show>
            </div>
        </div>
    );
}

function GameSessionState(props: {
    roomId: string;
    layout?: "controller" | "table";
    status: GameParticipantStatus | null;
}) {
    const href = () =>
        `/room/${encodeURIComponent(props.roomId)}${
            props.layout === "controller"
                ? "?view=controller"
                : typeof window !== "undefined"
                  ? window.location.search
                  : ""
        }`;
    const title = () =>
        props.status === "sitting_out"
            ? "YOUR SEAT IS WAITING FOR THE NEXT GAME"
            : props.status === "left_game"
              ? "YOU LEFT THIS GAME"
              : "THIS GAME STARTED WITHOUT YOU";
    const label = () =>
        props.status === "left_game" ? "SESSION CLOSED" : "SESSION IN PROGRESS";
    const message = () =>
        props.status === "sitting_out"
            ? "Your reconnect time expired, so this game continued without you. You are still in the room and can play the next game."
            : props.status === "left_game"
              ? "You cannot rejoin the current session. Stay in the room for the next game or leave the room entirely."
              : "Wait for the next game to start, or leave the room if you want to join a different one.";

    return (
        <div class="min-h-screen bg-[#ddd5c4] text-[#1a1a1a] font-karla flex items-center justify-center px-6">
            <div class="max-w-md w-full border-2 border-[#1a1a1a] bg-[#c9c0b0] px-6 py-8 shadow-[6px_6px_0_#1a1a1a] text-center">
                <div class="font-bebas text-[.75rem] tracking-[.24em] text-[#c0261a] mb-3">
                    {label()}
                </div>
                <h1 class="font-bebas text-[2.2rem] leading-[.92] tracking-[.06em] mb-3">
                    {title()}
                </h1>
                <p class="text-[.95rem] leading-relaxed text-[#5a5040] mb-6">
                    {message()}
                </p>
                <a
                    href={href()}
                    class="inline-block font-bebas text-[1rem] tracking-[.14em] bg-[#1a1a1a] text-[#ddd5c4] border-2 border-[#1a1a1a] px-5 py-3 shadow-[3px_3px_0_#9a9080] transition-all duration-[120ms] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[5px_5px_0_#9a9080]"
                >
                    STAY IN ROOM
                </a>
            </div>
        </div>
    );
}
