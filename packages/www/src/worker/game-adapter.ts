import type {
    GameAdapter,
    GameAdapterContext,
    GameAdapterRegistration,
} from "~/game/shared/game-adapter-types";
import { createGameAdapter } from "~/worker/game-registry";

export type { GameAdapter, GameAdapterContext, GameAdapterRegistration };
export { createGameAdapter };
