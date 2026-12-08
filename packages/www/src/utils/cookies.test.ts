import { describe, expect, it } from "vitest";
import { getCookie, setCookie } from "./cookies";

describe("cookies", () => {
    it("round-trips encoded values", () => {
        setCookie("party-roundtrip", "a b&c");
        expect(getCookie("party-roundtrip")).toBe("a b&c");
    });

    it("returns null instead of throwing on malformed encoding", () => {
        document.cookie = "party-malformed=%E0%A4%A; path=/";
        expect(() => getCookie("party-malformed")).not.toThrow();
        expect(getCookie("party-malformed")).toBeNull();
    });

    it("returns null for a missing cookie", () => {
        expect(getCookie("party-missing-cookie")).toBeNull();
    });
});
