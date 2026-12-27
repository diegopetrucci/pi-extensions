// Generated copy of shared/token-estimate/token-estimate.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
// One estimate per supplied unit. Context counts blocks separately, while
// Token Report rounds once per serialized tool argument or result payload.
export const IMAGE_TOKEN_ESTIMATE = 1200;
export function estimateCharacterTokens(characters: number): number {
  return Math.max(0, Math.ceil(characters / 4));
}
export function estimateTokensForText(text: string): number {
  return text ? estimateCharacterTokens(text.length) : 0;
}
