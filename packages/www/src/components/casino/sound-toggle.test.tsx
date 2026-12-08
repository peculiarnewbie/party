import { flush } from "solid-js";
import { render, fireEvent } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";
import { SoundToggle } from "./sound-toggle";
import { muted, setMuted, unlocked } from "./sfx";

class FakeAudioContext {
    state: AudioContextState = "suspended";
    sampleRate = 44100;
    currentTime = 0;
    destination = {} as AudioDestinationNode;
    resume = vi.fn(async () => {
        this.state = "running";
    });

    createBuffer(_channels: number, length: number) {
        return {
            getChannelData: () => new Float32Array(length),
        } as unknown as AudioBuffer;
    }
}

window.AudioContext = FakeAudioContext as unknown as typeof AudioContext;

const tick = async () => {
    await Promise.resolve();
    await Promise.resolve();
};

describe("SoundToggle", () => {
    it("first tap for sound enables sound instead of muting", async () => {
        setMuted(false);
        expect(muted()).toBe(false);
        expect(unlocked()).toBe(false);
        const { getByTestId, getByText } = render(() => <SoundToggle />);
        expect(getByText("Tap for sound")).toBeInTheDocument();

        const button = getByTestId("sound-toggle");
        fireEvent.pointerDown(button);
        fireEvent.click(button);
        flush();
        expect(muted()).toBe(false);

        await tick();
        flush();
        expect(unlocked()).toBe(true);
        expect(getByText("Sound on")).toBeInTheDocument();
    });

    it("toggles mute once unlocked", async () => {
        setMuted(false);
        const { getByTestId, getByText } = render(() => <SoundToggle />);
        const button = getByTestId("sound-toggle");
        fireEvent.pointerDown(button);
        fireEvent.click(button);
        flush();
        await tick();
        flush();
        expect(unlocked()).toBe(true);
        expect(muted()).toBe(true);
        expect(getByText("Sound off")).toBeInTheDocument();

        fireEvent.pointerDown(button);
        fireEvent.click(button);
        flush();
        expect(muted()).toBe(false);
    });
});
