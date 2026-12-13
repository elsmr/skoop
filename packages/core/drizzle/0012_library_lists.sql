-- A library kind holds a list of roots, one per drive.
UPDATE `settings` SET `value` = json_set(`value`, '$.movies', json_array(json_extract(`value`, '$.movies')))
  WHERE `key` = 'library' AND json_type(`value`, '$.movies') = 'text';--> statement-breakpoint
UPDATE `settings` SET `value` = json_set(`value`, '$.series', json_array(json_extract(`value`, '$.series')))
  WHERE `key` = 'library' AND json_type(`value`, '$.series') = 'text';
