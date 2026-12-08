import { Schema } from "effect";

import { defineGame } from "~/game/shared/define-game";
import type { GameAdapterRegistration } from "~/game/shared/game-adapter-types";
import {
    advance,
    chooseRow,
    destination,
    finishGame,
    initGame,
    lockCard,
    nextRound,
    removePlayer,
    rowPenalty,
    shuffledDeck,
} from "./engine";
import {
    numberCardSchema,
    rowIndexSchema,
    sixNimmtStateSchema,
} from "./schemas";
import { getPlayerView, getTableView } from "./views";

const RESOLVE_STEP_DELAY_MS = 1200;

export const sixNimmtModule = defineGame({
    gameTypes: ["six_nimmt"],
    prefix: "six_nimmt",
    stateSchema: sixNimmtStateSchema,
    actions: {
        lock: Schema.Struct({
            round: Schema.Int,
            turn: Schema.Int,
            card: numberCardSchema,
        }),
        choose_row: Schema.Struct({
            round: Schema.Int,
            turn: Schema.Int,
            row: rowIndexSchema,
        }),
        next_round: Schema.Struct({
            round: Schema.Int,
        }),
    },
    init: (players, ctx) => initGame(players, shuffledDeck(ctx.rng.next)),
    reduce: (state, action, ctx) => {
        if (
            action.data.round !== state.round ||
            ("turn" in action.data && action.data.turn !== state.turn)
        ) {
            return { ok: false, error: "The turn has changed. Choose again." };
        }
        if (
            !state.players.some(
                (player) => player.id === ctx.playerId && player.active,
            )
        ) {
            return { ok: false, error: "You are not playing this game." };
        }
        if (action.type === "next_round" && !ctx.isHost) {
            return { ok: false, error: "Only the host can deal the next hand." };
        }
        const result =
            action.type === "lock"
                ? lockCard(state, ctx.playerId, action.data.card)
                : action.type === "choose_row"
                  ? chooseRow(state, ctx.playerId, action.data.row)
                  : nextRound(state, shuffledDeck(ctx.rng.next));
        if (result.error !== undefined) {
            return { ok: false, error: result.error };
        }
        return { ok: true, state: result.state };
    },
    publicView: (state) => getTableView(state),
    toDisplayGame: (pub) => ({ type: "six_nimmt", view: pub }),
    playerView: (state, playerId, pub) => getPlayerView(state, playerId, pub),
    onPlayerLeave: (state, playerId) => removePlayer(state, playerId),
    onEnd: (state) => finishGame(state),
    nextTickDelayMs: (state) =>
        state.stage.type === "resolving" ? RESOLVE_STEP_DELAY_MS : null,
    onTick: (state) => advance(state),
    botAction: (view, ctx) => {
        if (
            view.stage.type === "selecting" &&
            view.selected === null &&
            view.myHand.length > 0
        ) {
            let bestCard: number | null = null;
            let bestGap = Number.POSITIVE_INFINITY;
            for (const card of view.myHand) {
                const rowIdx = destination(view.rows, card);
                if (rowIdx !== null) {
                    const row = view.rows[rowIdx]!;
                    if (row.length < 5) {
                        const gap = card - (row.at(-1) ?? 0);
                        if (gap < bestGap) {
                            bestGap = gap;
                            bestCard = card;
                        }
                    }
                }
            }
            const card =
                bestCard ??
                (ctx.rng.next() < 0.7
                    ? view.myHand[0]!
                    : ctx.rng.pick(view.myHand));
            return {
                type: "lock",
                data: { round: view.round, turn: view.turn, card },
            };
        }

        if (
            view.stage.type === "choosing" &&
            view.stage.playerId === ctx.playerId
        ) {
            let bestRow = 0;
            let bestPenalty = Number.POSITIVE_INFINITY;
            for (let i = 0; i < view.rows.length; i++) {
                const penalty = rowPenalty(view.rows[i]!);
                if (penalty < bestPenalty) {
                    bestPenalty = penalty;
                    bestRow = i;
                }
            }
            return {
                type: "choose_row",
                data: { round: view.round, turn: view.turn, row: bestRow },
            };
        }

        if (view.stage.type === "round_over" && ctx.isHost) {
            return {
                type: "next_round",
                data: { round: view.round },
            };
        }

        return null;
    },
});

export const sixNimmtRegistration: GameAdapterRegistration = {
    gameTypes: ["six_nimmt"],
    create: sixNimmtModule.createAdapter,
};
