import { createServices } from "../src/paseo/services.ts";
import type { Host } from "../src/core/model.ts";

// Tests stub only the SDK handles used by the feature under test.
export function remote({
  sdk = {},
  daemon = {},
  state = () => "connected",
}: {
  sdk?: object;
  daemon?: object;
  state?: () => string;
}) {
  return {
    state,
    services: createServices(
      ...([sdk, daemon] as Parameters<typeof createServices>),
    ),
  } as Host;
}
