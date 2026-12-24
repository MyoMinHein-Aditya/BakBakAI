import { z } from "zod";

export const updateUserProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(120).nullable().optional(),
    email: z.string().trim().email().nullable().optional(),
  })
  .strict();

export type UpdateUserProfileDto = z.infer<typeof updateUserProfileSchema>;
