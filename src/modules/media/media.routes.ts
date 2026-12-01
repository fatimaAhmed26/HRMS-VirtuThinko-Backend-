import { NextFunction, Request, Response, Router } from 'express';
import multer from 'multer';
import * as service from './media.service';
import { commentSchema, postSchema } from './media.schema';
import { authenticate } from '../../middleware/auth';
import { asyncHandler } from '../../utils/asyncHandler';
import { parse } from '../../utils/validate';
import { HttpError } from '../../utils/httpError';

// Largest allowed file (videos); photos are checked against 5 MB in the service
const MEDIA_MAX = 20 * 1024 * 1024;
const multerMedia = multer({ storage: multer.memoryStorage(), limits: { fileSize: MEDIA_MAX, files: 1 } }).single('file');

// A post may or may not carry a file. Wraps multer so its errors become clear 400 messages.
function optionalMedia(req: Request, res: Response, next: NextFunction) {
  multerMedia(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      return next(new HttpError(400, err.code === 'LIMIT_FILE_SIZE' ? 'File is too large (photos up to 5 MB, videos up to 20 MB)' : 'Send one file in the "file" field'));
    }
    if (err) return next(err);
    next();
  });
}

function numParam(req: Request, name: string, label: string): number {
  const id = Number(req.params[name]);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, `Invalid ${label}`);
  return id;
}

const router = Router();
router.use(authenticate);

router.get('/', asyncHandler(async (req, res) => {
  res.json(await service.feed(req.user!));
}));

router.post('/', optionalMedia, asyncHandler(async (req, res) => {
  const input = parse(postSchema, req.body ?? {});
  res.status(201).json(await service.create(input, req.file ?? null, req.user!));
}));

router.delete('/:id', asyncHandler(async (req, res) => {
  await service.remove(numParam(req, 'id', 'post id'), req.user!);
  res.status(204).end();
}));

router.post('/:id/like', asyncHandler(async (req, res) => {
  res.json(await service.toggleLike(numParam(req, 'id', 'post id'), req.user!));
}));

router.post('/:id/comments', asyncHandler(async (req, res) => {
  const { body } = parse(commentSchema, req.body ?? {});
  res.status(201).json(await service.addComment(numParam(req, 'id', 'post id'), body, req.user!));
}));

router.delete('/comments/:commentId', asyncHandler(async (req, res) => {
  await service.removeComment(numParam(req, 'commentId', 'comment id'), req.user!);
  res.status(204).end();
}));

// The photo or video itself, behind sign-in (the browser fetches it with the access token)
router.get('/:id/file', asyncHandler(async (req, res) => {
  const file = await service.fileOf(numParam(req, 'id', 'post id'));
  res.setHeader('Content-Type', file.mime);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`);
  res.sendFile(file.path);
}));

export default router;
