import { z } from 'zod';

export const roleSchema = z.object({
  name: z.string().trim().min(2, 'Role name must be at least 2 characters').max(50),
  description: z.string().trim().max(255).optional().nullable(),
  permissions: z.array(z.string().trim().min(1)).min(1, 'Choose at least one permission'),
});

export type RoleInput = z.infer<typeof roleSchema>;
