import { describe, expect, it } from "vitest";
import { createRng, createSeededRng } from "./rng";

describe("rng", () => {
    it("produces deterministic sequences for the same seed", () => {
        const a = createSeededRng(123456);
        const b = createSeededRng(123456);
        const c = createSeededRng(654321);

        const seqA = Array.from({ length: 20 }, () => a.next());
        const seqB = Array.from({ length: 20 }, () => b.next());
        const seqC = Array.from({ length: 20 }, () => c.next());

        expect(seqA).toEqual(seqB);
        expect(seqA).not.toEqual(seqC);
        for (const value of seqA) {
            expect(value).toBeGreaterThanOrEqual(0);
            expect(value).toBeLessThan(1);
        }
    });

    it("keeps int within inclusive bounds", () => {
        const rng = createSeededRng(42);
        const seen = new Set<number>();
        for (let i = 0; i < 200; i++) {
            const value = rng.int(-2, 3);
            expect(Number.isInteger(value)).toBe(true);
            expect(value).toBeGreaterThanOrEqual(-2);
            expect(value).toBeLessThanOrEqual(3);
            seen.add(value);
        }
        expect(seen).toEqual(new Set([-2, -1, 0, 1, 2, 3]));
        expect(rng.int(7, 7)).toBe(7);
        expect(() => rng.int(5, 2)).toThrow(RangeError);
    });

    it("picks elements from non-empty arrays and throws on empty arrays", () => {
        const rng = createSeededRng(99);
        const items = ["a", "b", "c", "d"] as const;
        const picked = new Set<string>();
        for (let i = 0; i < 100; i++) {
            const item = rng.pick(items);
            expect(items).toContain(item);
            picked.add(item);
        }
        expect(picked.size).toBe(items.length);
        expect(() => rng.pick([])).toThrow(RangeError);
    });

    it("shuffles without mutating the input array", () => {
        const rng1 = createSeededRng(777);
        const rng2 = createSeededRng(777);
        const original = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
        const snapshot = [...original];

        const shuffled1 = rng1.shuffle(original);
        const shuffled2 = rng2.shuffle(original);

        expect(original).toEqual(snapshot);
        expect(shuffled1).toEqual(shuffled2);
        expect(shuffled1).not.toEqual(original);
        expect([...shuffled1].sort((a, b) => a - b)).toEqual(original);
    });

    it("rolls dice within [1, sides] and defaults to 6", () => {
        const rng = createSeededRng(2025);
        const d6 = new Set<number>();
        for (let i = 0; i < 150; i++) {
            const roll = rng.rollDie();
            expect(roll).toBeGreaterThanOrEqual(1);
            expect(roll).toBeLessThanOrEqual(6);
            d6.add(roll);
        }
        expect(d6).toEqual(new Set([1, 2, 3, 4, 5, 6]));

        for (let i = 0; i < 100; i++) {
            const roll = rng.rollDie(20);
            expect(roll).toBeGreaterThanOrEqual(1);
            expect(roll).toBeLessThanOrEqual(20);
        }
        expect(() => rng.rollDie(0)).toThrow(RangeError);
        expect(() => rng.rollDie(2.5)).toThrow(RangeError);
    });

    it("supports custom random functions via createRng", () => {
        const rng = createRng(() => 0.5);
        expect(rng.next()).toBe(0.5);
        expect(rng.int(1, 10)).toBe(6);
        expect(rng.rollDie(6)).toBe(4);
    });
});
