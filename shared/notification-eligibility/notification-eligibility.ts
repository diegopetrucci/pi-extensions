export type NotificationEligibility = { enabled: boolean; onlyWhenInteractive: boolean };

export function shouldNotify(config: NotificationEligibility, hasUI: boolean): boolean {
  return config.enabled && (!config.onlyWhenInteractive || hasUI);
}
