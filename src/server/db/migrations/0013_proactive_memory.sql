ALTER TABLE `assistants` ADD `memory_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `assistant_memory_changes` ADD `proactive` integer DEFAULT false NOT NULL;