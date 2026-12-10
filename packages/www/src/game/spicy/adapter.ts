import { Schema } from "effect";

import {
    chooseRankedOption,
    type BotDifficulty,
    type BotTuning,
} from "~/game/shared/bot-profile";
import { defineGame } from "~/game/shared/define-game";
import { appendPublicLog } from "~/game/shared/public-log";
import { emptyDataSchema } from "~/game/shared/wire-schemas";
import {
    endGameByHost,
    initGame,
    processAction,
    removePlayer,
} from "./engine";
import {
    CHALLENGE_TRAITS,
    SPICE_TYPES,
    spicyStateSchema,
    type SpicyCard,
} from "./schemas";
import { getSpicyTableView } from "./table-view";
import { getPlayerViewFromTable } from "./views";

const spiceTypeSchema = Schema.Literals(SPICE_TYPES);
const challengeTraitSchema = Schema.Literals(CHALLENGE_TRAITS);
const declaredNumberSchema = Schema.Number.check(
    Schema.isInt(),
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(10),
);

function findHonestPlay(
    hand: readonly SpicyCard[],
    allowedNumbers: readonly number[],
    allowedSpices: readonly (typeof SPICE_TYPES)[number][],
) {
    for (const card of hand) {
        if (
            card.kind === "standard" &&
            allowedNumbers.includes(card.number) &&
            allowedSpices.includes(card.spice)
        ) {
            return {
                cardId: card.id,
                declaredNumber: card.number,
                declaredSpice: card.spice,
            };
        }
    }
    return null;
}

function pickBluffCard(
    hand: readonly SpicyCard[],
    allowedNumbers: readonly number[],
    allowedSpices: readonly (typeof SPICE_TYPES)[number][],
    pick: <T>(items: readonly T[]) => T,
) {
    const partial = hand.filter(
        (card) =>
            card.kind === "wild_number" ||
            card.kind === "wild_spice" ||
            allowedNumbers.includes(card.number) ||
            allowedSpices.includes(card.spice),
    );
    return partial.length > 0 ? pick(partial) : pick(hand);
}

function suspicionForStackTop(stackTop: {
    declaredNumber: number;
    stackSize: number;
}): number {
    let suspicion = ((stackTop.declaredNumber - 1) / 9) * 0.4;
    if (stackTop.stackSize >= 3) suspicion += 0.2;
    if (stackTop.stackSize >= 5) suspicion += 0.15;
    if (stackTop.declaredNumber >= 9) suspicion += 0.1;
    return suspicion;
}

function bestChallengeTrait(stackTop: {
    declaredNumber: number;
    stackSize: number;
}): "number" | "spice" {
    const numberScore = stackTop.declaredNumber / 10 + (stackTop.stackSize > 2 ? 0.1 : 0);
    const spiceScore = 0.3 + (stackTop.stackSize > 3 ? 0.2 : 0);
    return numberScore >= spiceScore ? "number" : "spice";
}

function findHardHonestPlay(
    hand: readonly SpicyCard[],
    allowedNumbers: readonly number[],
    allowedSpices: readonly (typeof SPICE_TYPES)[number][],
) {
    const standard = findHonestPlay(hand, allowedNumbers, allowedSpices);
    if (standard) return standard;
    const wildNumber = hand.find((card) => card.kind === "wild_number");
    if (wildNumber && allowedNumbers.length > 0 && allowedSpices.length > 0) {
        return {
            cardId: wildNumber.id,
            declaredNumber: allowedNumbers[0]!,
            declaredSpice: allowedSpices[0]!,
        };
    }
    const wildSpice = hand.find((card) => card.kind === "wild_spice");
    if (wildSpice && allowedNumbers.length > 0 && allowedSpices.length > 0) {
        return {
            cardId: wildSpice.id,
            declaredNumber: allowedNumbers[0]!,
            declaredSpice: allowedSpices[0]!,
        };
    }
    return null;
}

function pickPlausibleBluff(
    hand: readonly SpicyCard[],
    allowedNumbers: readonly number[],
    allowedSpices: readonly (typeof SPICE_TYPES)[number][],
    pick: <T>(items: readonly T[]) => T,
) {
    const partial = hand.filter(
        (card) =>
            card.kind === "wild_number" ||
            card.kind === "wild_spice" ||
            allowedNumbers.includes(card.number) ||
            allowedSpices.includes(card.spice),
    );
    const pool = partial.length > 0 ? partial : hand;
    const card = pick(pool);
    const declaredNumber =
        card.kind === "standard" &&
        allowedNumbers.includes(card.number)
            ? card.number
            : allowedNumbers[0]!;
    const declaredSpice =
        card.kind === "standard" &&
        allowedSpices.includes(card.spice)
            ? card.spice
            : allowedSpices[0]!;
    return { cardId: card.id, declaredNumber, declaredSpice };
}

export const spicyModule = defineGame({
    gameTypes: ["spicy"],
    prefix: "spicy",
    stateSchema: spicyStateSchema,
    actions: {
        play_card: Schema.Struct({
            cardId: Schema.mutableKey(Schema.String),
            declaredNumber: Schema.mutableKey(declaredNumberSchema),
            declaredSpice: Schema.mutableKey(spiceTypeSchema),
        }),
        pass: emptyDataSchema,
        challenge: Schema.Struct({
            trait: Schema.mutableKey(challengeTraitSchema),
        }),
        confirm_last_card: emptyDataSchema,
    },
    init(players, ctx) {
        return initGame(
            players.map((player) => ({ id: player.id, name: player.name })),
            { shuffleFn: (items) => ctx.rng.shuffle(items) },
        );
    },
    reduce(state, action, ctx) {
        const engineAction =
            action.type === "play_card"
                ? {
                      type: "play_card" as const,
                      playerId: ctx.playerId,
                      cardId: action.data.cardId,
                      declaredNumber: action.data.declaredNumber,
                      declaredSpice: action.data.declaredSpice,
                  }
                : action.type === "pass"
                  ? {
                        type: "pass" as const,
                        playerId: ctx.playerId,
                    }
                  : action.type === "challenge"
                    ? {
                          type: "challenge" as const,
                          playerId: ctx.playerId,
                          trait: action.data.trait,
                      }
                    : {
                          type: "confirm_last_card" as const,
                          playerId: ctx.playerId,
                      };

        const result = processAction(state, engineAction);
        if (result.type === "error") {
            return { ok: false, error: result.message };
        }

        const lastPublicResult =
            result.events.find(
                (event) => event.type === "challenge_resolved",
            ) ??
            result.events.at(-1) ??
            null;
        state.lastPublicResult = lastPublicResult;
        state.log = appendPublicLog(state.log, result.events);

        return { ok: true, state };
    },
    publicView: (state) => getSpicyTableView(state),
    toDisplayGame: (pub) => ({ type: "spicy", view: pub }),
    playerView: (state, playerId, pub) =>
        getPlayerViewFromTable(state, playerId, pub),
    onPlayerLeave(state, playerId) {
        const result = removePlayer(state, playerId);
        state.lastPublicResult = result;
        if (result) state.log = appendPublicLog(state.log, [result]);
        return state;
    },
    onEnd(state) {
        const result = endGameByHost(state);
        state.lastPublicResult = result;
        state.log = appendPublicLog(state.log, [result]);
        return state;
    },
    botThinkDelayMs: (rng, state) => {
        const last = state.log?.at(-1)?.event;
        switch (last?.type) {
            case "challenge_resolved":
                return 3600 + rng.int(0, 600);
            case "trophy_awarded":
            case "worlds_end_revealed":
                return 4000 + rng.int(0, 500);
            case "card_played":
                return last.lastCard
                    ? 2600 + rng.int(0, 900)
                    : 2300 + rng.int(0, 900);
            case "last_card_confirmed":
                return 1200 + rng.int(0, 500);
            default:
                return 1700 + rng.int(0, 700);
        }
    },
    botAction(view, ctx) {
        if (view.phase === "game_over") {
            return null;
        }
        const { difficulty, tuning, rng } = ctx;

        if (view.canConfirmLastCard) {
            if (difficulty === "easy") {
                if (view.canChallenge && rng.next() < 0.5) {
                    return {
                        type: "challenge",
                        data: { trait: rng.pick(CHALLENGE_TRAITS) },
                    };
                }
            } else if (difficulty === "medium") {
                if (view.canChallenge && rng.next() < 0.3) {
                    return {
                        type: "challenge",
                        data: { trait: rng.pick(CHALLENGE_TRAITS) },
                    };
                }
            } else if (view.canChallenge && view.stackTop) {
                const suspicion = suspicionForStackTop(view.stackTop);
                const traitRanked: ("number" | "spice")[] =
                    bestChallengeTrait(view.stackTop) === "number"
                        ? ["number", "spice"]
                        : ["spice", "number"];
                const trait = chooseRankedOption(traitRanked, rng, tuning);
                if (suspicion > 0.4) {
                    return { type: "challenge", data: { trait } };
                }
            }
            return { type: "confirm_last_card", data: {} };
        }

        if (view.phase === "playing" && view.canChallenge && view.stackTop) {
            if (difficulty === "easy") {
                if (rng.next() < 0.15) {
                    return {
                        type: "challenge",
                        data: { trait: rng.pick(CHALLENGE_TRAITS) },
                    };
                }
            } else if (difficulty === "medium") {
                let challengeChance = 0.08;
                if (view.stackTop.stackSize >= 3) {
                    challengeChance += 0.12;
                }
                if (view.stackTop.declaredNumber >= 8) {
                    challengeChance += 0.1;
                }
                if (rng.next() < challengeChance) {
                    return {
                        type: "challenge",
                        data: { trait: rng.pick(CHALLENGE_TRAITS) },
                    };
                }
            } else {
                const suspicion = suspicionForStackTop(view.stackTop);
                const traitRanked: ("number" | "spice")[] =
                    bestChallengeTrait(view.stackTop) === "number"
                        ? ["number", "spice"]
                        : ["spice", "number"];
                const trait = chooseRankedOption(traitRanked, rng, tuning);
                if (suspicion > 0.35) {
                    return { type: "challenge", data: { trait } };
                }
            }
        }

        if (view.canPlayCard && view.myHand.length > 0) {
            if (difficulty === "hard") {
                const honest = findHardHonestPlay(
                    view.myHand,
                    view.allowedDeclarationNumbers,
                    view.allowedDeclarationSpices,
                );
                if (honest) {
                    return { type: "play_card", data: honest };
                }
                const shouldBluff = rng.next() < tuning.bluffRate;
                if (!shouldBluff && view.canPass && view.myHand.length >= 9) {
                    return { type: "pass", data: {} };
                }
                const bluff = pickPlausibleBluff(
                    view.myHand,
                    view.allowedDeclarationNumbers,
                    view.allowedDeclarationSpices,
                    rng.pick,
                );
                return { type: "play_card", data: bluff };
            }

            const honest = findHonestPlay(
                view.myHand,
                view.allowedDeclarationNumbers,
                view.allowedDeclarationSpices,
            );
            if (difficulty === "easy") {
                if (honest && (view.myHand.length === 1 || rng.next() < 0.5)) {
                    return { type: "play_card", data: honest };
                }
                if (view.canPass && view.myHand.length >= 6 && rng.next() < 0.3) {
                    return { type: "pass", data: {} };
                }
                const card = pickBluffCard(
                    view.myHand,
                    view.allowedDeclarationNumbers,
                    view.allowedDeclarationSpices,
                    rng.pick,
                );
                return {
                    type: "play_card",
                    data: {
                        cardId: card.id,
                        declaredNumber: rng.pick(view.allowedDeclarationNumbers),
                        declaredSpice: rng.pick(view.allowedDeclarationSpices),
                    },
                };
            }

            if (honest && (view.myHand.length === 1 || rng.next() < 0.8)) {
                return { type: "play_card", data: honest };
            }

            if (view.canPass && view.myHand.length >= 8 && rng.next() < 0.2) {
                return { type: "pass", data: {} };
            }

            const card = pickBluffCard(
                view.myHand,
                view.allowedDeclarationNumbers,
                view.allowedDeclarationSpices,
                rng.pick,
            );
            const declaredNumber =
                card.kind === "standard" &&
                view.allowedDeclarationNumbers.includes(card.number)
                    ? card.number
                    : rng.pick(view.allowedDeclarationNumbers);
            const declaredSpice =
                card.kind === "standard" &&
                view.allowedDeclarationSpices.includes(card.spice)
                    ? card.spice
                    : rng.pick(view.allowedDeclarationSpices);

            return {
                type: "play_card",
                data: {
                    cardId: card.id,
                    declaredNumber,
                    declaredSpice,
                },
            };
        }

        if (view.canPass) {
            return { type: "pass", data: {} };
        }

        return null;
    },
});

export const spicyRegistration = {
    gameTypes: spicyModule.gameTypes,
    create: spicyModule.createAdapter,
};
