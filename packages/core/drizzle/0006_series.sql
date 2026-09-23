-- Shows are series: an item's kind, the library root and an indexer's kinds and category.
UPDATE `items` SET `data` = json_set(`data`, '$.kind', 'series') WHERE json_extract(`data`, '$.kind') = 'show';--> statement-breakpoint
UPDATE `settings` SET `value` = json_remove(json_set(`value`, '$.series', json_extract(`value`, '$.shows')), '$.shows')
  WHERE `key` = 'library' AND json_type(`value`, '$.shows') IS NOT NULL;--> statement-breakpoint
UPDATE `indexers` SET `spec` = json_set(`spec`, '$.kinds', (
  SELECT json_group_array(CASE value WHEN 'show' THEN 'series' ELSE value END) FROM json_each(`spec`, '$.kinds')
)) WHERE json_type(`spec`, '$.kinds') = 'array';--> statement-breakpoint
UPDATE `indexers` SET `spec` = json_remove(json_set(`spec`, '$.cat.series', json_extract(`spec`, '$.cat.show')), '$.cat.show')
  WHERE json_type(`spec`, '$.cat.show') IS NOT NULL;
