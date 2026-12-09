import { Schema } from "effect";

import {
    chooseRankedOption,
    type BotTuning,
} from "~/game/shared/bot-profile";
import { defineGame } from "~/game/shared/define-game";
import type { GameAdapterRegistration } from "~/game/shared/game-adapter-types";
import type { Rng } from "~/game/shared/rng";
import { emptyDataSchema } from "~/game/shared/wire-schemas";
import {
    checkRoundComplete,
    collectRoundWinners,
    createRound,
    getCurrentRound,
    initGame as initRpsGame,
    resolveThrow,
    shuffle,
    validateNextRound,
    validateThrow,
    winsNeeded,
} from "./mechanics";
import {
    rpsBestOfSchema,
    rpsChoiceSchema,
    rpsChoices,
    rpsStateSchema,
    type RpsChoice,
    type RpsGameOverPayload,
    type RpsResult,
} from "./schemas";
import { getPlayerView } from "./views";
import type { RpsPlayerView } from "./views";

const COUNTER: Record<RpsChoice, RpsChoice> = {
    rock: "paper",
    paper: "scissors",
    scissors: "rock",
};

function hashId(id: string): number {
    let sum = 0;
    for (let i = 0; i < id.length; i++) sum += id.charCodeAt(i);
    return sum;
}

function botThrow(
    view: RpsPlayerView,
    rng: Rng,
    difficulty: string,
    tuning: BotTuning,
): RpsChoice {
    const throws = view.myMatch?.throws ?? [];
    const isP1 = view.myMatch?.player1.id === view.myId;
    const lastOwn = throws.length
        ? (isP1
              ? throws[throws.length - 1].player1Choice
              : throws[throws.length - 1].player2Choice)
        : null;
    const lastOpp = throws.length
        ? (isP1
              ? throws[throws.length - 1].player2Choice
              : throws[throws.length - 1].player1Choice)
        : null;
    if (difficulty === "easy") {
        const favoured = rpsChoices[hashId(view.myId) % rpsChoices.length];
        if (lastOwn !== null && rng.next() < 0.55) return lastOwn;
        if (rng.next() < 0.65) return favoured;
        return rng.pick(rpsChoices);
    }
    if (difficulty === "medium") {
        if (lastOpp !== null && rng.next() < 0.45) {
            return COUNTER[lastOpp];
        }
        if (lastOwn !== null && rng.next() < 0.2) return lastOwn;
        return rng.pick(rpsChoices);
    }
    if (throws.length === 0) return rng.pick(rpsChoices);
    const counts = new Map<string, number>();
    for (const item of throws) {
        const opp = isP1 ? item.player2Choice : item.player1Choice;
        counts.set(opp, (counts.get(opp) ?? 0) + 1);
    }
    const sorted = [...rpsChoices].sort((a, b) => {
        const diff = (counts.get(b) ?? 0) - (counts.get(a) ?? 0);
        return diff !== 0 ? diff : rpsChoices.indexOf(a) - rpsChoices.indexOf(b);
    });
    const ranked = sorted.map((choice) => COUNTER[choice]);
    return chooseRankedOption(ranked, rng, tuning);
}

export const rpsModule = defineGame({
    gameTypes: ["rps"],
    prefix: "rps",
    stateSchema: rpsStateSchema,
    actions: {
        throw: Schema.Struct({
            choice: rpsChoiceSchema,
        }),
        next_round: emptyDataSchema,
        set_best_of: Schema.Struct({
            bestOf: rpsBestOfSchema,
        }),
    },
    init: (players, ctx) => initRpsGame(players, 3, ctx.rng.next),
    reduce: (state, action, ctx) => {
        if (action.type === "throw") {
            const next = structuredClone(state);
            const validation = validateThrow(next, ctx.playerId);
            if (!validation.ok) {
                return { ok: false, error: validation.error.type };
            }

            const { match, position } = validation;
            if (position === "p1") {
                match.player1Choice = action.data.choice;
                match.player1HasThrown = true;
            } else {
                match.player2Choice = action.data.choice;
                match.player2HasThrown = true;
            }

            let gameOver: RpsGameOverPayload | undefined;
            if (match.player1Choice !== null && match.player2Choice !== null) {
                const p1Choice = match.player1Choice;
                const p2Choice = match.player2Choice;
                const result = resolveThrow(p1Choice, p2Choice);
                const winnerId =
                    result === "p1"
                        ? match.player1Id
                        : result === "p2"
                          ? match.player2Id
                          : null;

                match.throws.push({
                    player1Choice: p1Choice,
                    player2Choice: p2Choice,
                    winnerId,
                });
                if (result === "p1") match.player1Wins++;
                if (result === "p2") match.player2Wins++;

                match.player1Choice = null;
                match.player2Choice = null;
                match.player1HasThrown = false;
                match.player2HasThrown = false;

                const needed = winsNeeded(next.bestOf);
                if (
                    match.player1Wins >= needed ||
                    match.player2Wins >= needed
                ) {
                    match.winnerId =
                        match.player1Wins >= needed
                            ? match.player1Id
                            : match.player2Id;
                    match.status = "complete";

                    const round = getCurrentRound(next);
                    if (round && checkRoundComplete(next)) {
                        const winnerIds = collectRoundWinners(round);
                        if (winnerIds.length <= 1) {
                            next.phase = "tournament_over";
                            next.winnerId = winnerIds[0] ?? null;
                            gameOver = { winnerId: next.winnerId };
                        } else {
                            next.phase = "round_results";
                        }
                    }
                }
            }

            return gameOver
                ? { ok: true, state: next, gameOver }
                : { ok: true, state: next };
        }

        if (action.type === "next_round") {
            if (!ctx.isHost) {
                return { ok: false, error: "host_only" };
            }

            const validation = validateNextRound(state);
            if (!validation.ok) {
                return { ok: false, error: validation.error.type };
            }

            const next = structuredClone(state);
            const round = getCurrentRound(next);
            if (!round) {
                return { ok: false, error: "no_current_round" };
            }

            const winnerIds = collectRoundWinners(round);
            if (winnerIds.length <= 1) {
                next.phase = "tournament_over";
                next.winnerId = winnerIds[0] ?? null;
                return {
                    ok: true,
                    state: next,
                    gameOver: { winnerId: next.winnerId },
                };
            }

            for (const player of next.players) {
                player.eliminated = !winnerIds.includes(player.id);
            }

            const nextRoundNumber = next.currentRound + 1;
            const shuffled = shuffle(winnerIds, ctx.rng.next);
            next.rounds.push(createRound(shuffled, nextRoundNumber));
            next.currentRound = nextRoundNumber;
            next.phase = "throwing";

            const effects: RpsResult[] = [
                { type: "round_advanced", roundNumber: nextRoundNumber },
            ];
            return { ok: true, state: next, effects };
        }

        if (!ctx.isHost) {
            return { ok: false, error: "host_only" };
        }

        if (state.phase === "tournament_over") {
            return { ok: false, error: "tournament_over" };
        }

        const round = getCurrentRound(state);
        const roundInProgress =
            round?.matches.some(
                (match) =>
                    match.throws.length > 0 ||
                    match.player1Wins > 0 ||
                    match.player2Wins > 0 ||
                    match.player1HasThrown === true ||
                    match.player2HasThrown === true ||
                    match.player1Choice !== null ||
                    match.player2Choice !== null,
            ) ?? false;
        if (roundInProgress) {
            return { ok: false, error: "best_of_locked" };
        }

        const next = structuredClone(state);
        next.bestOf = action.data.bestOf;
        const effects: RpsResult[] = [
            { type: "best_of_changed", bestOf: action.data.bestOf },
        ];
        return { ok: true, state: next, effects };
    },
    playerView: (state, playerId) => getPlayerView(state, playerId),
    onPlayerLeave: (state, playerId) => {
        const player = state.players.find((p) => p.id === playerId);
        if (!player || player.eliminated) {
            return state;
        }

        const next = structuredClone(state);
        const leaving = next.players.find((p) => p.id === playerId)!;
        leaving.eliminated = true;

        const round = getCurrentRound(next);
        if (round) {
            for (const match of round.matches) {
                if (match.status !== "active") continue;
                if (
                    match.player1Id === playerId ||
                    match.player2Id === playerId
                ) {
                    match.winnerId =
                        match.player1Id === playerId
                            ? match.player2Id
                            : match.player1Id;
                    match.status = "complete";
                    match.player1Choice = null;
                    match.player2Choice = null;
                    match.player1HasThrown = false;
                    match.player2HasThrown = false;
                    break;
                }
            }
            if (next.phase === "throwing" && checkRoundComplete(next)) {
                next.phase = "round_results";
            }
        }

        const active = next.players.filter((p) => !p.eliminated);
        if (active.length <= 1 && next.phase !== "tournament_over") {
            next.phase = "tournament_over";
            next.winnerId = active[0]?.id ?? null;
            return {
                ok: true,
                state: next,
                gameOver: { winnerId: next.winnerId },
            };
        }

        return { ok: true, state: next };
    },
    onEnd: (state) => {
        const next = structuredClone(state);
        next.phase = "tournament_over";
        return {
            ok: true,
            state: next,
            gameOver: { winnerId: next.winnerId },
        };
    },
    botAction: (view, ctx) => {
        if (view.needsToThrow) {
            return {
                type: "throw",
                data: { choice: botThrow(view, ctx.rng, ctx.difficulty, ctx.tuning) },
            };
        }
        if (view.phase === "round_results" && ctx.isHost) {
            return {
                type: "next_round",
                data: {},
            };
        }
        return null;
    },
});

export const rpsRegistration: GameAdapterRegistration = {
    gameTypes: ["rps"],
    create: rpsModule.createAdapter,
};
