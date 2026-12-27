CREATE TABLE `first_baselines` (
	`team` text NOT NULL,
	`node` text NOT NULL,
	`revision` integer NOT NULL,
	`baseline` text NOT NULL,
	PRIMARY KEY(`team`, `node`),
	FOREIGN KEY (`team`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
-- Only explicit promises count. Extract from each small node rather than
-- re-parsing the full snapshot for every matching path. Revisions can have gaps.
INSERT INTO first_baselines (team, node, revision, baseline)
SELECT v.team, json_extract(n.value, '$.id'), v.revision, json_extract(n.value, '$.baseline')
FROM plan_versions v, json_tree(v.data, '$.projects') AS n
WHERE instr(v.data, '"baseline"') > 0 AND n.type = 'object'
  AND json_type(n.value, '$.baseline') = 'text'
ON CONFLICT(team, node) DO UPDATE SET
  revision = excluded.revision, baseline = excluded.baseline
WHERE excluded.revision < first_baselines.revision;
--> statement-breakpoint
-- Every new snapshot is appended at a strictly increasing team revision.
-- Keep the original even after a baseline correction or node removal.
CREATE TRIGGER remember_first_baselines AFTER INSERT ON plan_versions
WHEN instr(NEW.data, '"baseline"') > 0
BEGIN
  INSERT INTO first_baselines (team, node, revision, baseline)
  SELECT NEW.team, json_extract(n.value, '$.id'), NEW.revision, json_extract(n.value, '$.baseline')
  FROM json_tree(NEW.data, '$.projects') AS n
  WHERE n.type = 'object' AND json_type(n.value, '$.baseline') = 'text'
  ON CONFLICT(team, node) DO NOTHING;
END;
