CREATE TABLE `skill_resources` (
	`owner_id` text NOT NULL,
	`skill_id` text NOT NULL,
	`path` text NOT NULL,
	`text` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`owner_id`, `skill_id`, `path`),
	FOREIGN KEY (`owner_id`,`skill_id`) REFERENCES `skills`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade
);
