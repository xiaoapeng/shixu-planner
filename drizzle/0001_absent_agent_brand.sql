CREATE TABLE `plan_versions` (
	`team` text NOT NULL,
	`revision` integer NOT NULL,
	`data` text NOT NULL,
	`by` text NOT NULL,
	`at` integer NOT NULL,
	`reason` text NOT NULL,
	PRIMARY KEY(`team`, `revision`),
	FOREIGN KEY (`team`) REFERENCES `teams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
-- Older groups have no recoverable snapshots. Record their actual revision
-- without inventing the author or creation time of the original plan.
INSERT INTO plan_versions (team, revision, data, "by", "at", reason)
SELECT id, revision, data, '系统', unixepoch() * 1000, '升级时的计划'
FROM teams;
--> statement-breakpoint
CREATE TRIGGER initial_plan_version AFTER INSERT ON teams
BEGIN
  INSERT INTO plan_versions (team, revision, data, "by", "at", reason)
  VALUES (NEW.id, NEW.revision, NEW.data,
          coalesce(json_extract(NEW.members, '$[0].name'), '系统'),
          unixepoch() * 1000, '初始计划');
END;
--> statement-breakpoint
-- A plan write explicitly includes data, even if a review changes no fields.
-- Membership changes only update members, revision and history.
CREATE TRIGGER save_plan_version AFTER UPDATE OF data ON teams
BEGIN
  INSERT INTO plan_versions (team, revision, data, "by", "at", reason)
  VALUES (NEW.id, NEW.revision, NEW.data,
          json_extract(NEW.history, '$[0].by'),
          json_extract(NEW.history, '$[0].at'),
          json_extract(NEW.history, '$[0].action'));
END;
