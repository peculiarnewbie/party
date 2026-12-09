import { Schema } from "effect";

import { chooseRankedOption, type BotDifficulty, type BotTuning } from "~/game/shared/bot-profile";
import { defineGame } from "~/game/shared/define-game";
import type { GameAdapterRegistration } from "~/game/shared/game-adapter-types";
import type { Rng } from "~/game/shared/rng";
import type { SixNimmtPlayerView } from "./schemas";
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
    bullheads,
} from "./engine";
import {
    numberCardSchema,
    rowIndexSchema,
    sixNimmtStateSchema,
} from "./schemas";
import { getPlayerView, getTableView } from "./views";

const RESOLVE_STEP_DELAY_MS = 1200;

function rankCardsBySafety(myHand: readonly number[], rows: readonly (readonly number[])[]): number[] {
    const scored = myHand.map((card) => {
        const rowIdx = destination(rows, card);
        if (rowIdx === null) {
            let minPenalty = Number.POSITIVE_INFINITY;
            for (const row of rows) {
                const penalty = rowPenalty(row);
                if (penalty < minPenalty) {
                    minPenalty = penalty;
                }
            }
            return { card, score: 200 + (Number.isFinite(minPenalty) ? minPenalty : 0) + bullheads(card) };
        }
        const row = rows[rowIdx]!;
        const gap = card - (row.at(-1) ?? 0);
        if (row.length >= 5) {
            return { card, score: 1000 + rowPenalty(row) + bullheads(card) };
        }
        return { card, score: gap + row.length * 12 };
    });
    scored.sort((a, b) => a.score - b.score);
    return scored.map((entry) => entry.card);
}

function rankSafeCards(myHand: readonly number[], rows: readonly (readonly number[])[]): number[] {
    const safe = myHand.filter((card) => {
        const rowIdx = destination(rows, card);
        return rowIdx !== null && rows[rowIdx]!.length < 5;
    });
    if (safe.length > 0) {
        return safe.sort((a, b) => {
            const rowA = destination(rows, a)!;
            const rowB = destination(rows, b)!;
            const gapA = a - (rows[rowA]!.at(-1) ?? 0);
            const gapB = b - (rows[rowB]!.at(-1) ?? 0);
            return gapA - gapB;
        });
    }
    return [...myHand].sort((a, b) => bullheads(a) - bullheads(b));
}

function chooseSixNimmtCard(
    view: SixNimmtPlayerView,
    bot: { rng: Rng; difficulty: BotDifficulty; tuning: BotTuning },
): number {
    const { rng, difficulty, tuning } = bot;
    if (difficulty === "easy") {
        return rng.pick(view.myHand);
    }
    const ranked =
        difficulty === "hard"
            ? rankCardsBySafety(view.myHand, view.rows)
            : rankSafeCards(view.myHand, view.rows);
    return chooseRankedOption(ranked, rng, tuning);
}

function chooseSixNimmtRow(
    view: SixNimmtPlayerView,
    bot: { rng: Rng; difficulty: BotDifficulty; tuning: BotTuning },
): number {
    const { rng, difficulty, tuning } = bot;
    if (difficulty === "easy") {
        return rng.int(0, 3);
    }
    const rankedRows = view.rows
        .map((row, index) => ({ index, penalty: rowPenalty(row) }))
        .sort((a, b) => a.penalty - b.penalty)
        .map((entry) => entry.index);
    return chooseRankedOption(rankedRows, rng, tuning);
}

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
        const bot = { rng: ctx.rng, difficulty: ctx.difficulty, tuning: ctx.tuning };
        if (
            view.stage.type === "selecting" &&
            view.selected === null &&
            view.myHand.length > 0
        ) {
            const card = chooseSixNimmtCard(view, bot);
            return {
                type: "lock",
                data: { round: view.round, turn: view.turn, card },
            };
        }

        if (
            view.stage.type === "choosing" &&
            view.stage.playerId === ctx.playerId
        ) {
            const row = chooseSixNimmtRow(view, bot);
            return {
                type: "choose_row",
                data: { round: view.round, turn: view.turn, row },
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
