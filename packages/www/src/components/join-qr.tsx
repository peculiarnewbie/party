import { createMemo, For, Show } from "solid-js";
import QRCode from "qrcode";

export function JoinQr(props: { url: string }) {
    const qr = createMemo(() => {
        try {
            return QRCode.create(props.url, { errorCorrectionLevel: "M" });
        } catch {
            return null;
        }
    });
    const rows = createMemo(() => {
        const modules = qr()?.modules;
        if (!modules) return [];
        const { size, data } = modules;
        return Array.from({ length: size }, (_, y) => {
            let path = "";
            for (let x = 0; x < size; x++) {
                if (data[y * size + x]) path += `M${x + 4} ${y + 4}h1v1h-1z`;
            }
            return path;
        });
    });
    return (
        <Show
            when={qr()}
            fallback={
                <div
                    data-testid="join-qr-fallback"
                    class="w-full max-w-72 bg-white px-2 py-4 text-center text-sm break-all"
                >
                    {props.url}
                </div>
            }
        >
            {(code) => (
                <svg
                    role="img"
                    aria-label="Scan to join on your phone"
                    data-testid="join-qr"
                    viewBox={`0 0 ${code().modules.size + 8} ${code().modules.size + 8}`}
                    class="w-full max-w-72 bg-white"
                    shape-rendering="crispEdges"
                >
                    <rect width="100%" height="100%" fill="white" />
                    <For each={rows()}>{(path) => <path d={path} fill="black" />}</For>
                </svg>
            )}
        </Show>
    );
}
