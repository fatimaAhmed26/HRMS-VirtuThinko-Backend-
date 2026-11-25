-- Single-use link that lets a new or reset user choose their own password (only a hash of the token is stored)
ALTER TABLE `users`
  ADD COLUMN `password_set_token_hash` VARCHAR(64) NULL,
  ADD COLUMN `password_set_expires_at` DATETIME(3) NULL;
