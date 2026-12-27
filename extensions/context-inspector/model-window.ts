// Generated copy of shared/model-window/model-window.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
export function isKnownContextWindow(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}
export function isVirtualModel(model: unknown): boolean {
  return (
    typeof model === "object" && model !== null && "api" in model && model.api === "pi-virtual"
  );
}
