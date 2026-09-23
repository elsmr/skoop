-- A follow's pinned profile is named like the flag that sets it: --quality.
ALTER TABLE `follows` RENAME COLUMN `profile` TO `quality`;
