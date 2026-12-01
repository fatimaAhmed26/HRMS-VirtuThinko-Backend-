-- VirtuMedia: employee posts, likes and comments
CREATE TABLE `media_posts` (
    `media_post_id` INTEGER NOT NULL AUTO_INCREMENT,
    `employee_id` INTEGER NOT NULL,
    `kind` VARCHAR(10) NOT NULL,
    `body` TEXT NOT NULL,
    `media_stored_name` VARCHAR(100) NULL,
    `media_name` VARCHAR(255) NULL,
    `media_mime` VARCHAR(50) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `media_posts_media_stored_name_key`(`media_stored_name`),
    INDEX `media_posts_created_at_idx`(`created_at`),
    INDEX `media_posts_employee_id_idx`(`employee_id`),
    PRIMARY KEY (`media_post_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `media_likes` (
    `post_id` INTEGER NOT NULL,
    `employee_id` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `media_likes_employee_id_idx`(`employee_id`),
    PRIMARY KEY (`post_id`, `employee_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `media_comments` (
    `media_comment_id` INTEGER NOT NULL AUTO_INCREMENT,
    `post_id` INTEGER NOT NULL,
    `employee_id` INTEGER NOT NULL,
    `body` VARCHAR(500) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `media_comments_post_id_idx`(`post_id`),
    INDEX `media_comments_employee_id_idx`(`employee_id`),
    PRIMARY KEY (`media_comment_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `media_posts` ADD CONSTRAINT `media_posts_employee_id_fkey` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`employee_id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `media_likes` ADD CONSTRAINT `media_likes_post_id_fkey` FOREIGN KEY (`post_id`) REFERENCES `media_posts`(`media_post_id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `media_likes` ADD CONSTRAINT `media_likes_employee_id_fkey` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`employee_id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `media_comments` ADD CONSTRAINT `media_comments_post_id_fkey` FOREIGN KEY (`post_id`) REFERENCES `media_posts`(`media_post_id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `media_comments` ADD CONSTRAINT `media_comments_employee_id_fkey` FOREIGN KEY (`employee_id`) REFERENCES `employees`(`employee_id`) ON DELETE CASCADE ON UPDATE CASCADE;
