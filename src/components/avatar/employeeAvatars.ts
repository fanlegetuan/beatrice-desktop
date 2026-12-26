/**
 * Built-in digital employee avatar library (35 WebP presets across 3 series).
 *
 * Upstream source of truth:
 *   - `client/apps/desktop/src/renderer/components/avatar/library.ts`
 *   - `client/apps/desktop/src/renderer/components/avatar/Avatar.tsx`
 *
 * Exact order matches upstream `assets/avatars/<series>/<file>.webp`
 * sorted with `localeCompare`, ensuring `fallbackPreset(name)` hashes to the exact
 * same illustration as Electron for every employee name.
 */
import type { ImageAsset } from "nsh";
import ai01Claude from "../../../assets/avatars/ai-models/01-Claude.webp";
import ai02Codex from "../../../assets/avatars/ai-models/02-Codex.webp";
import ai03DeepSeek from "../../../assets/avatars/ai-models/03-DeepSeek.webp";
import ai04Kimi from "../../../assets/avatars/ai-models/04-Kimi.webp";
import ai05GLM from "../../../assets/avatars/ai-models/05-GLM.webp";
import ai06Gemini from "../../../assets/avatars/ai-models/06-Gemini.webp";
import ai07Qwen from "../../../assets/avatars/ai-models/07-Qwen.webp";
import ai08Grok from "../../../assets/avatars/ai-models/08-Grok.webp";
import ai09Doubao from "../../../assets/avatars/ai-models/09-Doubao.webp";
import ai10Llama from "../../../assets/avatars/ai-models/10-Llama.webp";
import ai11Mistral from "../../../assets/avatars/ai-models/11-Mistral.webp";

import sg01Okabe from "../../../assets/avatars/steins-gate/01-okabe.webp";
import sg02Kurisu from "../../../assets/avatars/steins-gate/02-kurisu.webp";
import sg03Mayuri from "../../../assets/avatars/steins-gate/03-mayuri.webp";
import sg04Daru from "../../../assets/avatars/steins-gate/04-daru.webp";
import sg05Suzuha from "../../../assets/avatars/steins-gate/05-suzuha.webp";
import sg06Faris from "../../../assets/avatars/steins-gate/06-faris.webp";
import sg07Luka from "../../../assets/avatars/steins-gate/07-luka.webp";
import sg08Moeka from "../../../assets/avatars/steins-gate/08-moeka.webp";
import sg09Maho from "../../../assets/avatars/steins-gate/09-maho.webp";
import sg10Kagari from "../../../assets/avatars/steins-gate/10-kagari.webp";
import sg11Braun from "../../../assets/avatars/steins-gate/11-braun.webp";
import sg12Nae from "../../../assets/avatars/steins-gate/12-nae.webp";
import sg13Yuki from "../../../assets/avatars/steins-gate/13-yuki.webp";

import um01Battler from "../../../assets/avatars/umineko/01-battler.webp";
import um02Bernkastel from "../../../assets/avatars/umineko/02-bernkastel.webp";
import um03Lambdadelta from "../../../assets/avatars/umineko/03-lambdadelta.webp";
import um04Erika from "../../../assets/avatars/umineko/04-erika.webp";
import um05Ange from "../../../assets/avatars/umineko/05-ange.webp";
import um06Maria from "../../../assets/avatars/umineko/06-maria.webp";
import um07Jessica from "../../../assets/avatars/umineko/07-jessica.webp";
import um08Shannon from "../../../assets/avatars/umineko/08-shannon.webp";
import um09Kanon from "../../../assets/avatars/umineko/09-kanon.webp";
import um10Dlanor from "../../../assets/avatars/umineko/10-dlanor.webp";
import um11Beatrice from "../../../assets/avatars/umineko/11-beatrice.webp";

export interface EmployeeAvatarPreset {
  /** `<series>/<name>` matching upstream `preset:<series>/<name>` wire key. */
  key: string;
  series: string;
  name: string;
  src: ImageAsset;
}

export const PRESET_PREFIX = "preset:";

const IMAGE_URI_RE = /^(data:image\/|https?:\/\/)/;

export const EMPLOYEE_AVATAR_PRESETS: readonly EmployeeAvatarPreset[] = [
  { key: "ai-models/Claude", series: "ai-models", name: "Claude", src: ai01Claude },
  { key: "ai-models/Codex", series: "ai-models", name: "Codex", src: ai02Codex },
  { key: "ai-models/DeepSeek", series: "ai-models", name: "DeepSeek", src: ai03DeepSeek },
  { key: "ai-models/Kimi", series: "ai-models", name: "Kimi", src: ai04Kimi },
  { key: "ai-models/GLM", series: "ai-models", name: "GLM", src: ai05GLM },
  { key: "ai-models/Gemini", series: "ai-models", name: "Gemini", src: ai06Gemini },
  { key: "ai-models/Qwen", series: "ai-models", name: "Qwen", src: ai07Qwen },
  { key: "ai-models/Grok", series: "ai-models", name: "Grok", src: ai08Grok },
  { key: "ai-models/Doubao", series: "ai-models", name: "Doubao", src: ai09Doubao },
  { key: "ai-models/Llama", series: "ai-models", name: "Llama", src: ai10Llama },
  { key: "ai-models/Mistral", series: "ai-models", name: "Mistral", src: ai11Mistral },
  { key: "steins-gate/okabe", series: "steins-gate", name: "okabe", src: sg01Okabe },
  { key: "steins-gate/kurisu", series: "steins-gate", name: "kurisu", src: sg02Kurisu },
  { key: "steins-gate/mayuri", series: "steins-gate", name: "mayuri", src: sg03Mayuri },
  { key: "steins-gate/daru", series: "steins-gate", name: "daru", src: sg04Daru },
  { key: "steins-gate/suzuha", series: "steins-gate", name: "suzuha", src: sg05Suzuha },
  { key: "steins-gate/faris", series: "steins-gate", name: "faris", src: sg06Faris },
  { key: "steins-gate/luka", series: "steins-gate", name: "luka", src: sg07Luka },
  { key: "steins-gate/moeka", series: "steins-gate", name: "moeka", src: sg08Moeka },
  { key: "steins-gate/maho", series: "steins-gate", name: "maho", src: sg09Maho },
  { key: "steins-gate/kagari", series: "steins-gate", name: "kagari", src: sg10Kagari },
  { key: "steins-gate/braun", series: "steins-gate", name: "braun", src: sg11Braun },
  { key: "steins-gate/nae", series: "steins-gate", name: "nae", src: sg12Nae },
  { key: "steins-gate/yuki", series: "steins-gate", name: "yuki", src: sg13Yuki },
  { key: "umineko/battler", series: "umineko", name: "battler", src: um01Battler },
  { key: "umineko/bernkastel", series: "umineko", name: "bernkastel", src: um02Bernkastel },
  { key: "umineko/lambdadelta", series: "umineko", name: "lambdadelta", src: um03Lambdadelta },
  { key: "umineko/erika", series: "umineko", name: "erika", src: um04Erika },
  { key: "umineko/ange", series: "umineko", name: "ange", src: um05Ange },
  { key: "umineko/maria", series: "umineko", name: "maria", src: um06Maria },
  { key: "umineko/jessica", series: "umineko", name: "jessica", src: um07Jessica },
  { key: "umineko/shannon", series: "umineko", name: "shannon", src: um08Shannon },
  { key: "umineko/kanon", series: "umineko", name: "kanon", src: um09Kanon },
  { key: "umineko/dlanor", series: "umineko", name: "dlanor", src: um10Dlanor },
  { key: "umineko/beatrice", series: "umineko", name: "beatrice", src: um11Beatrice },
];

const BY_KEY = new Map(EMPLOYEE_AVATAR_PRESETS.map((p) => [p.key, p]));

export function employeeAvatarPresetOf(value: string | null | undefined): EmployeeAvatarPreset | undefined {
  return value?.startsWith(PRESET_PREFIX) ? BY_KEY.get(value.slice(PRESET_PREFIX.length)) : undefined;
}

/** Deterministic name hash identical to upstream `library.ts:44-48`. */
export function fallbackEmployeeAvatarPreset(name: string): EmployeeAvatarPreset {
  let h = 0;
  for (const ch of name || "") h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  return EMPLOYEE_AVATAR_PRESETS[h % EMPLOYEE_AVATAR_PRESETS.length];
}

/** Resolves an uploaded URL/data URI, explicit `preset:` key, or deterministic fallback for an employee. */
export function resolveEmployeeAvatarSrc(
  avatar: string | null | undefined,
  name: string,
  ignoreUploaded = false,
): string | ImageAsset {
  if (!ignoreUploaded && avatar && IMAGE_URI_RE.test(avatar)) {
    return avatar;
  }
  return (employeeAvatarPresetOf(avatar) ?? fallbackEmployeeAvatarPreset(name)).src;
}
