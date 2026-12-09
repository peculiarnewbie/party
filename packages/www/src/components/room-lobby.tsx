import { DisconnectGraceSetting } from "./room-recovery";
import type { PartyLayout } from "./party-layout-controls";
import { Show, For, createSignal, createEffect } from "solid-js";
import type { Component } from "solid-js";
import {
    BOT_DIFFICULTY_LABELS,
    DEFAULT_BOT_DIFFICULTY,
    GAME_RULES,
    getGameStartValidation,
    nextBotDifficulty,
    type BotDifficulty,
    type GameType,
    type Player,
    type RoomRecovery,
} from "~/game";

export const RoomLobby: Component<{
    roomId: string;
    playerId: string | null;
    name: string;
    setName: (name: string) => void;
    players: Player[];
    recovery?: RoomRecovery;
    isHost: boolean;
    isJoined: boolean;
    selectedGameType: GameType;
    layout?: PartyLayout;
    onLayoutChange?: (layout: PartyLayout) => void;
    onGraceChange?: (seconds: RoomRecovery["graceSeconds"]) => void;
    onJoin: (name: string) => void;
    onLeave: () => void;
    onStart: () => void;
    onSelectGame: (gameType: GameType) => void;
    onAddBot?: () => void;
    onRemoveBot?: (botId: string) => void;
    onSetBotDifficulty?: (botId: string, difficulty: BotDifficulty) => void;
}> = (props) => {
    const [isEditing, setIsEditing] = createSignal(false);
    let inputRef: HTMLInputElement | undefined;
    let nameBeforeEdit: string | null = null;

    const normalizedName = () => props.name.trim().slice(0, 40);

    const maxPlayersForGame = () =>
        Math.min(GAME_RULES[props.selectedGameType].maxPlayers ?? 20, 20);
    const canAddBot = () => props.players.length < maxPlayersForGame();

    const startValidation = () => {
        const offline = props.recovery?.offline ?? [];
        if (offline.some((entry) => entry.status === "waiting"))
            return {
                canStart: false,
                reason: "Waiting for disconnected players. Extend their time or continue without them.",
            };
        const connectedHumans = props.players.filter(
            (player) =>
                !player.isBot &&
                !offline.some((entry) => entry.playerId === player.id),
        ).length;
        if (connectedHumans < 1) {
            return {
                canStart: false,
                reason: "Need at least 1 human player to start",
            };
        }
        return getGameStartValidation(
            props.selectedGameType,
            props.players.filter(
                (player) =>
                    player.isBot === true ||
                    !offline.some((entry) => entry.playerId === player.id),
            ).length,
        );
    };
    const gameOptions = Object.entries(GAME_RULES) as [
        GameType,
        (typeof GAME_RULES)[GameType],
    ][];

    createEffect(
        () => props.isJoined,
        (joined, previous) => {
            if (joined) {
                setIsEditing(false);
            } else if (previous === undefined || previous === true) {
                setIsEditing(true);
            }
        },
    );

    createEffect(isEditing, (editing) => {
        if (editing) {
            inputRef?.focus();
        }
    });

    const handleRenameClick = () => {
        nameBeforeEdit = props.name;
        setIsEditing(true);
    };

    const handleSaveName = () => {
        const nextName = normalizedName();
        if (!nextName) return;
        props.setName(nextName);
        props.onJoin(nextName);
        nameBeforeEdit = null;
        if (props.isJoined) setIsEditing(false);
    };

    const handleCancelEdit = () => {
        if (nameBeforeEdit !== null) props.setName(nameBeforeEdit);
        nameBeforeEdit = null;
        setIsEditing(false);
    };

    return (
        <div
            data-testid="room-lobby"
            class="min-h-screen grid grid-cols-[2fr_1fr] bg-[#ddd5c4] font-karla overflow-hidden max-sm:grid-cols-1"
        >
            {/* ── Left: content ── */}
            <div class="pt-12 pr-10 pb-20 pl-12 flex flex-col justify-center min-h-screen relative z-[1] max-sm:px-6 max-sm:py-10">
                <div class="inline-block self-start font-bebas text-[.95rem] tracking-[.18em] bg-[#c0261a] text-[#ddd5c4] px-4 py-1 mb-4">
                    Room Lobby
                </div>

                <div class="mb-1">
                    <div class="font-bebas text-[.7rem] tracking-[.28em] text-[#9a9080] mb-[-4px]">
                        ROOM CODE
                    </div>
                    <h1 class="font-bebas text-[clamp(3rem,5vw,5.5rem)] text-[#1a1a1a] leading-[.9] tracking-[.05em] m-0">
                        {props.roomId.toUpperCase()}
                    </h1>
                </div>

                <div class="h-[3px] bg-[#1a1a1a] mb-6" />

                <div class="mb-6 border-2 border-[#b8ae9e] p-4">
                    <h2 class="font-bebas text-2xl tracking-wider">
                        Party mode
                    </h2>
                    <Show
                        when={
                            props.onLayoutChange &&
                            [
                                "poker",
                                "backwards_poker",
                                "blackjack",
                                "flip_7",
                                "perudo",
                                "six_nimmt",
                                "herd",
                                "fun_facts",
                                "cheese_thief",
                                "cockroach_poker",
                                "skull",
                                "spicy",
                                "yahtzee",
                                "go_fish",
                            ].includes(props.selectedGameType)
                        }
                    >
                        <label class="my-3 flex flex-wrap items-center gap-3">
                            Play on this device
                            <select
                                aria-label="Play on this device"
                                class="border-2 border-ink bg-cream p-2"
                                value={props.layout ?? "table"}
                                onChange={(event) =>
                                    props.onLayoutChange?.(
                                        event.currentTarget.value ===
                                            "controller"
                                            ? "controller"
                                            : "table",
                                    )
                                }
                            >
                                <option value="table">Full table</option>
                                <option value="controller">
                                    Party mode phone controls
                                </option>
                            </select>
                        </label>
                    </Show>
                    <a
                        href={`/room/${encodeURIComponent(props.roomId)}?view=display`}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="font-bebas text-xl tracking-wider underline"
                    >
                        Open Party screen
                    </a>
                    <p class="mt-1 text-sm">
                        Playing in the same room? Put the table on a TV or
                        laptop, then scan the QR code for private cards, dice,
                        and answers on your phones.
                    </p>
                </div>

                <Show when={props.isHost && props.onGraceChange}>
                    <details class="mb-6 border-2 border-line p-4">
                        <summary class="cursor-pointer font-bebas text-xl tracking-wider">
                            Disconnected player settings
                        </summary>
                        <DisconnectGraceSetting
                            graceSeconds={props.recovery?.graceSeconds}
                            onChange={(seconds) =>
                                props.onGraceChange?.(seconds)
                            }
                        />
                    </details>
                </Show>

                {/* Name input */}
                <div class="flex gap-2 mb-6">
                    <input
                        data-testid="room-name-input"
                        ref={inputRef}
                        type="text"
                        maxlength={40}
                        placeholder="YOUR NAME"
                        value={props.name}
                        onInput={(e) =>
                            props.setName(
                                e.currentTarget.value.slice(0, 40),
                            )
                        }
                        disabled={!isEditing()}
                        onKeyDown={(e) => {
                            if (e.key === "Enter" && normalizedName()) {
                                handleSaveName();
                            }
                        }}
                        class="flex-1 min-w-0 bg-[#c9c0b0] border-2 border-[#b8ae9e] px-4 py-[.85rem] font-bebas text-[1.25rem] tracking-[.1em] text-[#1a1a1a] outline-none transition-[border-color] duration-150 focus:border-[#1a1a1a] placeholder:text-[#9a9080] disabled:opacity-50"
                    />
                    <Show
                        when={props.isJoined}
                        fallback={
                            <button
                                data-testid="room-join-button"
                                onClick={() => {
                                    const nextName = normalizedName();
                                    if (!nextName) return;
                                    props.setName(nextName);
                                    props.onJoin(nextName);
                                }}
                                disabled={!normalizedName()}
                                class="font-bebas text-[1.1rem] tracking-[.1em] bg-[#1a3a6e] text-[#ddd5c4] border-2 border-[#1a1a1a] px-6 py-3 cursor-pointer whitespace-nowrap shadow-[3px_3px_0_#1a1a1a] transition-all duration-[120ms] disabled:opacity-40 disabled:cursor-default disabled:shadow-none enabled:hover:-translate-x-0.5 enabled:hover:-translate-y-0.5 enabled:hover:shadow-[5px_5px_0_#1a1a1a]"
                            >
                                Join →
                            </button>
                        }
                    >
                        <Show
                            when={isEditing()}
                            fallback={
                                <button
                                    data-testid="room-rename-button"
                                    onClick={handleRenameClick}
                                    class="font-bebas text-[1.1rem] tracking-[.1em] bg-[#c9c0b0] text-[#1a1a1a] border-2 border-[#b8ae9e] px-6 py-3 cursor-pointer whitespace-nowrap shadow-[3px_3px_0_#9a9080] transition-all duration-[120ms] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[5px_5px_0_#9a9080]"
                                >
                                    Rename
                                </button>
                            }
                        >
                            <button
                                data-testid="room-save-name-button"
                                onClick={handleSaveName}
                                disabled={!normalizedName()}
                                class="font-bebas text-[1.1rem] tracking-[.1em] bg-[#1a3a6e] text-[#ddd5c4] border-2 border-[#1a1a1a] px-6 py-3 cursor-pointer whitespace-nowrap shadow-[3px_3px_0_#1a1a1a] transition-all duration-[120ms] disabled:opacity-40 disabled:cursor-default disabled:shadow-none enabled:hover:-translate-x-0.5 enabled:hover:-translate-y-0.5 enabled:hover:shadow-[5px_5px_0_#1a1a1a]"
                            >
                                Save
                            </button>
                        </Show>
                    </Show>
                </div>

                {/* Players */}
                <div class="mb-8">
                    <div class="flex items-center justify-between gap-3 mb-3">
                        <div class="flex items-baseline gap-3">
                            <span class="font-bebas text-[.7rem] tracking-[.28em] text-[#9a9080]">
                                PLAYERS ({props.players.length})
                            </span>
                            <Show when={props.isHost}>
                                <span class="font-bebas text-[.7rem] tracking-[.18em] text-[#c0261a]">
                                    YOU ARE HOST
                                </span>
                            </Show>
                        </div>
                        <Show when={props.isHost && props.onAddBot}>
                            <button
                                type="button"
                                data-testid="room-add-bot-button"
                                disabled={!canAddBot()}
                                onClick={() => props.onAddBot?.()}
                                class="font-bebas text-[.85rem] tracking-[.14em] bg-[#c9c0b0] text-[#1a1a1a] border-2 border-[#1a1a1a] px-3 py-1 cursor-pointer shadow-[2px_2px_0_#1a1a1a] transition-all duration-[120ms] disabled:opacity-40 disabled:cursor-default disabled:shadow-none enabled:hover:-translate-x-0.5 enabled:hover:-translate-y-0.5 enabled:hover:shadow-[4px_4px_0_#1a1a1a]"
                            >
                                + ADD BOT
                            </button>
                        </Show>
                    </div>
                    <div>
                        <For each={props.players}>
                            {(p) => (
                                <div class="flex items-center gap-3 py-[.6rem] border-b border-[#b8ae9e] last:border-b-0">
                                    <span
                                        class={`w-8 h-8 flex-shrink-0 flex items-center justify-center font-bebas text-[1rem] ${
                                            p.id === props.playerId
                                                ? "bg-[#1a3a6e] text-[#ddd5c4]"
                                                : "bg-[#c9c0b0] text-[#1a1a1a]"
                                        }`}
                                    >
                                        {p.name.charAt(0).toUpperCase()}
                                    </span>
                                    <span class="font-karla text-[#1a1a1a] flex-1">
                                        {p.name}
                                    </span>
                                    <Show when={p.isBot}>
                                        <span class="font-bebas text-[.68rem] tracking-[.16em] px-1.5 py-0.5 border border-[#1a1a1a] bg-[#ddd5c4] text-[#5a5040]">
                                            BOT
                                        </span>
                                        <Show
                                            when={
                                                props.isHost &&
                                                props.onSetBotDifficulty
                                            }
                                            fallback={
                                                <span
                                                    data-testid={`room-bot-difficulty-${p.id}`}
                                                    class="font-bebas text-[.68rem] tracking-[.16em] px-1.5 py-0.5 border border-[#1a1a1a] bg-[#f7f2de] text-[#1a3a6e]"
                                                >
                                                    {
                                                        BOT_DIFFICULTY_LABELS[
                                                            p.botDifficulty ??
                                                                DEFAULT_BOT_DIFFICULTY
                                                        ]
                                                    }
                                                </span>
                                            }
                                        >
                                            <button
                                                type="button"
                                                data-testid={`room-bot-difficulty-${p.id}`}
                                                onClick={() =>
                                                    props.onSetBotDifficulty?.(
                                                        p.id,
                                                        nextBotDifficulty(
                                                            p.botDifficulty,
                                                        ),
                                                    )
                                                }
                                                class="font-bebas text-[.68rem] tracking-[.16em] px-2 py-0.5 border border-[#1a1a1a] bg-[#f7f2de] text-[#1a3a6e] cursor-pointer transition-colors duration-[120ms] hover:bg-[#1a3a6e] hover:text-[#f7f2de]"
                                                title="Cycle bot difficulty"
                                            >
                                                {
                                                    BOT_DIFFICULTY_LABELS[
                                                        p.botDifficulty ??
                                                            DEFAULT_BOT_DIFFICULTY
                                                    ]
                                                }
                                            </button>
                                        </Show>
                                    </Show>
                                    <Show
                                        when={
                                            p.isBot &&
                                            props.isHost &&
                                            props.onRemoveBot
                                        }
                                    >
                                        <button
                                            type="button"
                                            data-testid={`room-remove-bot-${p.id}`}
                                            onClick={() =>
                                                props.onRemoveBot?.(p.id)
                                            }
                                            class="font-bebas text-[.72rem] tracking-[.14em] text-[#c0261a] border border-[#c0261a] px-2 py-0.5 cursor-pointer transition-colors duration-[120ms] hover:bg-[#c0261a] hover:text-[#ddd5c4]"
                                        >
                                            REMOVE
                                        </button>
                                    </Show>
                                    <Show when={p.id === props.playerId}>
                                        <span class="font-bebas text-[.7rem] tracking-[.15em] text-[#9a9080]">
                                            YOU
                                        </span>
                                    </Show>
                                </div>
                            )}
                        </For>
                        <Show when={props.players.length === 0}>
                            <div class="py-4 font-bebas text-[.85rem] tracking-[.12em] text-[#b8ae9e]">
                                NO PLAYERS YET
                            </div>
                        </Show>
                    </div>
                </div>

                <div class="mb-8">
                    <div class="flex items-baseline gap-3 mb-3">
                        <span class="font-bebas text-[.7rem] tracking-[.28em] text-[#9a9080]">
                            GAME SELECT
                        </span>
                        <Show when={!props.isHost}>
                            <span class="font-bebas text-[.7rem] tracking-[.18em] text-[#1a3a6e]">
                                HOST DECIDES
                            </span>
                        </Show>
                    </div>
                    <div class="grid grid-cols-2 gap-3 xl:grid-cols-4 max-sm:grid-cols-1">
                        <For each={gameOptions}>
                            {([gameType, config]) => {
                                const isSelected = () =>
                                    props.selectedGameType === gameType;
                                const maxLabel =
                                    config.maxPlayers === null
                                        ? `${config.minPlayers}+ PLAYERS`
                                        : `${config.minPlayers}-${config.maxPlayers} PLAYERS`;

                                return (
                                    <button
                                        type="button"
                                        data-testid={`room-game-option-${gameType}`}
                                        disabled={!props.isHost}
                                        onClick={() =>
                                            props.onSelectGame(gameType)
                                        }
                                        class={`text-left border-2 px-4 py-4 transition-all duration-[120ms] ${
                                            isSelected()
                                                ? "border-[#1a1a1a] bg-[#1a3a6e] text-[#ddd5c4] shadow-[4px_4px_0_#1a1a1a]"
                                                : "border-[#b8ae9e] bg-[#c9c0b0] text-[#1a1a1a]"
                                        } ${props.isHost ? "cursor-pointer hover:-translate-x-0.5 hover:-translate-y-0.5" : "cursor-default opacity-90"}`}
                                    >
                                        <div class="font-bebas text-[1.1rem] tracking-[.09em]">
                                            {config.label}
                                        </div>
                                        <div
                                            class={`font-bebas text-[.68rem] tracking-[.18em] mt-1 ${
                                                isSelected()
                                                    ? "text-[#ddd5c4]/70"
                                                    : "text-[#5a5040]"
                                            }`}
                                        >
                                            {maxLabel}
                                        </div>
                                    </button>
                                );
                            }}
                        </For>
                    </div>
                    <div class="mt-3 font-bebas text-[.75rem] tracking-[.18em] text-[#9a9080]">
                        SELECTED:{" "}
                        {GAME_RULES[props.selectedGameType].label.toUpperCase()}
                    </div>
                </div>

                {/* Actions */}
                <div class="flex gap-3 flex-wrap">
                    <Show when={props.isJoined && isEditing()}>
                        <button
                            data-testid="room-cancel-button"
                            onClick={handleCancelEdit}
                            class="font-bebas text-[1.1rem] tracking-[.1em] bg-[#c9c0b0] text-[#5a5040] border-2 border-[#b8ae9e] px-6 py-3 cursor-pointer transition-all duration-[120ms] hover:bg-[#bfb5a4] hover:border-[#5a5040] hover:text-[#1a1a1a]"
                        >
                            Cancel
                        </button>
                    </Show>
                    <Show when={props.isJoined}>
                        <button
                            data-testid="room-leave-button"
                            onClick={() => {
                                props.onLeave();
                            }}
                            class="font-bebas text-[1.1rem] tracking-[.1em] bg-[#c9c0b0] text-[#5a5040] border-2 border-[#b8ae9e] px-6 py-3 cursor-pointer transition-all duration-[120ms] hover:bg-[#bfb5a4] hover:border-[#5a5040] hover:text-[#1a1a1a]"
                        >
                            Leave
                        </button>
                    </Show>
                    <Show when={props.isHost}>
                        <button
                            data-testid="room-start-button"
                            onClick={props.onStart}
                            disabled={!startValidation().canStart}
                            class="flex-1 font-bebas text-[1.25rem] tracking-[.12em] bg-[#1a1a1a] text-[#ddd5c4] border-2 border-[#1a1a1a] py-[.85rem] cursor-pointer shadow-[3px_3px_0_#9a9080] transition-all duration-[120ms] disabled:opacity-40 disabled:cursor-default disabled:shadow-none enabled:hover:-translate-x-0.5 enabled:hover:-translate-y-0.5 enabled:hover:shadow-[5px_5px_0_#9a9080]"
                        >
                            + Start {GAME_RULES[props.selectedGameType].label}
                        </button>
                    </Show>
                </div>

                <Show when={props.isHost && !startValidation().canStart}>
                    <div class="mt-3 font-bebas text-[.75rem] tracking-[.18em] text-[#b8ae9e]">
                        {startValidation().reason?.toUpperCase()}
                    </div>
                </Show>
            </div>

            {/* ── Right: navy slab ── */}
            <div
                class="bg-[#1a3a6e] relative overflow-hidden max-sm:hidden"
                style={{
                    "clip-path": "polygon(22% 0, 100% 0, 100% 100%, 0% 100%)",
                }}
            >
                {/* Concentric rings */}
                <div
                    class="absolute rounded-full border-2 border-white/[.07]"
                    style={{
                        width: "320px",
                        height: "320px",
                        top: "50%",
                        left: "50%",
                        transform: "translate(-50%,-50%)",
                    }}
                />
                <div
                    class="absolute rounded-full border-2 border-white/[.07]"
                    style={{
                        width: "200px",
                        height: "200px",
                        top: "50%",
                        left: "50%",
                        transform: "translate(-50%,-50%)",
                    }}
                />
                <div
                    class="absolute rounded-full border-2 border-white/[.07]"
                    style={{
                        width: "80px",
                        height: "80px",
                        top: "50%",
                        left: "50%",
                        transform: "translate(-50%,-50%)",
                    }}
                />

                {/* Room code invite */}
                <div
                    class="absolute top-[13%] left-1/2 text-center"
                    style={{
                        transform: "translateX(-50%)",
                        animation: "bob1 4s ease-in-out infinite",
                    }}
                >
                    <div class="font-bebas text-[.6rem] tracking-[.25em] text-[#ddd5c4] opacity-45 mb-1">
                        SHARE THIS CODE
                    </div>
                    <div class="font-bebas text-[2.4rem] tracking-[.1em] text-[#ddd5c4] leading-none">
                        {props.roomId.toUpperCase()}
                    </div>
                </div>

                {/* Player count badge */}
                <div
                    class="absolute top-[44%] left-1/2"
                    style={{
                        transform: "translateX(-50%)",
                        animation: "bob2 5.5s ease-in-out 1s infinite",
                    }}
                >
                    <div class="bg-[#c0261a] px-5 py-2 font-bebas text-[1.6rem] tracking-[.06em] text-[#ddd5c4] shadow-[4px_4px_0_rgba(0,0,0,.35)] whitespace-nowrap">
                        {props.players.length}{" "}
                        <span class="text-[#ddd5c4] opacity-70 text-[1rem]">
                            {props.players.length === 1 ? "PLAYER" : "PLAYERS"}
                        </span>
                    </div>
                </div>

                {/* Token accents */}
                <div
                    style={{
                        position: "absolute",
                        bottom: "20%",
                        left: "22%",
                        opacity: ".3",
                        animation: "bob3 5s ease-in-out .5s infinite",
                    }}
                >
                    <svg width="42" height="42" viewBox="0 0 36 36" fill="none">
                        <circle cx="18" cy="18" r="16" fill="#ddd5c4" />
                        <circle
                            cx="18"
                            cy="18"
                            r="11"
                            fill="none"
                            stroke="white"
                            stroke-width="1.5"
                            stroke-opacity=".3"
                        />
                        <circle
                            cx="18"
                            cy="18"
                            r="4"
                            fill="white"
                            fill-opacity=".5"
                        />
                    </svg>
                </div>
                <div
                    style={{
                        position: "absolute",
                        top: "68%",
                        right: "10%",
                        opacity: ".22",
                        animation: "bob1 6s ease-in-out 2s infinite",
                    }}
                >
                    <svg width="26" height="26" viewBox="0 0 36 36" fill="none">
                        <circle cx="18" cy="18" r="16" fill="#c0261a" />
                        <circle
                            cx="18"
                            cy="18"
                            r="4"
                            fill="white"
                            fill-opacity=".5"
                        />
                    </svg>
                </div>
                <div
                    style={{
                        position: "absolute",
                        top: "28%",
                        right: "14%",
                        opacity: ".18",
                        animation: "bob2 7s ease-in-out .8s infinite",
                    }}
                >
                    <svg width="20" height="20" viewBox="0 0 36 36" fill="none">
                        <circle cx="18" cy="18" r="16" fill="#ddd5c4" />
                        <circle
                            cx="18"
                            cy="18"
                            r="4"
                            fill="white"
                            fill-opacity=".5"
                        />
                    </svg>
                </div>
            </div>
        </div>
    );
};
