import { Schema } from "effect";

import type { SchemaType } from "~/effect/schema-types";
import type { Rng } from "./rng";

export const botDifficulties = ["easy", "medium", "hard"] as const;
export type BotDifficulty = (typeof botDifficulties)[number];

export const DEFAULT_BOT_DIFFICULTY: BotDifficulty = "medium";

export const BOT_DIFFICULTY_LABELS: Record<BotDifficulty, string> = {
    easy: "EASY",
    medium: "MED",
    hard: "HARD",
};

export const botDifficultySchema = Schema.Literals(botDifficulties);

export const botTuningSchema = Schema.Struct({
    mistakeRate: Schema.Number,
    aggression: Schema.Number,
    bluffRate: Schema.Number,
    thinkDelayScale: Schema.Number,
});

export type BotTuning = SchemaType<typeof botTuningSchema>;

export interface BotProfile {
    difficulty: BotDifficulty;
    tuning: BotTuning;
}

export const BOT_DIFFICULTY_PROFILES: Record<BotDifficulty, BotTuning> = {
    easy: {
        mistakeRate: 0.45,
        aggression: 0.3,
        bluffRate: 0.2,
        thinkDelayScale: 1.15,
    },
    medium: {
        mistakeRate: 0.18,
        aggression: 0.5,
        bluffRate: 0.4,
        thinkDelayScale: 1.0,
    },
    hard: {
        mistakeRate: 0.03,
        aggression: 0.65,
        bluffRate: 0.55,
        thinkDelayScale: 0.85,
    },
};

function clamp(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) return min;
    return Math.min(max, Math.max(min, value));
}

export function resolveBotProfile(
    difficulty?: BotDifficulty,
    overrides?: Partial<BotTuning>,
): BotProfile {
    const resolvedDifficulty = difficulty ?? DEFAULT_BOT_DIFFICULTY;
    const base = BOT_DIFFICULTY_PROFILES[resolvedDifficulty];
    if (!overrides) {
        return {
            difficulty: resolvedDifficulty,
            tuning: { ...base },
        };
    }
    return {
        difficulty: resolvedDifficulty,
        tuning: {
            mistakeRate: clamp(overrides.mistakeRate ?? base.mistakeRate, 0, 1),
            aggression: clamp(overrides.aggression ?? base.aggression, 0, 1),
            bluffRate: clamp(overrides.bluffRate ?? base.bluffRate, 0, 1),
            thinkDelayScale: clamp(
                overrides.thinkDelayScale ?? base.thinkDelayScale,
                0.25,
                2,
            ),
        },
    };
}

export function nextBotDifficulty(current?: BotDifficulty): BotDifficulty {
    const index = botDifficulties.indexOf(current ?? DEFAULT_BOT_DIFFICULTY);
    return botDifficulties[(index + 1) % botDifficulties.length];
}

export function shouldMakeMistake(
    rng: Rng,
    tuning: BotTuning,
    scale = 1,
): boolean {
    const rate = clamp(tuning.mistakeRate * scale, 0, 1);
    return rng.next() < rate;
}

export function chooseRankedOption<T>(
    rankedBestFirst: readonly T[],
    rng: Rng,
    tuning: BotTuning,
): T {
    if (rankedBestFirst.length === 0) {
        throw new Error("chooseRankedOption requires at least one option");
    }
    if (rankedBestFirst.length === 1 || !shouldMakeMistake(rng, tuning)) {
        return rankedBestFirst[0];
    }
    const maxSuboptimalIndex = Math.max(
        1,
        Math.min(
            rankedBestFirst.length - 1,
            Math.ceil(rankedBestFirst.length * Math.max(0.35, tuning.mistakeRate * 2)),
        ),
    );
    return rankedBestFirst[rng.int(1, maxSuboptimalIndex)];
}
