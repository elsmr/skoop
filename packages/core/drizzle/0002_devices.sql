ALTER TABLE `oauth_device_codes` ADD `device` text;--> statement-breakpoint
ALTER TABLE `oauth_tokens` ADD `device` text;