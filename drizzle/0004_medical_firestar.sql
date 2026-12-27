CREATE TABLE `work_events` (
	`team` text NOT NULL,
	`seq` integer NOT NULL,
	`payload` text NOT NULL,
	PRIMARY KEY(`team`, `seq`),
	FOREIGN KEY (`team`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `work_events_active` ON `work_events` (`team`,`seq`) WHERE json_type("work_events"."payload", '$.archived') IS NULL;--> statement-breakpoint
ALTER TABLE `teams` ADD `work_delta` text;
--> statement-breakpoint
-- Never turn an invalid event into a missing entry. Check the 0003 wire
-- format for both the backfill and every subsequent append.
CREATE TRIGGER validate_work_event BEFORE INSERT ON work_events
BEGIN
  SELECT CASE WHEN NOT json_valid(NEW.payload) THEN RAISE(ABORT, '台账事件无法解析')
    WHEN NOT coalesce(
      json_type(NEW.payload) = 'object'
      AND json_type(NEW.payload, '$.project') = 'text' AND json_extract(NEW.payload, '$.project') <> ''
      AND json_type(NEW.payload, '$.task') = 'text' AND json_extract(NEW.payload, '$.task') <> ''
      AND json_type(NEW.payload, '$.person') = 'text'
      AND json_type(NEW.payload, '$.title') = 'text' AND json_extract(NEW.payload, '$.title') <> ''
      AND json_type(NEW.payload, '$.action') = 'text' AND json_extract(NEW.payload, '$.action') <> ''
      AND json_type(NEW.payload, '$.by') = 'text'
      AND json_type(NEW.payload, '$.at') = 'integer' AND json_extract(NEW.payload, '$.at') >= 0
      AND json_extract(NEW.payload, '$.day') GLOB '20??-??-??'
      AND date(json_extract(NEW.payload, '$.day'), '+0 days') = json_extract(NEW.payload, '$.day')
      AND (json_type(NEW.payload, '$.account') IS NULL OR
           (json_type(NEW.payload, '$.account') = 'text' AND json_extract(NEW.payload, '$.account') <> ''))
      AND (json_type(NEW.payload, '$.archived') IS NULL OR json_type(NEW.payload, '$.archived') = 'true')
      AND ((json_type(NEW.payload, '$.stage') IS NULL AND json_type(NEW.payload, '$.days') IS NULL)
           OR (json_extract(NEW.payload, '$.stage') IN ('development', 'repair', 'overhead')
               AND json_type(NEW.payload, '$.days') IN ('integer', 'real')
               AND json_extract(NEW.payload, '$.days') BETWEEN 0 AND 3000
               AND round(json_extract(NEW.payload, '$.days'), 2) = json_extract(NEW.payload, '$.days')))
      AND NOT EXISTS (
        SELECT 1 FROM json_each(NEW.payload)
        GROUP BY key HAVING count(*) > 1 OR key NOT IN
          ('project','task','person','title','action','by','at','day','account','archived','stage','days')
      ), 0) THEN RAISE(ABORT, '台账事件格式不受支持，请核对数据库版本和备份') END;
END;
--> statement-breakpoint
-- This one-off trigger moves every array entry under the same statement as
-- its removal. The original array position, not clock time, orders corrections.
CREATE TRIGGER migrate_work_events BEFORE UPDATE OF work ON teams
BEGIN
  SELECT CASE WHEN NOT json_valid(OLD.work) THEN RAISE(ABORT, '旧台账无法解析')
    WHEN OLD.work <> '{}' AND NOT coalesce(
      json_type(OLD.work) = 'object' AND json_extract(OLD.work, '$.version') = 1
      AND json_type(OLD.work, '$.version') = 'integer'
      AND json_type(OLD.work, '$.links') = 'array'
      AND json_type(OLD.work, '$.progress') = 'array'
      AND (json_type(OLD.work, '$.events') IS NULL OR json_type(OLD.work, '$.events') = 'array')
      AND NOT EXISTS (
        SELECT 1 FROM json_each(OLD.work)
        GROUP BY key HAVING count(*) > 1 OR key NOT IN ('version','links','progress','events')
      ), 0) THEN RAISE(ABORT, '旧台账格式不受支持，请核对数据库版本和备份') END;

  INSERT INTO work_events (team, seq, payload)
    SELECT OLD.id, e.key, CASE WHEN e.type = 'object' THEN e.value ELSE RAISE(ABORT, '旧台账事件异常') END
    FROM json_each(OLD.work, '$.events') AS e;
END;
--> statement-breakpoint
UPDATE teams SET work = CASE
  WHEN NOT json_valid(work) THEN work
  WHEN json_type(work, '$.events') IS NULL THEN work
  ELSE json_remove(work, '$.events') END;
--> statement-breakpoint
DROP TRIGGER migrate_work_events;
--> statement-breakpoint
-- Let task history page backwards without scanning other projects.
CREATE INDEX work_events_by_task ON work_events (
  team, json_extract(payload,'$.project'), json_extract(payload,'$.task'), seq
) WHERE json_type(payload,'$.archived') IS NULL;
--> statement-breakpoint
-- An already running 0003 server must not create a second source of truth
-- or edit a plan without processing its existing ledger.
CREATE TRIGGER reject_inline_events BEFORE UPDATE OF work ON teams
WHEN json_type(NEW.work, '$.events') IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, '台账已升级，请重启旧版服务');
END;
--> statement-breakpoint
CREATE TRIGGER protect_work_events BEFORE UPDATE OF data ON teams
WHEN NEW.work_delta IS NULL AND EXISTS (SELECT 1 FROM work_events WHERE team = OLD.id)
BEGIN
  SELECT RAISE(ABORT, '台账已升级，请重启旧版服务');
END;
--> statement-breakpoint
-- The revision-guarded UPDATE is the only commit point on SQLite and D1.
-- Archive and move only live rows; a restored plan may reuse a historical ID.
CREATE TRIGGER apply_work_delta AFTER UPDATE OF work_delta ON teams
WHEN NEW.work_delta IS NOT NULL
BEGIN
  SELECT CASE WHEN NOT coalesce(
    json_type(NEW.work_delta) = 'object'
    AND (json_type(NEW.work_delta, '$.archive') IS NULL OR json_type(NEW.work_delta, '$.archive') = 'true')
    AND (json_type(NEW.work_delta, '$.moves') IS NULL OR json_type(NEW.work_delta, '$.moves') = 'array')
    AND (json_type(NEW.work_delta, '$.append') IS NULL OR json_type(NEW.work_delta, '$.append') = 'array')
    AND NOT EXISTS (SELECT 1 FROM json_each(NEW.work_delta) WHERE key NOT IN ('archive','moves','append'))
    AND NOT EXISTS (
      SELECT 1 FROM json_each(NEW.work_delta, '$.moves') AS m
      WHERE m.type <> 'object' OR NOT coalesce(
        json_type(m.value, '$.project') = 'text' AND json_extract(m.value, '$.project') <> ''
        AND json_type(m.value, '$.task') = 'text' AND json_extract(m.value, '$.task') <> ''
        AND json_type(m.value, '$.to') = 'text' AND json_extract(m.value, '$.to') <> '', 0)
    ), 0) THEN RAISE(ABORT, '台账增量无效') END;

  UPDATE work_events SET payload = json_set(payload, '$.archived', json('true'))
    WHERE json_extract(NEW.work_delta, '$.archive') = 1
      AND team = NEW.id AND json_type(payload, '$.archived') IS NULL;

  UPDATE work_events SET payload = json_set(payload, '$.task', json_extract(m.value, '$.to'))
    FROM json_each(NEW.work_delta, '$.moves') AS m
    WHERE json_array_length(NEW.work_delta, '$.moves') > 0
      AND team = NEW.id AND json_type(payload, '$.archived') IS NULL
      AND json_extract(payload, '$.project') = json_extract(m.value, '$.project')
      AND json_extract(payload, '$.task') = json_extract(m.value, '$.task');

  INSERT INTO work_events (team, seq, payload)
    SELECT NEW.id, base.n + e.key,
      CASE WHEN e.type = 'object' THEN e.value ELSE RAISE(ABORT, '台账事件异常') END
    FROM (SELECT coalesce(max(seq), -1) + 1 AS n FROM work_events WHERE team = NEW.id) AS base,
      json_each(NEW.work_delta, '$.append') AS e;

  UPDATE teams SET work_delta = NULL WHERE id = NEW.id;
END;
