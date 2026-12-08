import { Schema } from "effect";

import { defineGame } from "~/game/shared/define-game";
import { emptyDataSchema } from "~/game/shared/wire-schemas";
import {
    endGameByHost,
    initGame,
    processAction,
    removePlayer as removeFlip7Player,
} from "./engine";
import { flip7StateSchema } from "./schemas";
import { getFlip7TableView } from "./table-view";
import type { Flip7Action } from "./types";
import { getPlayerView, type Flip7PlayerView } from "./views";

function chooseFlip7Target(view: Flip7PlayerView): string | null {
    if (view.validTargetIds.length === 0) {
        return null;
    }

    const validSet = new Set(view.validTargetIds);
    const validPlayers = view.players.filter((player) =>
        validSet.has(player.id),
    );
    if (validPlayers.length === 0) {
        return view.validTargetIds[0] ?? null;
    }

    const opponents = validPlayers.filter((player) => player.id !== view.myId);
    const pool = opponents.length > 0 ? opponents : validPlayers;
    const card = view.targetChoice?.card;

    if (card === "second_chance") {
        pool.sort(
            (a, b) =>
                a.totalScore + a.roundScore - (b.totalScore + b.roundScore),
        );
        return pool[0]?.id ?? view.validTargetIds[0] ?? null;
    }

    pool.sort(
        (a, b) =>
            b.totalScore + b.roundScore - (a.totalScore + a.roundScore),
    );
    return pool[0]?.id ?? view.validTargetIds[0] ?? null;
}

export const flip7Module = defineGame({
    gameTypes: ["flip_7"],
    prefix: "flip_7",
    stateSchema: flip7StateSchema,
    actions: {
        hit: emptyDataSchema,
        stay: emptyDataSchema,
        choose_target: Schema.Struct({
            targetId: Schema.mutableKey(Schema.String),
        }),
        next_round: emptyDataSchema,
    },
    staleGuard: true,
    init(players, ctx) {
        if (ctx.hostId === null) {
            throw new Error("Cannot init flip_7: hostId is null");
        }
        return initGame(
            players.map((player) => ({ id: player.id, name: player.name })),
            ctx.hostId,
            { rng: ctx.rng },
        );
    },
    reduce(state, action, ctx) {
        if (ctx.isHost && state.hostId !== ctx.playerId) {
            state.hostId = ctx.playerId;
        }

        const engineAction: Flip7Action =
            action.type === "hit"
                ? { type: "hit", playerId: ctx.playerId }
                : action.type === "stay"
                  ? { type: "stay", playerId: ctx.playerId }
                  : action.type === "choose_target"
                    ? {
                          type: "choose_target",
                          playerId: ctx.playerId,
                          targetId: action.data.targetId,
                      }
                    : { type: "next_round", playerId: ctx.playerId };

        const result = processAction(state, engineAction, ctx.rng);
        if (result.type === "error") {
            return { ok: false, error: result.message };
        }

        return {
            ok: true,
            state,
            effects: [result],
            gameOver:
                result.type === "game_over"
                    ? {
                          winners: result.winners,
                          endedByHost: result.endedByHost,
                      }
                    : undefined,
        };
    },
    publicView: (state) => getFlip7TableView(state),
    toDisplayGame: (pub) => ({ type: "flip_7", view: pub }),
    playerView: (state, playerId, pub) => getPlayerView(state, playerId, pub),
    onPlayerLeave(state, playerId, ctx) {
        if (ctx.hostId && ctx.hostId !== playerId) {
            state.hostId = ctx.hostId;
        }
        const result = removeFlip7Player(state, playerId, ctx.rng);
        return {
            ok: true,
            state,
            gameOver:
                result?.type === "game_over"
                    ? {
                          winners: result.winners,
                          endedByHost: result.endedByHost,
                      }
                    : undefined,
        };
    },
    onEnd(state) {
        const result = endGameByHost(state);
        return {
            ok: true,
            state,
            gameOver:
                result.type === "game_over"
                    ? {
                          winners: result.winners,
                          endedByHost: result.endedByHost,
                      }
                    : undefined,
        };
    },
    botAction(view, ctx) {
        if (view.phase === "awaiting_target" && view.requiresMyTargetChoice) {
            const targetId = chooseFlip7Target(view);
            if (!targetId) return null;
            return { type: "choose_target", data: { targetId } };
        }

        if (view.phase === "turn" && (view.canHit || view.canStay)) {
            if (!view.canStay) {
                return { type: "hit", data: {} };
            }

            const me = view.players.find((player) => player.id === view.myId);
            if (!me) {
                return { type: "hit", data: {} };
            }

            const reachesTarget =
                me.roundScore > 0 &&
                me.totalScore + me.roundScore >= view.targetScore;
            const shouldStay =
                reachesTarget ||
                (!me.hasSecondChance &&
                    (me.uniqueNumberCount >= 4 || me.roundScore >= 26));

            return shouldStay
                ? { type: "stay", data: {} }
                : { type: "hit", data: {} };
        }

        if (view.phase === "round_over" && ctx.isHost) {
            return { type: "next_round", data: {} };
        }

        return null;
    },
});

export const flip7Registration = {
    gameTypes: ["flip_7"] as const,
    create: flip7Module.createAdapter,
};
