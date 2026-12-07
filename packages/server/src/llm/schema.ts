import { z } from "zod";

export const IssueDraftSchema = z.object({
  title: z.string(),
  summary: z.string(),
  steps: z.array(z.string()),
  expected: z.string(),
  actual: z.string(),
  severity: z.enum(["critical", "major", "minor", "trivial"]),
  environment: z.array(z.string()),
  evidence: z.array(z.string()),
});
