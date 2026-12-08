import { render } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { JoinQr } from "./join-qr";

describe("JoinQr", () => {
    it("renders a QR code for a normal URL", () => {
        const { getByTestId, queryByTestId } = render(() => (
            <JoinQr url="https://example.com/room/abc123" />
        ));
        expect(getByTestId("join-qr")).toBeInTheDocument();
        expect(queryByTestId("join-qr-fallback")).toBeNull();
    });

    it("falls back to the URL text for an empty URL instead of throwing", () => {
        const { getByTestId, queryByTestId } = render(() => <JoinQr url="" />);
        expect(getByTestId("join-qr-fallback")).toBeInTheDocument();
        expect(queryByTestId("join-qr")).toBeNull();
    });

    it("falls back instead of throwing for an oversized URL", () => {
        const url = `https://example.com/${"x".repeat(10000)}`;
        const { getByTestId, queryByTestId } = render(() => <JoinQr url={url} />);
        expect(getByTestId("join-qr-fallback").textContent).toContain("example.com");
        expect(queryByTestId("join-qr")).toBeNull();
    });
});
