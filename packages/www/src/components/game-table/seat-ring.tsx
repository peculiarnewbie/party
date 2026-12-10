import { createMemo, For } from "solid-js";
import type { Accessor } from "solid-js";
import type { JSX } from "@solidjs/web";
import { TableSurface } from "~/components/casino/table-surface";

export interface SeatPoint {
    x: number;
    y: number;
}

export function seatPoint(
    index: number,
    count: number,
    radius: { x: number; y: number } = { x: 38, y: 38 },
): SeatPoint {
    const angle = ((90 + (index * 360) / Math.max(count, 1)) * Math.PI) / 180;
    return {
        x: 50 + radius.x * Math.cos(angle),
        y: 50 + radius.y * Math.sin(angle),
    };
}

export function rotateToHero<T extends { id: string }>(
    seats: readonly T[],
    heroId: string | null | undefined,
): T[] {
    const heroIndex = seats.findIndex((seat) => seat.id === heroId);
    if (heroIndex <= 0) return [...seats];
    return [...seats.slice(heroIndex), ...seats.slice(0, heroIndex)];
}

export function SeatRing<T extends { id: string }>(props: {
    seats: readonly T[];
    heroId?: string | null;
    center: JSX.Element;
    overlay?: JSX.Element;
    radius?: { x: number; y: number };
    class?: string;
    seatClass?: string;
    testId?: string;
    children: (
        seat: Accessor<T>,
        point: Accessor<SeatPoint>,
        index: number,
    ) => JSX.Element;
}) {
    const ordered = createMemo(() => rotateToHero(props.seats, props.heroId));
    const count = () => ordered().length;
    return (
        <div
            data-testid={props.testId}
            class={`relative w-full select-none [container-type:size] ${props.class ?? "aspect-square sm:aspect-[16/10]"}`}
            style={{ "--u": "min(1cqw, 1.5cqh)" }}
        >
            <TableSurface />
            <div class="absolute inset-x-[30%] inset-y-[25%] z-10 flex items-center justify-center sm:inset-x-[24%] sm:inset-y-[26%]">
                {props.center}
            </div>
            <For each={ordered()} keyed={(seat) => seat.id}>
                {(seat, index) => {
                    const point = () =>
                        seatPoint(index(), count(), props.radius);
                    return (
                        <div
                            class={`absolute z-20 -translate-x-1/2 -translate-y-1/2 transition-[left,top] duration-500 ${props.seatClass ?? "w-[27cqw] sm:w-[17cqw]"}`}
                            style={{
                                left: `${point().x}%`,
                                top: `${point().y}%`,
                            }}
                        >
                            {props.children(seat, point, index())}
                        </div>
                    );
                }}
            </For>
            <div class="pointer-events-none absolute inset-0 z-30">
                {props.overlay}
            </div>
        </div>
    );
}
