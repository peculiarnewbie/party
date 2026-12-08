import { Schema } from "effect";

import { defineGame } from "~/game/shared/define-game";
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

        return { ok: true, state };
    },
    publicView: (state) => getSpicyTableView(state),
    toDisplayGame: (pub) => ({ type: "spicy", view: pub }),
    playerView: (state, playerId, pub) =>
        getPlayerViewFromTable(state, playerId, pub),
    onPlayerLeave(state, playerId) {
        const result = removePlayer(state, playerId);
        state.lastPublicResult = result;
        return state;
    },
    onEnd(state) {
        const result = endGameByHost(state);
        state.lastPublicResult = result;
        return state;
    },
    botAction(view, ctx) {
        if (view.phase === "game_over") {
            return null;
        }

        if (view.canConfirmLastCard) {
            if (view.canChallenge && ctx.rng.next() < 0.7) {
                return {
                    type: "challenge",
                    data: { trait: ctx.rng.pick(CHALLENGE_TRAITS) },
                };
            }
            return { type: "confirm_last_card", data: {} };
        }

        if (view.phase === "playing" && view.canChallenge && view.stackTop) {
            let challengeChance = 0.08;
            if (view.stackTop.stackSize >= 3) {
                challengeChance += 0.12;
            }
            if (view.stackTop.declaredNumber >= 8) {
                challengeChance += 0.1;
            }
            if (ctx.rng.next() < challengeChance) {
                return {
                    type: "challenge",
                    data: { trait: ctx.rng.pick(CHALLENGE_TRAITS) },
                };
            }
        }

        if (view.canPlayCard && view.myHand.length > 0) {
            const honest = findHonestPlay(
                view.myHand,
                view.allowedDeclarationNumbers,
                view.allowedDeclarationSpices,
            );
            if (honest && (view.myHand.length === 1 || ctx.rng.next() < 0.8)) {
                return { type: "play_card", data: honest };
            }

            if (view.canPass && view.myHand.length >= 8 && ctx.rng.next() < 0.2) {
                return { type: "pass", data: {} };
            }

            const card = pickBluffCard(
                view.myHand,
                view.allowedDeclarationNumbers,
                view.allowedDeclarationSpices,
                ctx.rng.pick,
            );
            const declaredNumber =
                card.kind === "standard" &&
                view.allowedDeclarationNumbers.includes(card.number)
                    ? card.number
                    : ctx.rng.pick(view.allowedDeclarationNumbers);
            const declaredSpice =
                card.kind === "standard" &&
                view.allowedDeclarationSpices.includes(card.spice)
                    ? card.spice
                    : ctx.rng.pick(view.allowedDeclarationSpices);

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
