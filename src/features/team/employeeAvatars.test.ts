import { expect, test } from "nsh/test";
import {
  EMPLOYEE_AVATAR_PRESETS,
  employeeAvatarPresetOf,
  fallbackEmployeeAvatarPreset,
  resolveEmployeeAvatarSrc,
} from "./employeeAvatars";

test("employeeAvatars: 35 presets in upstream order with exact deterministic hash & fallback", () => {
  expect(EMPLOYEE_AVATAR_PRESETS.length).toBe(35);
  expect(fallbackEmployeeAvatarPreset("Amadeus").key).toBe("ai-models/Gemini");
  expect(fallbackEmployeeAvatarPreset("Codex Worker").key).toBe("steins-gate/yuki");
  expect(employeeAvatarPresetOf("preset:umineko/beatrice")?.name).toBe("beatrice");
  expect(employeeAvatarPresetOf("preset:nonexistent/foo")).toBeUndefined();

  // Uploaded data URL takes precedence unless marked broken (offline / decode error)
  const uploaded = "https://example.invalid/custom.png";
  expect(resolveEmployeeAvatarSrc(uploaded, "Amadeus", false)).toBe(uploaded);
  expect(resolveEmployeeAvatarSrc(uploaded, "Amadeus", true)).toBe(
    fallbackEmployeeAvatarPreset("Amadeus").src,
  );
});
