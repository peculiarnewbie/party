import type { Accessor } from "solid-js";

export interface GameConnection<TView, TOutgoing, TEvent = never> {
    view: Accessor<TView | null>;
    error: Accessor<string | null>;
    clearError: () => void;
    send: (message: TOutgoing) => void;
    subscribe: (handler: (event: TEvent) => void) => () => void;
    dispose?: () => void;
}
