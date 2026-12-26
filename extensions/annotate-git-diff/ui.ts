import { scriptJson, escapeInlineScriptSource } from "./inline-script.js";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ReviewWindowData } from "./types.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const webDir = join(__dirname, "web");

export interface ReviewUiAssets {
  tailwindBrowserJs: string;
  monacoLoaderJs: string;
  monacoVsBaseUrl: string;
}

export function buildReviewHtml(data: ReviewWindowData, assets: ReviewUiAssets): string {
  const templateHtml = readFileSync(join(webDir, "index.html"), "utf8");
  const appJs = escapeInlineScriptSource(readFileSync(join(webDir, "app.js"), "utf8"));
  const payload = scriptJson(data);
  const assetConfig = scriptJson({ monacoVsBaseUrl: assets.monacoVsBaseUrl, bootstrapError: null });
  const replacements = new Map([
    ['"__INLINE_DATA__"', payload],
    ["__INLINE_ASSET_CONFIG__", assetConfig],
    ["__INLINE_TAILWIND_JS__", escapeInlineScriptSource(assets.tailwindBrowserJs)],
    ["__INLINE_MONACO_LOADER_JS__", escapeInlineScriptSource(assets.monacoLoaderJs)],
    ["__INLINE_JS__", appJs],
  ]);

  // Replace the original template in one pass so marker-like repository data
  // or runtime source is never scanned as another template placeholder.
  return templateHtml.replace(
    /"__INLINE_DATA__"|__INLINE_ASSET_CONFIG__|__INLINE_TAILWIND_JS__|__INLINE_MONACO_LOADER_JS__|__INLINE_JS__/g,
    (marker) => replacements.get(marker) ?? marker,
  );
}
