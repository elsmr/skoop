CREATE TABLE `identities` (
	`issuer` text NOT NULL,
	`subject` text NOT NULL,
	`user_id` integer NOT NULL,
	`name` text,
	`linked` integer DEFAULT false NOT NULL,
	`group_role` text,
	PRIMARY KEY(`issuer`, `subject`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `identities_user` ON `identities` (`issuer`,`user_id`);--> statement-breakpoint
ALTER TABLE `oauth_codes` ADD `issuer` text;--> statement-breakpoint
ALTER TABLE `oauth_codes` ADD `sid` text;--> statement-breakpoint
ALTER TABLE `oauth_tokens` ADD `issuer` text;--> statement-breakpoint
ALTER TABLE `oauth_tokens` ADD `sid` text;--> statement-breakpoint
ALTER TABLE `sessions` ADD `issuer` text;--> statement-breakpoint
ALTER TABLE `sessions` ADD `sid` text;