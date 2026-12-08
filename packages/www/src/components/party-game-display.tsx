import { lazy, Loading, Match, Switch } from "solid-js";
import type { PartyGame } from "~/room/display-protocol";

const PokerTableDisplay = lazy(() =>
    import("./poker/poker-table-display").then((m) => ({
        default: m.PokerTableDisplay,
    })),
);
const GoFishTableDisplay = lazy(() =>
    import("./go-fish/go-fish-table-display").then((m) => ({
        default: m.GoFishTableDisplay,
    })),
);
const YahtzeeTableDisplay = lazy(() =>
    import("./yahtzee/yahtzee-table-display").then((m) => ({
        default: m.YahtzeeTableDisplay,
    })),
);
const SixNimmtBoard = lazy(() =>
    import("./six-nimmt/six-nimmt-board").then((m) => ({
        default: m.SixNimmtBoard,
    })),
);
const Flip7TableDisplay = lazy(() =>
    import("./flip-7/flip-7-table-display").then((m) => ({
        default: m.Flip7TableDisplay,
    })),
);
const BlackjackTableDisplay = lazy(() =>
    import("./blackjack/blackjack-table-display").then((m) => ({
        default: m.BlackjackTableDisplay,
    })),
);
const PerudoTableDisplay = lazy(() =>
    import("./perudo/perudo-table-display").then((m) => ({
        default: m.PerudoTableDisplay,
    })),
);
const HerdTableDisplay = lazy(() =>
    import("./herd/herd-table-display").then((m) => ({
        default: m.HerdTableDisplay,
    })),
);
const FunFactsTableDisplay = lazy(() =>
    import("./fun-facts/fun-facts-table-display").then((m) => ({
        default: m.FunFactsTableDisplay,
    })),
);
const CheeseThiefTableDisplay = lazy(() =>
    import("./cheese-thief/cheese-thief-table-display").then((m) => ({
        default: m.CheeseThiefTableDisplay,
    })),
);
const CockroachPokerTableDisplay = lazy(() =>
    import("./cockroach-poker/cockroach-poker-table-display").then((m) => ({
        default: m.CockroachPokerTableDisplay,
    })),
);
const SkullTableDisplay = lazy(() =>
    import("./skull/skull-table-display").then((m) => ({
        default: m.SkullTableDisplay,
    })),
);
const SpicyTableDisplay = lazy(() =>
    import("./spicy/spicy-table-display").then((m) => ({
        default: m.SpicyTableDisplay,
    })),
);

export function PartyGameDisplay(props: { game: PartyGame }) {
    return (
        <Loading
            fallback={
                <p class="p-12 font-bebas text-4xl tracking-wider text-center animate-pulse-fast">
                    Loading table…
                </p>
            }
        >
            <Switch>
                <Match
                    when={
                        props.game.type === "poker" ||
                        props.game.type === "backwards_poker"
                            ? props.game
                            : null
                    }
                >
                    {(game) => (
                        <PokerTableDisplay
                            view={game().view}
                            title={
                                game().type === "backwards_poker"
                                    ? "Backwards Poker"
                                    : "Texas Hold’em"
                            }
                        />
                    )}
                </Match>
                <Match
                    when={props.game.type === "yahtzee" ? props.game.view : null}
                >
                    {(view) => <YahtzeeTableDisplay view={view()} />}
                </Match>
                <Match
                    when={props.game.type === "go_fish" ? props.game.view : null}
                >
                    {(view) => <GoFishTableDisplay view={view()} />}
                </Match>
                <Match
                    when={props.game.type === "skull" ? props.game.view : null}
                >
                    {(view) => <SkullTableDisplay view={view()} />}
                </Match>
                <Match
                    when={props.game.type === "spicy" ? props.game.view : null}
                >
                    {(view) => <SpicyTableDisplay view={view()} />}
                </Match>
                <Match
                    when={
                        props.game.type === "cockroach_poker"
                            ? props.game.view
                            : null
                    }
                >
                    {(view) => <CockroachPokerTableDisplay view={view()} />}
                </Match>
                <Match
                    when={
                        props.game.type === "cheese_thief"
                            ? props.game.view
                            : null
                    }
                >
                    {(view) => <CheeseThiefTableDisplay view={view()} />}
                </Match>
                <Match
                    when={props.game.type === "herd" ? props.game.view : null}
                >
                    {(view) => <HerdTableDisplay view={view()} />}
                </Match>
                <Match
                    when={
                        props.game.type === "fun_facts" ? props.game.view : null
                    }
                >
                    {(view) => <FunFactsTableDisplay view={view()} />}
                </Match>
                <Match
                    when={
                        props.game.type === "six_nimmt" ? props.game.view : null
                    }
                >
                    {(view) => (
                        <div class="h-[calc(100dvh-72px)] p-4">
                            <SixNimmtBoard view={view()} />
                        </div>
                    )}
                </Match>
                <Match
                    when={props.game.type === "flip_7" ? props.game.view : null}
                >
                    {(view) => <Flip7TableDisplay view={view()} />}
                </Match>
                <Match
                    when={
                        props.game.type === "blackjack" ? props.game.view : null
                    }
                >
                    {(view) => <BlackjackTableDisplay view={view()} />}
                </Match>
                <Match
                    when={props.game.type === "perudo" ? props.game.view : null}
                >
                    {(view) => <PerudoTableDisplay view={view()} />}
                </Match>
            </Switch>
        </Loading>
    );
}
