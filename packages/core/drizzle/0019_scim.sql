CREATE TABLE `scim_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`issuer` text NOT NULL,
	`external_id` text,
	`created` integer NOT NULL,
	`modified` integer NOT NULL,
	`display_name` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `scim_groups_external` ON `scim_groups` (`issuer`,`external_id`);--> statement-breakpoint
CREATE TABLE `scim_members` (
	`group_id` text NOT NULL,
	`member_id` text NOT NULL,
	PRIMARY KEY(`group_id`, `member_id`),
	FOREIGN KEY (`group_id`) REFERENCES `scim_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`member_id`) REFERENCES `scim_users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `scim_members_member` ON `scim_members` (`member_id`);--> statement-breakpoint
CREATE TABLE `scim_users` (
	`id` text PRIMARY KEY NOT NULL,
	`issuer` text NOT NULL,
	`external_id` text,
	`created` integer NOT NULL,
	`modified` integer NOT NULL,
	`user_id` integer NOT NULL,
	`user_name` text NOT NULL,
	`user_name_key` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `scim_users_user` ON `scim_users` (`issuer`,`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `scim_users_name` ON `scim_users` (`issuer`,`user_name_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `scim_users_external` ON `scim_users` (`issuer`,`external_id`);