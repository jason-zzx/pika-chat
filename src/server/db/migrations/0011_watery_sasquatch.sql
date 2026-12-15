CREATE TABLE `assistant_knowledge_chunks` (
	`id` integer PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`start` integer NOT NULL,
	`body` text NOT NULL,
	`locations` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `assistant_knowledge_documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `knowledge_chunks_document_ordinal_idx` ON `assistant_knowledge_chunks` (`document_id`,`ordinal`);--> statement-breakpoint
CREATE TABLE `assistant_knowledge_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`assistant_id` text NOT NULL,
	`file_id` text NOT NULL,
	`coverage` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`assistant_id`) REFERENCES `assistants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `knowledge_documents_assistant_file_idx` ON `assistant_knowledge_documents` (`assistant_id`,`file_id`);--> statement-breakpoint
CREATE INDEX `knowledge_documents_file_idx` ON `assistant_knowledge_documents` (`file_id`);--> statement-breakpoint
ALTER TABLE `assistants` ADD `knowledge_enabled` integer DEFAULT true NOT NULL;