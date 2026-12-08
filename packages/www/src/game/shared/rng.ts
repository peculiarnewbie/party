export interface Rng {
    next(): number;
    int(min: number, max: number): number;
    pick<T>(items: readonly T[]): T;
    shuffle<T>(items: readonly T[]): T[];
    rollDie(sides?: number): number;
}

export function createRng(random: () => number = Math.random): Rng {
    const next = (): number => random();

    const int = (min: number, max: number): number => {
        const lo = Math.ceil(min);
        const hi = Math.floor(max);
        if (lo > hi) {
            throw new RangeError(`Invalid int range: [${min}, ${max}]`);
        }
        const raw = lo + Math.floor(next() * (hi - lo + 1));
        return raw > hi ? hi : raw;
    };

    const pick = <T>(items: readonly T[]): T => {
        if (items.length === 0) {
            throw new RangeError("Cannot pick from an empty array");
        }
        const index = Math.min(
            items.length - 1,
            Math.floor(next() * items.length),
        );
        return items[index];
    };

    const shuffle = <T>(items: readonly T[]): T[] => {
        const copy = [...items];
        for (let i = copy.length - 1; i > 0; i--) {
            const j = Math.min(i, Math.floor(next() * (i + 1)));
            const temp = copy[i];
            copy[i] = copy[j];
            copy[j] = temp;
        }
        return copy;
    };

    const rollDie = (sides = 6): number => {
        if (!Number.isInteger(sides) || sides < 1) {
            throw new RangeError(`Invalid die sides: ${sides}`);
        }
        return int(1, sides);
    };

    return { next, int, pick, shuffle, rollDie };
}

export function createSeededRng(seed: number): Rng {
    let state = seed >>> 0;
    const mulberry32 = (): number => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    return createRng(mulberry32);
}
