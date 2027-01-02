import type { LocationScope } from "@/module-sdk";

/**
 * Where orders may ship from: not the places goods only wait or are held back in.
 * The server refuses a quarantine place as well.
 */
export const DISPATCH_SCOPE: LocationScope = { excludeHeldBack: true };
