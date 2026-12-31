import { isReleaseVersion } from "./release-workspace.mjs";

const markerOpening = "<!-- prepare-release:packages";

export function packageEvidence(ordered, versions) {
  return JSON.stringify(ordered.map((pkg) => [pkg.name, versions[pkg.name]]));
}

export function evidenceMarker(ordered, versions) {
  return `${markerOpening} ${packageEvidence(ordered, versions)} -->`;
}

export function readEvidenceMarker(content) {
  const start = content.indexOf(markerOpening);
  if (start === -1) return undefined;
  if (start !== content.lastIndexOf(markerOpening)) {
    throw new Error(
      "Release document has multiple prepare-release:packages markers. Keep exactly one.",
    );
  }
  const match = content.slice(start + markerOpening.length).match(/^ (\[[^\n]*\]) -->/);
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
