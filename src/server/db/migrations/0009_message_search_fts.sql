CREATE VIRTUAL TABLE `message_search` USING fts5(
  `body`,
  content='',
  contentless_delete=1,
  tokenize='unicode61 remove_diacritics 0'
);
--> statement-breakpoint
INSERT INTO `message_search` (`rowid`, `body`)
SELECT `rowid`, search_index_text(`parts`) FROM `chat_messages`;
--> statement-breakpoint
CREATE TRIGGER `chat_messages_search_ai`
AFTER INSERT ON `chat_messages`
BEGIN
  INSERT INTO `message_search` (`rowid`, `body`)
  VALUES (NEW.`rowid`, search_index_text(NEW.`parts`));
END;
--> statement-breakpoint
CREATE TRIGGER `chat_messages_search_au`
AFTER UPDATE OF `parts` ON `chat_messages`
BEGIN
  DELETE FROM `message_search` WHERE `rowid` = OLD.`rowid`;
  INSERT INTO `message_search` (`rowid`, `body`)
  VALUES (NEW.`rowid`, search_index_text(NEW.`parts`));
END;
--> statement-breakpoint
CREATE TRIGGER `chat_messages_search_ad`
AFTER DELETE ON `chat_messages`
BEGIN
  DELETE FROM `message_search` WHERE `rowid` = OLD.`rowid`;
END;
