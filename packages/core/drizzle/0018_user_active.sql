ALTER TABLE `users` ADD `off_by` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `active` integer GENERATED ALWAYS AS (off_by = '[]') VIRTUAL NOT NULL;