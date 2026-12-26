/**
 * [INPUT]:  Domain-scoped Team organization REST sub-modules.
 * [OUTPUT]: Unified re-export barrel preserving 100% of `orgApi` exports (Goals, Projects, Autopilots/Wakeups, Squads/Skills).
 * [POS]:    `src/transport/team/`.
 */
export * from "./orgGoalsApi";
export * from "./orgProjectsApi";
export * from "./orgAutopilotsApi";
export * from "./orgSquadsSkillsApi";
