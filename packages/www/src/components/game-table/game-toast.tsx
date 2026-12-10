import { createEffect, createSignal, onCleanup, Show } from "solid-js";

export function GameToast(props: {
    message: string | null;
    onDismiss?: () => void;
    timeoutMs?: number;
    testId?: string;
}) {
    const [visible, setVisible] = createSignal<string | null>(null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    createEffect(
        () => props.message,
        (message) => {
            clearTimeout(timer);
            setVisible(message);
            if (!message) return;
            timer = setTimeout(() => {
                setVisible(null);
                props.onDismiss?.();
            }, props.timeoutMs ?? 3500);
        },
    );
    onCleanup(() => clearTimeout(timer));
    return (
        <div class="pointer-events-none fixed inset-x-0 top-16 z-[60] flex justify-center px-4">
            <Show when={visible()} keyed>
                {(message) => (
                    <p
                        data-testid={props.testId}
                        role="alert"
                        class="pointer-events-auto max-w-md animate-stamp-in border-2 border-ink bg-cream px-4 py-2 text-center font-semibold text-tomato shadow-ink [--stamp-rot:0deg]"
                        onClick={() => {
                            clearTimeout(timer);
                            setVisible(null);
                            props.onDismiss?.();
                        }}
                    >
                        {message}
                    </p>
                )}
            </Show>
        </div>
    );
}
