import type { Flip7LogEvent, Flip7State } from "./types";
import type { Rng } from "~/game/shared/rng";

export const FLIP7_DRAW_STAGGER_MS = 750;

export function flip7StepEvents(
    log: Flip7State["log"],
    stepStartSeq: number | undefined,
): Flip7LogEvent[] {
    const start = stepStartSeq ?? 0;
    return (log ?? [])
        .filter((entry) => entry.seq > start)
        .map((entry) => entry.event);
}

export function flip7BotDelayMs(rng: Rng, state: Flip7State): number {
    const events = flip7StepEvents(state.log, state.stepStartSeq);
    const draws = events.filter((event) => event.type === "card_drawn").length;
    if (events.some((event) => event.type === "round_over")) {
        return 5600 + draws * FLIP7_DRAW_STAGGER_MS;
    }
    const dramatic = events.some(
        (event) =>
            event.type === "busted" ||
            event.type === "flip7" ||
            event.type === "action_played" ||
            event.type === "second_chance_used" ||
            event.type === "target_required",
    );
    return (
        1000 +
        draws * FLIP7_DRAW_STAGGER_MS +
        (dramatic ? 1700 : 0) +
        rng.int(0, 500)
    );
}
