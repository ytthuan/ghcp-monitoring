/**
 * Copilot model-name helpers.
 *
 * The litellm price snapshot and all USD cost estimation were removed — spend is
 * now sourced from GitHub's metered AI Units (`github.copilot.nano_aiu`, see
 * `queries/totals.ts` / `queries/overview_insights.ts`). What remains here is
 * model-name normalization and detection of Copilot-internal, subscription-
 * bundled models (NES, inline complete, edit-prediction) that carry no
 * per-token billing.
 *
 * Server-only module: imported by route loaders / server fns and a couple of
 * client badges via the same path.
 */
import {
  additiveTokenTotal,
  cacheHitRatio,
  freshInputTokens,
  normalizeCacheReadTokens,
} from "../lib/token-math";

export {
  additiveTokenTotal,
  cacheHitRatio,
  freshInputTokens,
  normalizeCacheReadTokens,
};

/**
 * Strips the Copilot internal `-1m-internal` (or `_1m-internal`, case
 * insensitive) suffix. Mirrors `MODEL_NORMALIZE_REGEX` in `./filters.ts` —
 * keep the two patterns in sync.
 *
 * Idempotent. Safe to call on names that don't carry the suffix.
 */
export function normalizeModelName(
  name: string | null | undefined,
): string | null {
  if (!name) return null;
  return name.replace(/[-_]1m[-_]internal$/i, "");
}

/**
 * Copilot-internal models that have NO public per-token rate because they're
 * bundled in the GitHub Copilot subscription (e.g. Next Edit Suggestions
 * "NES", inline complete, edit-prediction custom models). Recognised so they
 * don't pollute any "unknown model" count, while still letting the UI surface
 * a disclosure tooltip.
 */
export interface InternalModelInfo {
  description: string;
  feature: "nes" | "inline" | "complete" | "edit";
}

export const COPILOT_INTERNAL_MODELS: Record<string, InternalModelInfo> = {
  "copilot-nes-oct": {
    description:
      "GitHub Copilot Next Edit Suggestions (NES) — October 2025 release. " +
      "Bundled in your Copilot subscription; no per-token billing rate.",
    feature: "nes",
  },
};

// Future-proof: any copilot-(nes|inline|complete|edit)-* variant matches.
const COPILOT_INTERNAL_PREFIX_RE =
  /^copilot-(nes|inline|complete|edit)(?:[-_].*)?$/i;

/**
 * Returns descriptive metadata for Copilot-internal (subscription-bundled)
 * models like `copilot-nes-oct`, or `null` if `name` isn't recognised as
 * one. Exported so the UI can render a disclosure tooltip without
 * re-deriving the match.
 */
export function internalModelInfo(
  name: string | null | undefined,
): InternalModelInfo | null {
  const normalized = normalizeModelName(name);
  if (!normalized) return null;
  const exact = COPILOT_INTERNAL_MODELS[normalized];
  if (exact) return exact;
  const m = COPILOT_INTERNAL_PREFIX_RE.exec(normalized);
  if (m) {
    const feature = (m[1] ?? "nes").toLowerCase() as InternalModelInfo["feature"];
    return {
      description:
        `Copilot ${
          feature === "nes"
            ? "Next Edit Suggestions"
            : feature === "inline"
              ? "inline completion"
              : feature === "complete"
                ? "code completion"
                : "edit-prediction"
        } model. Bundled in your Copilot subscription; no per-token billing rate.`,
      feature,
    };
  }
  return null;
}
