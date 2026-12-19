CREATE TABLE `assistant_skills` (
	`owner_id` text NOT NULL,
	`assistant_id` text NOT NULL,
	`skill_id` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`owner_id`, `assistant_id`, `skill_id`),
	FOREIGN KEY (`owner_id`,`assistant_id`) REFERENCES `assistants`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`owner_id`,`skill_id`) REFERENCES `skills`(`owner_id`,`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `assistant_skills_skill_idx` ON `assistant_skills` (`owner_id`,`skill_id`);--> statement-breakpoint
CREATE TABLE `skills` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text NOT NULL,
	`body` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `skills_owner_name_uidx` ON `skills` (`owner_id`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `skills_owner_id_uidx` ON `skills` (`owner_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `assistants_owner_id_uidx` ON `assistants` (`owner_id`,`id`);