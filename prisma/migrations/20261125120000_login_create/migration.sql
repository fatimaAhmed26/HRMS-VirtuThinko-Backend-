-- New logins (created by HR or reset) must choose their own password at first sign-in
ALTER TABLE `users` ADD COLUMN `must_change_password` BOOLEAN NOT NULL DEFAULT false;

-- Permission to create a portal login when adding an employee. HR Admin and Super Admin get it
-- (fresh databases get it from the seed, which applies the same rule).
INSERT IGNORE INTO `permissions` (`name`, `description`)
VALUES ('login:create', 'Create portal logins for new employees and email the temporary password');

INSERT IGNORE INTO `role_permissions` (`role_id`, `permission_id`)
SELECT r.`role_id`, p.`permission_id`
FROM `roles` r
JOIN `permissions` p ON p.`name` = 'login:create'
WHERE r.`name` IN ('Super Admin', 'HR Admin');
