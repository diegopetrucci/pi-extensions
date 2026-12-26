export function shouldNotify(
  config: { enabled: boolean; onlyWhenInteractive: boolean },
  hasUI: boolean,
): boolean {
  return config.enabled && (!config.onlyWhenInteractive || hasUI);
}
