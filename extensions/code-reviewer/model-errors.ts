// Generated copy of shared/model-errors/model-errors.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
// Errors that typically resolve on retry: provider overload, rate limiting,
// transient 5xx, gateway/network failures, and request timeouts. Keep this list
// pattern-based so we recognize variants across providers without enumerating them.
const TRANSIENT_ERROR_PATTERN =
  /\b(overload(?:ed)?|rate[ _-]?limit(?:ed)?|too many requests|429|500|502|503|504|bad gateway|service unavailable|gateway timeout|temporarily unavailable|timed?[ _-]?out|timeout|econnreset|econnrefused|etimedout|enetunreach|socket hang up|fetch failed)\b/i;

export function isTransientErrorMessage(message: string): boolean {
  return TRANSIENT_ERROR_PATTERN.test(message);
}

const MODEL_AVAILABILITY_ERROR_PATTERN =
  /\b(?:404|403|not[_ ]?found(?:[_ ]?error)?|model[_ ]?not[_ ]?found(?:[_ ]?error)?|no such model|unknown model|does not exist|is not available|not available|model[_ ]?not[_ ]?available|unsupported model|invalid model|forbidden|access[ _-]?denied|permission[ _-]?denied|not[ _-]?entitled|do(?:es)? not have access)\b/i;

export function isModelAvailabilityError(message: string | undefined): boolean {
  if (!message) return false;
  return MODEL_AVAILABILITY_ERROR_PATTERN.test(message);
}

// CLI fallback applies only to terminal assistant errors. Generic access errors
// require model context, while the SDK roles retain their broader policy.
const CLI_MODEL_AVAILABILITY_PATTERN =
  /\b(?:404|403|(?:model_)?not_found(?:_error)?|model_not_available|no such model|unknown model|unsupported model|invalid model)\b/i;
const MODEL_ACCESS_PATTERN =
  /\b(?:not found|does not exist|not available|unavailable|forbidden|access[ _-]?denied|permission[ _-]?denied|not[ _-]?entitled|do(?:es)? not have access)\b/i;

export function isUnavailableAfterRetries(message: string | undefined): boolean {
  if (!message) return false;
  if (isTransientErrorMessage(message)) return false;
  return (
    CLI_MODEL_AVAILABILITY_PATTERN.test(message) ||
    (/\bmodel\b/i.test(message) && MODEL_ACCESS_PATTERN.test(message))
  );
}
