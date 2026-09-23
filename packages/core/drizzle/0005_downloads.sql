-- Jobs are downloads, and the torrent-client settings are `clients`, in the database as everywhere else.
ALTER TABLE `jobs` RENAME TO `downloads`;--> statement-breakpoint
DROP INDEX `jobs_state`;--> statement-breakpoint
CREATE INDEX `downloads_state` ON `downloads` (`state`);--> statement-breakpoint
DROP INDEX `jobs_client`;--> statement-breakpoint
CREATE UNIQUE INDEX `downloads_client` ON `downloads` (`client`,`client_id`);--> statement-breakpoint
ALTER TABLE `enrichment_runs` RENAME COLUMN `job_id` TO `download_id`;--> statement-breakpoint
ALTER TABLE `enrichments` RENAME COLUMN `job_id` TO `download_id`;--> statement-breakpoint
ALTER TABLE `events` RENAME COLUMN `job_id` TO `download_id`;--> statement-breakpoint
UPDATE `events` SET `type` = 'download.' || substr(`type`, 5) WHERE `type` LIKE 'job.%';--> statement-breakpoint
UPDATE `oauth_tokens` SET `scope` = replace(`scope`, 'jobs:write', 'downloads:write');--> statement-breakpoint
UPDATE `oauth_codes` SET `scope` = replace(`scope`, 'jobs:write', 'downloads:write');--> statement-breakpoint
UPDATE `oauth_device_codes` SET `scope` = replace(`scope`, 'jobs:write', 'downloads:write');--> statement-breakpoint
UPDATE `settings` SET `key` = 'clients' WHERE `key` = 'downloads';
