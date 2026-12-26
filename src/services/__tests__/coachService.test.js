import { describe, it, expect, vi } from "vitest";

vi.mock("../../utils/workoutRecap.js", () => ({ buildWorkoutRecap: vi.fn() }));

const { buildWorkoutRecap } = await import("../../utils/workoutRecap.js");
const { generatePostWorkoutReview } = await import("../coachService.js");

// Regression for the audit's Issue B: a concrete "Try 65 x 8" load-bump suggestion in the same
// recap directly contradicted the Coach's old fixed "Leave it alone. Recover and repeat." sign-off.
describe("generatePostWorkoutReview sign-off vs a concrete load-bump suggestion", () => {
  it("does not say 'leave it alone' / 'recover and repeat' when a Next Time card suggests more weight", () => {
    buildWorkoutRecap.mockReturnValue({
      wins: [],
      declines: [],
      volumeLine: null,
      perExercise: [{ exId: "bench", name: "Barbell bench press", nextTime: { weight: 65, repsLabel: "8" } }],
    });
    const summary = { prs: [], perfDeltaPct: null, avgRir: null };
    const { message } = generatePostWorkoutReview(summary, { logs: [], exMap: {}, state: {} });
    expect(message).not.toMatch(/leave it alone/i);
    expect(message).not.toMatch(/recover and repeat/i);
    expect(message).toMatch(/apply the suggested bump/i);
  });

  it("keeps the original recover-and-repeat sign-off when no load-bump suggestion exists", () => {
    buildWorkoutRecap.mockReturnValue({
      wins: [],
      declines: [],
      volumeLine: null,
      perExercise: [{ exId: "bench", name: "Barbell bench press", nextTime: null }],
    });
    const summary = { prs: [], perfDeltaPct: null, avgRir: null };
    const { message } = generatePostWorkoutReview(summary, { logs: [], exMap: {}, state: {} });
    expect(message).toMatch(/recover and repeat/i);
  });
});
