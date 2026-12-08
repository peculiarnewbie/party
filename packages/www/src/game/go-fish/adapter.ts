import { Schema } from "effect";

import type { Rank } from "~/assets/card-deck/types";
import { rankSchema } from "~/game/shared/card-schemas";
import { defineGame } from "~/game/shared/define-game";
import { emptyDataSchema } from "~/game/shared/wire-schemas";
import {
    initGame,
    processAction,
    removePlayer as removeGoFishPlayer,
} from "./engine";
import { goFishStateSchema, type GoFishPlayerView } from "./schemas";
import { getGoFishTableView, type GoFishTableView } from "./table-view";
import { getPlayerView } from "./views";

const goFishActions = {
    ask: Schema.Struct({
        targetId: Schema.String,
        rank: rankSchema,
    }),
    draw: emptyDataSchema,
};

export const goFishModule = defineGame({
    gameTypes: ["go_fish"],
    prefix: "go_fish",
    stateSchema: goFishStateSchema,
    actions: goFishActions,
    staleGuard: true,
    init: (players, ctx) =>
        initGame([...players], (items) => ctx.rng.shuffle(items)),
    reduce: (state, action, ctx) => {
        const result =
            action.type === "ask"
                ? processAction(state, {
                      type: "ask",
                      askerId: ctx.playerId,
                      targetId: action.data.targetId,
                      rank: action.data.rank,
                  })
                : processAction(state, {
                      type: "draw",
                      playerId: ctx.playerId,
                  });

        if (result.type === "error") {
            return { ok: false, error: result.message };
        }

        if (state.gameOver) {
            return {
                ok: true,
                state,
                gameOver: { winners: state.winner },
            };
        }

        return { ok: true, state };
    },
    publicView: (state): GoFishTableView => getGoFishTableView(state),
    toDisplayGame: (pub) => ({
        type: "go_fish",
        view: pub,
    }),
    playerView: (state, playerId, pub): GoFishPlayerView =>
        getPlayerView(state, playerId, pub),
    onPlayerLeave: (state, playerId) => {
        const result = removeGoFishPlayer(state, playerId);
        if (result?.type === "game_over") {
            return {
                ok: true,
                state,
                gameOver: { winners: result.winners },
            };
        }
        return state;
    },
    onEnd: (state) => state,
    botAction: (view, ctx) => {
        if (view.gameOver || view.currentPlayerId !== ctx.playerId) {
            return null;
        }

        if (view.turnPhase === "go_fish") {
            return { type: "draw", data: {} };
        }

        if (view.turnPhase !== "awaiting_ask" || view.myHand.length === 0) {
            return null;
        }

        const opponents = view.players.filter((p) => p.id !== ctx.playerId);
        if (opponents.length === 0) {
            return null;
        }

        const opponentsWithCards = opponents.filter((p) => p.cardCount > 0);
        const target = ctx.rng.pick(
            opponentsWithCards.length > 0 ? opponentsWithCards : opponents,
        );

        const rankCounts = new Map<Rank, number>();
        let maxCount = 0;
        for (const card of view.myHand) {
            const count = (rankCounts.get(card.rank) ?? 0) + 1;
            rankCounts.set(card.rank, count);
            if (count > maxCount) {
                maxCount = count;
            }
        }

        const preferredRanks: Rank[] = [];
        for (const [rank, count] of rankCounts) {
            if (count === maxCount) {
                preferredRanks.push(rank);
            }
        }
        const rank = ctx.rng.pick(preferredRanks);

        return {
            type: "ask",
            data: { targetId: target.id, rank },
        };
    },
});

export const goFishRegistration = {
    gameTypes: ["go_fish"] as const,
    create: goFishModule.createAdapter,
};
