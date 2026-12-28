// Generated copy of shared/notification-eligibility/notification-eligibility.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
export type NotificationEligibility = { enabled: boolean; onlyWhenInteractive: boolean };

export function shouldNotify(config: NotificationEligibility, hasUI: boolean): boolean {
  return config.enabled && (!config.onlyWhenInteractive || hasUI);
}
