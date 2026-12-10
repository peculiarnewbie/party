import { For, Match, Show, Switch } from "solid-js";
import type { Flip7ActionCardType, Flip7CardView } from "~/game/flip-7/schemas";

export const FLIP_7_ACTION_LABELS = {
    freeze: "FREEZE",
    flip_three: "FLIP THREE",
    second_chance: "SECOND CHANCE",
} as const;

export function Flip7ActionArt(props: {
    action: Flip7ActionCardType;
    class?: string;
}) {
    return (
        <svg
            aria-hidden="true"
            viewBox="0 0 100 100"
            class={props.class ?? "h-16 w-16"}
            fill="none"
            stroke="#1a1a1a"
            stroke-width="3"
            stroke-linecap="round"
            stroke-linejoin="round"
        >
            <Switch>
                <Match when={props.action === "freeze"}>
                    <circle cx="50" cy="50" r="39" fill="#8fb3d9" />
                    <path
                        d="M50 17V83M22 34L78 66M22 66L78 34M39 24L50 34L61 24M39 76L50 66L61 76M23 46L37 43L32 29M68 71L63 57L77 54M23 54L37 57L32 71M68 29L63 43L77 46"
                        stroke="#f7f2de"
                        stroke-width="5"
                    />
                    <path d="M50 40L59 45V55L50 60L41 55V45Z" fill="#f7f2de" />
                </Match>
                <Match when={props.action === "flip_three"}>
                    <rect
                        x="16"
                        y="27"
                        width="38"
                        height="55"
                        rx="4"
                        fill="#e07a2e"
                        transform="rotate(-17 35 55)"
                    />
                    <rect
                        x="45"
                        y="25"
                        width="38"
                        height="55"
                        rx="4"
                        fill="#f5c542"
                        transform="rotate(17 64 53)"
                    />
                    <rect
                        x="30"
                        y="22"
                        width="40"
                        height="58"
                        rx="4"
                        fill="#f7f2de"
                    />
                    <path
                        d="M39 38H61M39 47H61M39 56H61"
                        stroke="#1a3a6e"
                        stroke-width="5"
                    />
                    <path
                        d="M20 18C32 5 60 5 76 16M65 8L77 16L68 23"
                        stroke="#0f766e"
                        stroke-width="5"
                    />
                </Match>
                <Match when={props.action === "second_chance"}>
                    <path
                        d="M50 12L81 23V49C81 69 68 82 50 91C32 82 19 69 19 49V23Z"
                        fill="#0f766e"
                    />
                    <path
                        d="M50 66L34 50C18 33 40 23 50 38C60 23 82 33 66 50Z"
                        fill="#f7f2de"
                    />
                    <path
                        d="M78 63C88 52 88 33 80 23M80 23L91 26M80 23L78 35"
                        stroke="#f5c542"
                        stroke-width="5"
                    />
                </Match>
            </Switch>
        </svg>
    );
}

export const FLIP_7_ACTION_NAMES = {
    freeze: "Freeze",
    flip_three: "Flip Three",
    second_chance: "Second Chance",
} as const;

export type Flip7CardSize = "mini" | "mat" | "compact" | "normal" | "large";

const CARD_SIZE_CLASS: Record<Flip7CardSize, string> = {
    mini: "h-[52px] w-[37px]",
    mat: "h-[52px] w-[37px] sm:h-20 sm:w-14",
    compact: "h-20 w-14",
    normal: "h-28 w-20",
    large: "h-36 w-[103px]",
};

const CARD_LABEL_CLASS: Record<Flip7CardSize, string> = {
    mini: "text-2xl",
    mat: "text-2xl sm:text-3xl",
    compact: "text-3xl",
    normal: "text-5xl",
    large: "text-6xl",
};

const CARD_ART_CLASS: Record<Flip7CardSize, string> = {
    mini: "h-9 w-9",
    mat: "h-9 w-9 sm:h-14 sm:w-14",
    compact: "h-14 w-14",
    normal: "h-20 w-20",
    large: "h-24 w-24",
};

export function Flip7CardFace(props: {
    card: Flip7CardView;
    action?: Flip7ActionCardType;
    compact?: boolean;
    size?: Flip7CardSize;
    index?: number;
    animate?: boolean;
    dealFromY?: string;
    class?: string;
}) {
    const size = (): Flip7CardSize =>
        props.size ?? (props.compact ? "compact" : "normal");
    const action = () => props.action ?? "second_chance";
    const accent = () =>
        props.card.kind === "number"
            ? "#1a3a6e"
            : props.card.kind === "action"
              ? "#0f766e"
              : "#c0261a";
    const caption = () =>
        props.card.kind === "number"
            ? "NUMBER"
            : props.card.kind === "bonus"
              ? "BONUS"
              : props.card.kind === "multiplier"
                ? "DOUBLE"
                : FLIP_7_ACTION_LABELS[action()];
    return (
        <div
            role="img"
            aria-label={
                props.card.kind === "action"
                    ? `${FLIP_7_ACTION_NAMES[action()]} card`
                    : `${caption().toLowerCase()} ${props.card.label}`
            }
            class={`relative shrink-0 overflow-hidden border-2 border-ink bg-cream text-ink shadow-ink-sm ${props.animate === false ? "" : "animate-deal-in"} ${CARD_SIZE_CLASS[size()]} ${props.class ?? ""}`}
            style={{
                "animation-delay": `${Math.min(props.index ?? 0, 6) * 45}ms`,
                "--deal-from-y": props.dealFromY ?? "-18px",
                "--deal-rot": "-8deg",
            }}
        >
            <svg
                aria-hidden="true"
                viewBox="0 0 80 112"
                class="absolute inset-0 h-full w-full"
                fill="none"
            >
                <path
                    d="M5 20V5H20M60 5H75V20M5 92V107H20M60 107H75V92"
                    stroke={accent()}
                    stroke-width="2"
                />
                <Switch>
                    <Match when={props.card.kind === "number"}>
                        <circle cx="40" cy="51" r="25" fill={accent()} />
                        <path
                            d="M40 18V13M40 89V84M9 51H4M76 51H71M18 29L14 25M66 77L62 73M18 73L14 77M66 25L62 29"
                            stroke={accent()}
                            stroke-width="2"
                        />
                        <For
                            each={Array.from({
                                length: Math.min(props.card.value ?? 0, 12),
                            })}
                            keyed={false}
                        >
                            {(_, index) => (
                                <circle
                                    cx={20 + (index % 6) * 8}
                                    cy={94 + Math.floor(index / 6) * 6}
                                    r="2"
                                    fill={accent()}
                                />
                            )}
                        </For>
                    </Match>
                    <Match when={props.card.kind === "bonus"}>
                        <path
                            d="M40 17L48 28L62 25L65 39L76 47L66 58L69 72L55 75L47 86L36 76L22 79L19 65L8 57L18 46L15 32L29 29Z"
                            fill="#f5c542"
                            stroke="#1a1a1a"
                            stroke-width="2"
                        />
                    </Match>
                    <Match when={props.card.kind === "multiplier"}>
                        <rect
                            x="14"
                            y="25"
                            width="40"
                            height="54"
                            rx="3"
                            fill="#e07a2e"
                            stroke="#1a1a1a"
                            stroke-width="2"
                            transform="rotate(-12 34 52)"
                        />
                        <rect
                            x="27"
                            y="24"
                            width="40"
                            height="54"
                            rx="3"
                            fill="#f5c542"
                            stroke="#1a1a1a"
                            stroke-width="2"
                            transform="rotate(12 47 51)"
                        />
                    </Match>
                </Switch>
            </svg>
            <Switch>
                <Match when={props.card.kind === "action"}>
                    <div class="absolute inset-x-1 top-2 flex justify-center">
                        <Flip7ActionArt
                            action={action()}
                            class={CARD_ART_CLASS[size()]}
                        />
                    </div>
                </Match>
                <Match when={props.card.kind !== "action"}>
                    <span
                        class={`absolute inset-x-0 top-[25%] text-center font-bebas leading-none ${CARD_LABEL_CLASS[size()]} ${props.card.kind === "number" ? "text-cream" : "text-ink"}`}
                    >
                        {props.card.label}
                    </span>
                </Match>
            </Switch>
            <Show
                when={
                    props.card.kind !== "action" &&
                    (size() === "mini" ||
                        size() === "mat" ||
                        size() === "compact")
                }
            >
                <span
                    aria-hidden="true"
                    class="absolute left-[2px] top-[1px] bg-cream px-px font-bebas text-[11px] leading-none text-ink"
                >
                    {props.card.label}
                </span>
            </Show>
            <Show
                when={
                    props.card.kind !== "number" &&
                    size() !== "mini" &&
                    size() !== "mat"
                }
            >
                <span
                    class={`absolute inset-x-0 bottom-0.5 text-center font-bebas leading-none tracking-wide ${size() === "mini" ? "text-[6px]" : size() === "compact" ? "text-[7px]" : "text-[9px]"}`}
                >
                    {caption()}
                </span>
            </Show>
        </div>
    );
}
