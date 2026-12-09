import { Schema } from "effect";

import type { Rank } from "~/assets/card-deck/types";
import { rankSchema } from "~/game/shared/card-schemas";
import { chooseRankedOption, type BotDifficulty, type BotTuning } from "~/game/shared/bot-profile";
import { defineGame } from "~/game/shared/define-game";
import type { Rng } from "~/game/shared/rng";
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

function chooseGoFishBotAction(
    view: GoFishPlayerView,
    playerId: string,
    bot: { rng: Rng; difficulty: BotDifficulty; tuning: BotTuning },
): { type: "ask"; data: { targetId: string; rank: Rank } } | { type: "draw"; data: Record<string, never> } | null {
    if (view.gameOver || view.currentPlayerId !== playerId) {
        return null;
    }

    if (view.turnPhase === "go_fish") {
        return { type: "draw", data: {} };
    }

    if (view.turnPhase !== "awaiting_ask" || view.myHand.length === 0) {
        return null;
    }

    const { rng, difficulty, tuning } = bot;
    const opponents = view.players.filter((p) => p.id !== playerId);
    if (opponents.length === 0) {
        return null;
    }

    const rankCounts = new Map<Rank, number>();
    for (const card of view.myHand) {
        rankCounts.set(card.rank, (rankCounts.get(card.rank) ?? 0) + 1);
    }
    const heldRanks = [...rankCounts.keys()];
    if (heldRanks.length === 0) {
        return null;
    }

    const opponentsWithCards = opponents.filter((p) => p.cardCount > 0);
    const targetPool = opponentsWithCards.length > 0 ? opponentsWithCards : opponents;

    if (difficulty === "easy") {
        const target = rng.pick(targetPool);
        const rank = rng.pick(heldRanks);
        return { type: "ask", data: { targetId: target.id, rank } };
    }

    if (difficulty === "medium") {
        const rankedRanks = [...heldRanks].sort(
            (a, b) => (rankCounts.get(b) ?? 0) - (rankCounts.get(a) ?? 0),
        );
        const rank = chooseRankedOption(rankedRanks, rng, tuning);
        const rankedTargets = [...targetPool].sort((a, b) => b.cardCount - a.cardCount);
        const target = chooseRankedOption(rankedTargets, rng, tuning);
        return { type: "ask", data: { targetId: target.id, rank } };
    }

    const receiverId =
        view.lastResult?.type === "cards_given" ? view.lastResult.toId : null;
    const giverId = view.lastResult?.type === "cards_given" ? view.lastResult.fromId : null;
    const signalRank = view.lastResult?.type === "cards_given" ? view.lastResult.rank : null;

    const pairs = heldRanks.flatMap((rank) =>
        targetPool.map((target) => {
            let score = (rankCounts.get(rank) ?? 0) * 10 + target.cardCount;
            if (receiverId === target.id && signalRank === rank) {
                score += 5;
            }
            if (giverId === target.id && signalRank === rank) {
                score -= 3;
            }
            return { rank, targetId: target.id, score };
        }),
    );
    pairs.sort((a, b) => b.score - a.score);
    const chosen = chooseRankedOption(pairs, rng, tuning);
    return { type: "ask", data: { targetId: chosen.targetId, rank: chosen.rank } };
}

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
    botAction: (view, ctx) =>
        chooseGoFishBotAction(view, ctx.playerId, {
            rng: ctx.rng,
            difficulty: ctx.difficulty,
            tuning: ctx.tuning,
        }),
});

export const goFishRegistration = {
    gameTypes: ["go_fish"] as const,
    create: goFishModule.createAdapter,
};
