export function packArgs(destination, registry, spec) {
  return [
    "pack",
    ...(spec ? [spec] : []),
    "--json",
    "--ignore-scripts",
    "--pack-destination",
    destination,
    `--registry=${registry}`,
  ];
}

export function singlePackResult(stdout, label) {
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error(`Invalid npm pack JSON for ${label}`);
  }
  if (!Array.isArray(parsed) || parsed.length !== 1)
    throw new Error(`Expected one npm pack result for ${label}`);
  const pack = parsed[0];
  if (!pack || typeof pack !== "object" || Array.isArray(pack))
    throw new Error(`Invalid npm pack result for ${label}`);
  return pack;
}
