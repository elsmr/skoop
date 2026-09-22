-- A stored poster is named by its stem now, in `poster`, and the provider URL is not kept.
UPDATE `items` SET `data` = json_set(
  json_remove(`data`, '$.posterFile'),
  '$.poster', substr(json_extract(`data`, '$.posterFile'), 1, instr(json_extract(`data`, '$.posterFile'), '.') - 1)
) WHERE json_type(`data`, '$.posterFile') = 'text';
