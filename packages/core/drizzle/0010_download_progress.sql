ALTER TABLE `downloads` ADD `progress_bytes` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `downloads` ADD `progress_at` integer;