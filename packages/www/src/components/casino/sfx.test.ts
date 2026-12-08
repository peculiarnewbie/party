import { describe, expect, it, vi } from "vitest";
import { listenForAudioUnlock, unlockAudio, unlocked } from "./sfx";

class FakeAudioContext {
    static instances: FakeAudioContext[] = [];
    static rejectNextResume = false;
    state: AudioContextState = "suspended";
    sampleRate = 44100;
    currentTime = 0;
    destination = {} as AudioDestinationNode;
    resume = vi.fn(async () => {
        if (FakeAudioContext.rejectNextResume) {
            FakeAudioContext.rejectNextResume = false;
            throw new Error("blocked");
        }
        this.state = "running";
    });

    constructor() {
        FakeAudioContext.instances.push(this);
    }

    createBuffer(_channels: number, length: number) {
        return {
            getChannelData: () => new Float32Array(length),
        } as unknown as AudioBuffer;
    }
}

const tick = async () => {
    await Promise.resolve();
    await Promise.resolve();
};

describe("sfx unlock", () => {
    it("survives a throwing AudioContext constructor and stays locked", () => {
        const original = window.AudioContext;
        window.AudioContext = class {
            constructor() {
                throw new Error("no audio");
            }
        } as unknown as typeof AudioContext;
        try {
            expect(() => unlockAudio()).not.toThrow();
            expect(unlocked()).toBe(false);
        } finally {
            window.AudioContext = original;
        }
    });

    it("survives a rejected resume() and stays locked", async () => {
        window.AudioContext =
            FakeAudioContext as unknown as typeof AudioContext;
        FakeAudioContext.rejectNextResume = true;
        expect(() => unlockAudio()).not.toThrow();
        await tick();
        expect(unlocked()).toBe(false);
    });

    it("unlocks on resume and re-resumes on later pointerdown after suspend", async () => {
        window.AudioContext =
            FakeAudioContext as unknown as typeof AudioContext;
        listenForAudioUnlock();
        const context = FakeAudioContext.instances.at(-1);
        expect(context).toBeDefined();

        document.dispatchEvent(new Event("pointerdown"));
        await tick();
        expect(context?.state).toBe("running");
        expect(unlocked()).toBe(true);
        const resumesAfterFirst = context?.resume.mock.calls.length ?? 0;
        expect(resumesAfterFirst).toBeGreaterThan(0);

        context!.state = "suspended";
        document.dispatchEvent(new Event("pointerdown"));
        await tick();
        expect(context?.resume.mock.calls.length).toBeGreaterThan(
            resumesAfterFirst,
        );
        expect(context?.state).toBe("running");
    });
});
