import json
import sqlite3
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import production as ops


class Operations(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = root = Path(tmp.name)
        self.file = root / "data/plans.sqlite"
        self.file.parent.mkdir()
        self.site = {"instance": "23625bba-c7de-42d0-8efe-425de801e099"}
        ops.write_json(root / "site.json", self.site)

        with closing(sqlite3.connect(self.file)) as db:
            db.executescript("""
                PRAGMA journal_mode=WAL;
                PRAGMA application_id=1398296881;
                CREATE TABLE applied(name TEXT PRIMARY KEY);
                CREATE TABLE security(id TEXT PRIMARY KEY, value TEXT, expiry INTEGER);
                INSERT INTO applied VALUES ('0000.sql');
                CREATE TABLE plan_versions(id TEXT PRIMARY KEY, data TEXT);
                INSERT INTO plan_versions VALUES ('first','原计划');
            """)
            db.execute("INSERT INTO security VALUES ('database-instance',?,0)",(self.site["instance"],))
            db.commit()
        for name in ("old","new"):
            release = root / "releases" / name
            (release / "drizzle").mkdir(parents=True)
            (release / "drizzle/0000.sql").write_text("SELECT 1;")
            (release / "portable").mkdir()
            (release / "portable/unified.mjs").write_text("// app "+name)
            ops.seal(release)
            version = ops.digest(release/"manifest.json")[:16]
            setattr(self,name,version)
            release.rename(release.parent/version)
        ops.write_json(root / "state.json", {"current": self.old, "previous": None})

    def test_restore_history_and_reject_tampering(self):
        with closing(sqlite3.connect(self.file)) as db:
            db.execute("INSERT INTO plan_versions VALUES ('next','新计划')")
            db.commit()
            snap = ops.backup(self.root, "test")
        other = self.root / "restored.sqlite"
        ops.restore_copy(self.root, snap, other)
        with closing(sqlite3.connect(other)) as restored:
            self.assertEqual(restored.execute("SELECT count(*) FROM plan_versions").fetchone()[0], 2)
        with self.assertRaises(Exception):
            ops.restore_copy(self.root, snap, self.file)
        snap.write_bytes(snap.read_bytes()+b"bad")
        with self.assertRaises(Exception):
            ops.restore_copy(self.root, snap, self.root / "bad.sqlite")
        self.assertFalse((self.root / "bad.sqlite").exists())

    def test_restore_rejects_unverified_sidecar(self):
        snapshot = ops.backup(self.root, "test")
        Path(str(snapshot) + "-wal").write_bytes(b"changed")
        with self.assertRaisesRegex(RuntimeError, "日志"):
            ops.restore_copy(self.root, snapshot, self.root / "unsafe.sqlite")

    def test_stage_is_a_copy_and_rejects_local_files(self):
        source = self.root / "source"
        web = source / "public-site"
        for name in ("portable/unified.mjs", "node_modules/zod/index.js", "public-site/index.html",
                     "data/plans.sqlite", "docs/unknown.txt", "drizzle/0000.sql"):
            f = source / name
            f.parent.mkdir(exist_ok=True, parents=True)
            f.write_text("baked")
        index = '<script src="/assets/index-abc.js"></script><link href="/assets/index-abc.css">'
        (web / "index.html").write_text(index)
        (web / "assets").mkdir()
        for asset in ("assets/index-abc.js", "assets/index-abc.css", "api-guide.md", "shixu-planner.zip"):
            with self.assertRaisesRegex(RuntimeError, "构建"):
                ops.stage(self.root, source, web)
            (web / asset).write_text("baked")
        version = ops.stage(self.root, source, web)
        (web / "index.html").write_text("edited")
        (source / "portable/unified.mjs").write_text("edited")
        app = ops.verify_release(self.root, version)
        self.assertEqual((app / "portable/web/index.html").read_text(), index)
        self.assertFalse((app / "data").exists())
        (web / "unexpected.key").write_text("fixture")
        with self.assertRaisesRegex(RuntimeError, "运行文件"):
            ops.stage(self.root, source, web)
        with self.assertRaisesRegex(RuntimeError, "开发树"):
            ops.stage(source / "prod", source, web)

    def test_watch_backup_and_recovery(self):
        with patch.object(ops, "probe", return_value={"status":"ok"}):
            ops.watch(self.root)
            ops.watch(self.root)
        self.assertEqual(len(list((self.root/"backups").glob("*-daily.sqlite"))),1)
        with patch.object(ops, "probe", side_effect=TimeoutError()),patch.object(ops,"launch") as kick:
            for _ in range(4):
                ops.watch(self.root)
            kick.assert_called_once_with("kickstart", "-k", ops.DOMAIN + "/" + ops.LABEL)

    def test_foreign_instance(self):
        ops.write_json(self.root/"site.json",{"instance":"wrong"})
        with self.assertRaises(Exception):
            ops.backup(self.root,"test")

    def test_rollback_keeps_new_writes(self):
        with patch.object(ops,"stop_service"), patch.object(ops,"start_service") as start:
            ops.activate(self.root,self.new)
            with closing(sqlite3.connect(self.file)) as db:
                db.execute("INSERT INTO plan_versions VALUES ('next','new')")
                db.commit()
            ops.activate(self.root,self.old)
            self.assertEqual(start.call_count,2)
            with closing(sqlite3.connect(self.file)) as db:
                self.assertEqual(db.execute("SELECT count(*) FROM plan_versions").fetchone()[0],2)

    def test_failed_start_returns_to_old_program(self):
        with patch.object(ops,"stop_service"), patch.object(ops,"start_service",side_effect=[RuntimeError("unhealthy"),None]) as start:
            with self.assertRaises(RuntimeError):
                ops.activate(self.root,self.new)
            self.assertEqual(start.call_count,2)
            self.assertEqual(json.loads((self.root/"state.json").read_text())["current"],self.old)

    def test_reject_modified_or_older_release_before_downtime(self):
        with patch.object(ops,"stop_service") as stop:
            with closing(sqlite3.connect(self.file)) as db:
                db.execute("INSERT INTO applied VALUES ('0001.sql')")
                db.commit()
            with self.assertRaises(Exception):
                ops.activate(self.root,self.new)
            (self.root/"releases"/self.new/"portable/unified.mjs").write_text("// edited")
            with self.assertRaises(Exception):
                ops.verify_release(self.root,self.new)
            stop.assert_not_called()

    def test_damaged_current_can_still_switch_to_good_version(self):
        (self.root / "releases" / self.old / "portable/unified.mjs").unlink()
        with patch.object(ops,"stop_service"),patch.object(ops,"start_service"):
            ops.activate(self.root,self.new)
        self.assertEqual(ops.read(self.root/"state.json")["current"],self.new)

    def test_no_downgrade_after_committed_migration(self):
        def migrated_then_failed(root):
            with closing(sqlite3.connect(self.file)) as db:
                db.execute("INSERT INTO applied VALUES ('0001.sql')")
                db.commit()
            raise RuntimeError("probe failed")
        with patch.object(ops,"stop_service") as stop,patch.object(ops,"start_service",migrated_then_failed):
            with self.assertRaisesRegex(RuntimeError,"禁止自动降级"):
                ops.activate(self.root,self.new)
            stop.assert_called_once()
        self.assertEqual(ops.read(self.root/"state.json")["current"],self.new)

    def test_watchdog_needs_consecutive_failures_and_cools_down(self):
        state={}
        self.assertFalse(ops.restart_due(state,False,2000))
        self.assertFalse(ops.restart_due(state,True,2060))
        self.assertFalse(ops.restart_due(state,False,2120))
        self.assertFalse(ops.restart_due(state,False,2180))
        self.assertTrue(ops.restart_due(state,False,2240))
        for now in (2300,2360,2420):
            self.assertFalse(ops.restart_due(state,False,now))


if __name__=="__main__":
    unittest.main()
