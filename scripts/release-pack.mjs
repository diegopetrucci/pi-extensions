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

export function packResults(stdout, label) {
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error(`Invalid npm pack JSON for ${label}`);
  }
  if (!Array.isArray(parsed)) throw new Error(`Expected npm pack results for ${label}`);
  for (const pack of parsed) {
    if (!pack || typeof pack !== "object" || Array.isArray(pack))
      throw new Error(`Invalid npm pack result for ${label}`);
  }
  return parsed;
}

export function singlePackResult(stdout, label) {
  const parsed = packResults(stdout, label);
  if (parsed.length !== 1) throw new Error(`Expected one npm pack result for ${label}`);
  return parsed[0];
}
