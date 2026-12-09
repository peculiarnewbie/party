import { describe, expect, it } from "vitest";
import {
    BOT_DIFFICULTY_PROFILES,
    chooseRankedOption,
    DEFAULT_BOT_DIFFICULTY,
    nextBotDifficulty,
    resolveBotProfile,
    shouldMakeMistake,
} from "./bot-profile";
import { createSeededRng } from "./rng";

describe("bot-profile", () => {
    it("resolves default medium profile and clamps overrides", () => {
        const defaultProfile = resolveBotProfile();
        expect(defaultProfile.difficulty).toBe(DEFAULT_BOT_DIFFICULTY);
        expect(defaultProfile.tuning).toEqual(BOT_DIFFICULTY_PROFILES.medium);

        const custom = resolveBotProfile("hard", {
            mistakeRate: -5,
            aggression: 2,
            bluffRate: 0.7,
            thinkDelayScale: 5,
        });
        expect(custom.difficulty).toBe("hard");
        expect(custom.tuning).toEqual({
            mistakeRate: 0,
            aggression: 1,
            bluffRate: 0.7,
            thinkDelayScale: 2,
        });
    });

    it("cycles difficulties easy -> medium -> hard -> easy", () => {
        expect(nextBotDifficulty("easy")).toBe("medium");
        expect(nextBotDifficulty("medium")).toBe("hard");
        expect(nextBotDifficulty("hard")).toBe("easy");
        expect(nextBotDifficulty(undefined)).toBe("hard");
    });

    it("selects top-ranked options much more often on hard than easy", () => {
        const options = ["best", "second", "third", "fourth", "worst"] as const;
        let hardBest = 0;
        let easyBest = 0;
        const hardRng = createSeededRng(42);
        const easyRng = createSeededRng(42);
        const hardTuning = resolveBotProfile("hard").tuning;
        const easyTuning = resolveBotProfile("easy").tuning;

        for (let i = 0; i < 200; i += 1) {
            if (chooseRankedOption(options, hardRng, hardTuning) === "best") {
                hardBest += 1;
            }
            if (chooseRankedOption(options, easyRng, easyTuning) === "best") {
                easyBest += 1;
            }
        }

        expect(hardBest).toBeGreaterThan(180);
        expect(easyBest).toBeLessThan(140);
        expect(shouldMakeMistake(createSeededRng(1), { ...hardTuning, mistakeRate: 0 })).toBe(false);
    });
});
