CREATE TABLE `oauth_clients` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text,
	`redirect_uris` text NOT NULL,
	`client_uri` text,
	`logo_uri` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`used_at` integer
);
