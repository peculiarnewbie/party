import { Schema } from "effect";

export const PUBLIC_LOG_LIMIT = 40;

export interface PublicLogEntry<TEvent> {
    seq: number;
    event: TEvent;
}

export function publicLogSchema<TEvent extends Schema.Top>(
    eventSchema: TEvent,
) {
    return Schema.mutable(
        Schema.Array(
            Schema.Struct({
                seq: Schema.mutableKey(Schema.Number),
                event: Schema.mutableKey(eventSchema),
            }),
        ),
    );
}

export function appendPublicLog<TEvent>(
    log: PublicLogEntry<TEvent>[] | undefined,
    events: readonly TEvent[],
    limit = PUBLIC_LOG_LIMIT,
): PublicLogEntry<TEvent>[] {
    const next = log ? [...log] : [];
    let seq = next.at(-1)?.seq ?? 0;
    for (const event of events) {
        seq += 1;
        next.push({ seq, event });
    }
    return next.length > limit ? next.slice(next.length - limit) : next;
}

export function lastLoggedEvent<TEvent>(
    log: readonly PublicLogEntry<TEvent>[] | undefined,
): TEvent | null {
    return log?.at(-1)?.event ?? null;
}
