import type { LocationScope } from "@/module-sdk";

/**
 * Where orders may ship from: any place but a quarantine one, which the server
 * refuses as well. A receiving area stays a choice.
 */
export const DISPATCH_SCOPE: LocationScope = { excludeQuarantine: true };
