CREATE TABLE `assistant_memories` (
	`id` text PRIMARY KEY NOT NULL,
	`assistant_id` text NOT NULL,
	`content` text NOT NULL,
	`source_message_id` text,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`assistant_id`) REFERENCES `assistants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_message_id`) REFERENCES `chat_messages`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `assistant_memories_content_idx` ON `assistant_memories` (`assistant_id`,`content`);--> statement-breakpoint
CREATE INDEX `assistant_memories_source_idx` ON `assistant_memories` (`source_message_id`);--> statement-breakpoint
CREATE TABLE `assistant_memory_changes` (
	`id` text PRIMARY KEY NOT NULL,
	`assistant_id` text NOT NULL,
	`assistant_message_id` text NOT NULL,
	`tool_call_id` text NOT NULL,
	`action` text NOT NULL,
	`memory_id` text NOT NULL,
	`version` integer NOT NULL,
	`previous_content` text,
	`previous_source_message_id` text,
	`previous_created_at` integer,
	`status` text DEFAULT 'applied' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`assistant_id`) REFERENCES `assistants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assistant_message_id`) REFERENCES `chat_messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`previous_source_message_id`) REFERENCES `chat_messages`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `assistant_memory_changes_call_idx` ON `assistant_memory_changes` (`assistant_message_id`,`tool_call_id`);--> statement-breakpoint
CREATE INDEX `assistant_memory_changes_target_idx` ON `assistant_memory_changes` (`assistant_id`,`memory_id`);--> statement-breakpoint
CREATE INDEX `assistant_memory_changes_source_idx` ON `assistant_memory_changes` (`previous_source_message_id`);--> statement-breakpoint
CREATE INDEX `assistant_memory_changes_expiry_idx` ON `assistant_memory_changes` (`created_at`);--> statement-breakpoint
ALTER TABLE `assistants` ADD `memory_enabled` integer DEFAULT true NOT NULL;