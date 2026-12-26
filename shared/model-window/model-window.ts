export function isKnownContextWindow(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}
export function isVirtualModel(model: unknown): boolean {
  return (
    typeof model === "object" && model !== null && "api" in model && model.api === "pi-virtual"
  );
}
