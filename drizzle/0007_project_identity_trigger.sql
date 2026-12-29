-- Keep the historical identity set from 0006. Only future snapshots change
-- their extraction plan. Materializing prevents SQLite from evaluating the
-- project JSON and its id again for each individual work item.
DROP TRIGGER remember_work_identities;
--> statement-breakpoint
CREATE TRIGGER remember_work_identities AFTER INSERT ON plan_versions
BEGIN
  INSERT INTO work_identities (team, project, node)
  WITH projects AS MATERIALIZED (
    SELECT json_extract(p.value,'$.id') AS project, p.value AS doc
    FROM json_each(NEW.data,'$.projects') p
  )
  SELECT NEW.team, p.project, i.value
  FROM projects p, json_tree(p.doc) n,
       json_each(json_array(json_extract(n.value,'$.id'),
                            coalesce(json_extract(n.value,'$.lineage[0]'),json_extract(n.value,'$.mergedFrom')))) i
  WHERE n.type='object' AND (n.path IN ('$.features','$.rootTasks','$.overheads') OR n.path LIKE '$.features[%].tasks')
    AND i.type='text'
  ON CONFLICT DO NOTHING;
END;
