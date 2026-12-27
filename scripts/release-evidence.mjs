import { isReleaseVersion } from "./release-workspace.mjs";

export function packageEvidence(ordered, versions) {
  return JSON.stringify(ordered.map((pkg) => [pkg.name, versions[pkg.name]]));
}

export function evidenceMarker(ordered, versions) {
  return `<!-- prepare-release:packages ${packageEvidence(ordered, versions)} -->`;
}

export function readEvidenceMarker(content) {
  const match = content.match(/<!-- prepare-release:packages (\[[^\n]*\]) -->/);
  return match?.[1];
}

export function parseEvidence(content, filePath) {
  const raw = readEvidenceMarker(content);
  if (!raw) throw new Error(`Release document lacks managed package evidence: ${filePath}`);
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Release document has malformed managed package evidence: ${filePath}`);
  }
  if (!Array.isArray(parsed) || parsed.length === 0)
    throw new Error(`Release document has empty managed package evidence: ${filePath}`);
  const seen = new Set();
  return parsed.map((entry, index) => {
    if (!Array.isArray(entry) || entry.length !== 2)
      throw new Error(`Release document evidence entry ${index + 1} is invalid: ${filePath}`);
    const [name, version] = entry;
    if (
      typeof name !== "string" ||
      name.length === 0 ||
      typeof version !== "string" ||
      !isReleaseVersion(version)
    ) {
      throw new Error(`Release document evidence entry ${index + 1} is invalid: ${filePath}`);
    }
    if (seen.has(name)) throw new Error(`Release document evidence repeats ${name}: ${filePath}`);
    seen.add(name);
    return { name, version };
  });
}
