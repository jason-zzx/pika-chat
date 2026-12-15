CREATE VIRTUAL TABLE `knowledge_search` USING fts5(
  `body`, content='', contentless_delete=1,
  tokenize='unicode61 remove_diacritics 0'
);
--> statement-breakpoint
CREATE TRIGGER `knowledge_chunks_search_ai`
AFTER INSERT ON `assistant_knowledge_chunks`
BEGIN
  INSERT INTO `knowledge_search` (`rowid`, `body`) VALUES (NEW.`id`, split_cjk(NEW.`body`));
END;
--> statement-breakpoint
CREATE TRIGGER `knowledge_chunks_search_ad`
AFTER DELETE ON `assistant_knowledge_chunks`
BEGIN
  DELETE FROM `knowledge_search` WHERE `rowid` = OLD.`id`;
END;
