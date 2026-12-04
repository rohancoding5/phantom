import { z } from "zod";

export const VerdictSchema = z.object({
  package: z.string(),
  verdict: z.enum(["likely_made_up", "suspicious", "probably_fine"]),
  reasoning: z.string(),
  suggestedPackage: z.string().nullable(),
});

export const SemanticReviewSchema = z.object({
  verdicts: z.array(VerdictSchema),
});
