CREATE TABLE `work_heads` (
	`team` text NOT NULL,
	`project` text NOT NULL,
	`task` text NOT NULL,
	`person` text NOT NULL,
	`account` text NOT NULL,
	`stage` text NOT NULL,
	`slot` text NOT NULL,
	`n` integer NOT NULL,
	`first_seq` integer NOT NULL,
	`seq` integer NOT NULL,
	PRIMARY KEY(`team`, `project`, `task`, `person`, `account`, `stage`, `slot`),
	FOREIGN KEY (`team`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `work_heads_by_seq` ON `work_heads` (`team`,`seq`);
--> statement-breakpoint
-- Contributors can jump to their own latest 20 events even if thousands of
-- later submissions came from a different binding for the same person.
CREATE INDEX work_events_by_actor ON work_events (
  team, json_extract(payload,'$.project'), json_extract(payload,'$.task'),
  json_extract(payload,'$.account'), json_extract(payload,'$.person'), seq
) WHERE json_type(payload,'$.archived') IS NULL;
--> statement-breakpoint
-- No old payload is rewritten. Keep all actors separate, including the
-- empty sentinel for unbound records, so visibility follows current grants.
INSERT INTO work_heads
SELECT team, json_extract(payload,'$.project'), json_extract(payload,'$.task'),
       json_extract(payload,'$.person'), coalesce(json_extract(payload,'$.account'),''),
       coalesce(json_extract(payload,'$.stage'),''),
       CASE WHEN json_type(payload,'$.stage') IS NULL THEN json_extract(payload,'$.action')
            ELSE json_extract(payload,'$.day') END,
       count(*), min(seq), max(seq)
FROM work_events WHERE json_type(payload,'$.archived') IS NULL
GROUP BY 1,2,3,4,5,6,7;
--> statement-breakpoint
CREATE TRIGGER index_work_event AFTER INSERT ON work_events
WHEN json_type(NEW.payload,'$.archived') IS NULL
BEGIN
  INSERT INTO work_heads VALUES (
    NEW.team, json_extract(NEW.payload,'$.project'), json_extract(NEW.payload,'$.task'),
    json_extract(NEW.payload,'$.person'), coalesce(json_extract(NEW.payload,'$.account'),''),
    coalesce(json_extract(NEW.payload,'$.stage'),''),
    CASE WHEN json_type(NEW.payload,'$.stage') IS NULL THEN json_extract(NEW.payload,'$.action')
         ELSE json_extract(NEW.payload,'$.day') END,
    1, NEW.seq, NEW.seq
  ) ON CONFLICT(team,project,task,person,account,stage,slot) DO UPDATE SET
    n=n+1, first_seq=min(first_seq,excluded.first_seq), seq=max(seq,excluded.seq);
END;
--> statement-breakpoint
-- 0004 moves a whole task or archives a whole group. Mirror that operation
-- once in the same atomic team update, before 0004 appends any new events.
CREATE TRIGGER move_work_heads BEFORE UPDATE OF work_delta ON teams
WHEN NEW.work_delta IS NOT NULL AND
  (json_extract(NEW.work_delta,'$.archive')=1 OR json_array_length(NEW.work_delta,'$.moves')>0)
BEGIN
  DELETE FROM work_heads WHERE team=OLD.id AND json_extract(NEW.work_delta,'$.archive')=1;
  UPDATE work_heads SET task=json_extract(m.value,'$.to')
    FROM json_each(NEW.work_delta,'$.moves') AS m
    WHERE json_array_length(NEW.work_delta,'$.moves') > 0
      AND team=OLD.id AND project=json_extract(m.value,'$.project')
      AND task=json_extract(m.value,'$.task');
END;
--> statement-breakpoint
CREATE TRIGGER clear_work_heads BEFORE DELETE ON teams
BEGIN
  DELETE FROM work_heads WHERE team=OLD.id;
END;
