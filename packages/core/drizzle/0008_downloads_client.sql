DROP INDEX `downloads_client`;--> statement-breakpoint
CREATE UNIQUE INDEX `downloads_client` ON `downloads` (`client`,`client_id`) WHERE "downloads"."state" IN ('downloading', 'imported');