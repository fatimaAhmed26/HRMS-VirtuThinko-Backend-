import { z } from 'zod';

export const postSchema = z.object({
  kind: z.enum(['text', 'quote']).default('text'),
  body: z.string().trim().max(1000, 'Keep it under 1000 characters').default(''),
});

export const commentSchema = z.object({
  body: z.string().trim().min(1, 'Write a comment').max(500, 'Keep it under 500 characters'),
});

export type PostInput = z.infer<typeof postSchema>;
