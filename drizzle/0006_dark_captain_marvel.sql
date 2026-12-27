CREATE TABLE `work_identities` (
	`team` text NOT NULL,
	`project` text NOT NULL,
	`node` text NOT NULL,
	PRIMARY KEY(`team`, `project`, `node`),
	FOREIGN KEY (`team`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
-- Build once from retained plans. Restrict the JSON paths to work records:
-- dependencies, milestones and phase IDs do not represent work identities.
INSERT INTO work_identities (team, project, node)
SELECT v.team, json_extract(p.value,'$.id'), i.value
FROM plan_versions v, json_each(v.data,'$.projects') p, json_tree(p.value) n,
     json_each(json_array(json_extract(n.value,'$.id'),
                          coalesce(json_extract(n.value,'$.lineage[0]'),json_extract(n.value,'$.mergedFrom')))) i
WHERE n.type='object' AND (n.path IN ('$.features','$.rootTasks','$.overheads') OR n.path LIKE '$.features[%].tasks')
  AND i.type='text'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
CREATE TRIGGER remember_work_identities AFTER INSERT ON plan_versions
BEGIN
  INSERT INTO work_identities (team, project, node)
  SELECT NEW.team, json_extract(p.value,'$.id'), i.value
  FROM json_each(NEW.data,'$.projects') p, json_tree(p.value) n,
       json_each(json_array(json_extract(n.value,'$.id'),
                            coalesce(json_extract(n.value,'$.lineage[0]'),json_extract(n.value,'$.mergedFrom')))) i
  WHERE n.type='object' AND (n.path IN ('$.features','$.rootTasks','$.overheads') OR n.path LIKE '$.features[%].tasks')
    AND i.type='text'
  ON CONFLICT DO NOTHING;
END;
