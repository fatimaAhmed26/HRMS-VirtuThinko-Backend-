import { Prisma } from '@prisma/client';
import fs from 'fs/promises';
import prisma from '../../config/prisma';
import { HttpError } from '../../utils/httpError';
import { cleanFileName, filePath, saveFile } from '../../utils/fileStorage';
import type { AuthUser } from '../../types/express';
import type { PostInput } from './media.schema';

const PHOTO_MAX = 5 * 1024 * 1024;
// HR moderators (can delete any post or comment) use the announcement permission: only HR holds it
const HR_MODERATOR = 'announcement:manage';

type PostKind = 'text' | 'quote' | 'photo' | 'video';

// Works out the real type from the first bytes, so a renamed file is refused
export function detectMedia(buffer: Buffer): { kind: 'photo' | 'video'; mime: string; ext: string } {
  const starts = (sig: number[], at = 0) => sig.every((b, i) => buffer[at + i] === b);
  if (starts([0xff, 0xd8, 0xff])) return { kind: 'photo', mime: 'image/jpeg', ext: '.jpg' };
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { kind: 'photo', mime: 'image/png', ext: '.png' };
  if (starts([0x66, 0x74, 0x79, 0x70], 4)) return { kind: 'video', mime: 'video/mp4', ext: '.mp4' }; // "ftyp" box
  if (starts([0x1a, 0x45, 0xdf, 0xa3])) return { kind: 'video', mime: 'video/webm', ext: '.webm' };
  throw new HttpError(400, 'Only JPEG, PNG, MP4 or WebM files can be shared');
}

const postInclude = {
  employee: { select: { id: true, firstName: true, lastName: true, jobTitle: true } },
  likes: { select: { employeeId: true } },
  comments: {
    orderBy: { createdAt: 'asc' },
    include: { employee: { select: { id: true, firstName: true, lastName: true } } },
  },
} satisfies Prisma.MediaPostInclude;

type PostRow = Prisma.MediaPostGetPayload<{ include: typeof postInclude }>;

const nameOf = (e: { firstName: string; lastName: string }) => `${e.firstName} ${e.lastName}`;
const isHr = (user: AuthUser) => user.permissions.includes(HR_MODERATOR);

function present(p: PostRow, user: AuthUser) {
  const me = user.employeeId;
  const hr = isHr(user);
  return {
    id: p.id,
    kind: p.kind as PostKind,
    body: p.body,
    createdAt: p.createdAt,
    author: { id: p.employee.id, name: nameOf(p.employee), jobTitle: p.employee.jobTitle },
    hasMedia: Boolean(p.mediaStoredName),
    mediaMime: p.mediaMime,
    mediaName: p.mediaName,
    likeCount: p.likes.length,
    likedByMe: me !== null && p.likes.some((l) => l.employeeId === me),
    canDelete: hr || (me !== null && p.employeeId === me),
    comments: p.comments.map((c) => ({
      id: c.id,
      body: c.body,
      createdAt: c.createdAt,
      author: { id: c.employee.id, name: nameOf(c.employee) },
      canDelete: hr || (me !== null && c.employeeId === me),
    })),
  };
}

// Only active employees who are not interns can take part (post, like, comment)
async function actingEmployee(user: AuthUser): Promise<number> {
  if (!user.employeeId) throw new HttpError(403, 'Your login is not linked to an employee record');
  const emp = await prisma.employee.findUnique({ where: { id: user.employeeId }, select: { status: true, employmentType: true } });
  if (!emp || emp.status !== 'active') throw new HttpError(403, 'Only active employees can use VirtuMedia');
  if (emp.employmentType === 'Intern') throw new HttpError(403, 'Interns cannot use VirtuMedia');
  return user.employeeId;
}

export async function feed(user: AuthUser) {
  const rows = await prisma.mediaPost.findMany({ orderBy: { createdAt: 'desc' }, take: 50, include: postInclude });
  return rows.map((r) => present(r, user));
}

export async function create(input: PostInput, file: Express.Multer.File | null, user: AuthUser) {
  const me = await actingEmployee(user);
  let kind: PostKind = input.kind;
  let mediaStoredName: string | null = null;
  let mediaName: string | null = null;
  let mediaMime: string | null = null;

  if (file) {
    const media = detectMedia(file.buffer);
    if (media.kind === 'photo' && file.size > PHOTO_MAX) throw new HttpError(400, 'Photos can be up to 5 MB');
    kind = media.kind;
    mediaStoredName = await saveFile(file.buffer, media.ext);
    mediaName = cleanFileName(file.originalname);
    mediaMime = media.mime;
  } else if (!input.body) {
    throw new HttpError(400, 'Write something, or add a photo or video');
  }

  const row = await prisma.mediaPost.create({
    data: { employeeId: me, kind, body: input.body, mediaStoredName, mediaName, mediaMime },
    include: postInclude,
  });
  return present(row, user);
}

export async function remove(id: number, user: AuthUser) {
  const post = await prisma.mediaPost.findUnique({ where: { id }, select: { employeeId: true, mediaStoredName: true } });
  if (!post) throw new HttpError(404, 'Post not found');
  if (!isHr(user) && post.employeeId !== user.employeeId) throw new HttpError(403, 'You can only delete your own posts');
  await prisma.mediaPost.delete({ where: { id } }); // likes and comments go with it
  if (post.mediaStoredName) await fs.unlink(filePath(post.mediaStoredName)).catch(() => undefined);
}

export async function toggleLike(id: number, user: AuthUser) {
  const me = await actingEmployee(user);
  const post = await prisma.mediaPost.findUnique({ where: { id }, select: { id: true } });
  if (!post) throw new HttpError(404, 'Post not found');

  const key = { postId_employeeId: { postId: id, employeeId: me } };
  const existing = await prisma.mediaLike.findUnique({ where: key });
  if (existing) await prisma.mediaLike.delete({ where: key });
  else await prisma.mediaLike.create({ data: { postId: id, employeeId: me } });

  const likeCount = await prisma.mediaLike.count({ where: { postId: id } });
  return { liked: !existing, likeCount };
}

export async function addComment(id: number, body: string, user: AuthUser) {
  const me = await actingEmployee(user);
  const post = await prisma.mediaPost.findUnique({ where: { id }, select: { id: true } });
  if (!post) throw new HttpError(404, 'Post not found');

  const c = await prisma.mediaComment.create({
    data: { postId: id, employeeId: me, body },
    include: { employee: { select: { id: true, firstName: true, lastName: true } } },
  });
  return {
    id: c.id,
    body: c.body,
    createdAt: c.createdAt,
    author: { id: c.employee.id, name: nameOf(c.employee) },
    canDelete: true,
  };
}

export async function removeComment(commentId: number, user: AuthUser) {
  const c = await prisma.mediaComment.findUnique({ where: { id: commentId }, select: { employeeId: true } });
  if (!c) throw new HttpError(404, 'Comment not found');
  if (!isHr(user) && c.employeeId !== user.employeeId) throw new HttpError(403, 'You can only delete your own comments');
  await prisma.mediaComment.delete({ where: { id: commentId } });
}

export async function fileOf(id: number) {
  const post = await prisma.mediaPost.findUnique({ where: { id }, select: { mediaStoredName: true, mediaMime: true, mediaName: true } });
  if (!post?.mediaStoredName) throw new HttpError(404, 'No media on this post');
  return {
    path: filePath(post.mediaStoredName),
    mime: post.mediaMime ?? 'application/octet-stream',
    name: post.mediaName ?? 'media',
  };
}
