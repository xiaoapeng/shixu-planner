"""Local macOS release manager. Only 'stage' reads a development tree."""
import argparse
from contextlib import closing
import datetime as dt
import fcntl
import hashlib
import http.client
import itertools
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import tempfile
import time

ROOT = Path.home() / "Library/Application Support/Shixu"
LABEL = "local.shixu.unified"
DOMAIN = f"gui/{os.getuid()}"
PLIST = Path.home() / "Library/LaunchAgents" / (LABEL + ".plist")
APP_ID = 0x53585131


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def read(path):
    return json.loads(path.read_text(encoding="utf8"))


def write_json(path, value):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        f.write(json.dumps(value, sort_keys=True).encode())
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, path)


def digest(path):
    sha = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            sha.update(chunk)
    return sha.hexdigest()


def manifest(directory):
    result = {}
    for path in sorted(directory.rglob("*")):
        require(not path.is_symlink(), "发布目录不允许符号链接")
        if path.is_file() and path != directory / "manifest.json":
            result[str(path.relative_to(directory))] = digest(path)
    return result


def seal(directory):
    write_json(directory / "manifest.json", manifest(directory))


def verify_release(root, version):
    require(isinstance(version, str) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}", version),
            "未找到可用的版本号")
    folder = root / "releases" / version
    require(not folder.is_symlink() and (folder / "portable/unified.mjs").is_file()
            and digest(folder / "manifest.json")[:16] == version
            and manifest(folder) == read(folder / "manifest.json"), "发布文件不完整或已被改动")
    return folder


def verify_web(web):
    index = web / "index.html"
    require(index.is_file(), "缺少独立版构建")
    files = re.findall(r"""(?:src|href)=["']/(assets/[\w.-]+\.(?:js|css))["']""",
                       index.read_text(encoding="utf8"))
    require({Path(name).suffix for name in files} == {".js", ".css"}, "独立版构建缺少首页脚本或样式引用")
    for name in files + ["api-guide.md", "shixu-planner.zip"]:
        path = web / name
        require(path.is_file() and path.stat().st_size, "独立版构建缺少文件或文件为空：" + name)


def stage(root, source, web):
    source, web = source.resolve(), web.resolve()
    require(source not in root.resolve().parents and source != root.resolve(), "生产目录不能位于开发树内")
    releases = root / "releases"
    releases.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=releases) as tmp:
        out = Path(tmp) / "app"
        # Only the executable module graph, baked assets and the runtime dependency.
        for pattern in ("package.json", "portable/*.mjs", "src/server/**/*.ts",
                        "src/server/**/*.mjs", "src/runtime.ts", "src/domain/**/*.ts", "drizzle/*.sql"):
            for path in source.glob(pattern):
                if path.name in ("build.mjs", "docs.mjs"):
                    continue
                dest = out / path.relative_to(source)
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(path, dest)
        for src, dest in ((web, "portable/web"), (source / "node_modules/zod", "node_modules/zod")):
            shutil.copytree(src, out / dest, symlinks=True)
        require(not any(p.suffix in {".sqlite", ".pem", ".key", ".token"} or p.name.startswith(".env")
                        for p in out.rglob("*")), "构建夹带本地运行文件")
        seal(out)
        verify_web(out / "portable/web")
        version = digest(out / "manifest.json")[:16]
        if not (releases / version).exists():
            out.rename(releases / version)
        verify_release(root, version)
        return version


def reader(path, frozen=False):
    query = "?mode=ro&immutable=1" if frozen else "?mode=ro"
    return closing(sqlite3.connect(path.resolve().as_uri() + query, uri=True))


def validate(db, instance):
    require(db.execute("PRAGMA application_id").fetchone()[0] == APP_ID and
            db.execute("SELECT value FROM security WHERE id='database-instance'").fetchone()
            == (instance,), "数据库不属于该实例")


def integrity(db):
    require(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)] and
            not db.execute("PRAGMA foreign_key_check").fetchone(), "数据库完整性验证失败")


def copy_database(source, target, instance=None, *, frozen=False):
    """Back up a consistent read transaction, including any committed WAL frames."""
    require(not any(Path(str(target) + s).exists() for s in ("", "-wal", "-shm", "-journal")),
            "目标文件已存在，禁止覆盖")
    with reader(source, frozen) as db:
        db.execute("BEGIN")
        if instance:
            validate(db, instance)
        fd = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        os.close(fd)
        try:
            with closing(sqlite3.connect(target)) as copy:
                db.backup(copy)
                integrity(copy)
                if instance:
                    validate(copy, instance)
                require(all(a == b for a, b in itertools.zip_longest(db.iterdump(), copy.iterdump())),
                        "备份与原库不一致")
        except BaseException:
            target.unlink(missing_ok=True)
            raise


def backup(root, reason):
    directory = root / "backups"
    directory.mkdir(mode=0o700, exist_ok=True)
    instance = read(root / "site.json")["instance"]
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    path = directory / f"{stamp}-{reason}.sqlite"
    copy_database(root / "data/plans.sqlite", path, instance)
    write_json(path.with_suffix(".json"), dict(instance=instance, sha256=digest(path),
                                               version=read(root / "state.json")["current"]))
    return path


def restore_copy(root, snapshot, destination):
    meta = read(snapshot.with_suffix(".json"))
    instance = read(root / "site.json")["instance"]
    require(meta["instance"] == instance and digest(snapshot) == meta["sha256"],
            "备份归属或校验和不匹配")
    for suffix in ("-wal", "-journal"):
        journal = Path(str(snapshot) + suffix)
        require(not journal.exists() or journal.stat().st_size == 0, "备份旁存在未校验日志")
    copy_database(snapshot, destination, instance, frozen=True)


def check_schema(root, release):
    with reader(root / "data/plans.sqlite") as db:
        validate(db, read(root / "site.json")["instance"])
        applied = [r[0] for r in db.execute("SELECT name FROM applied ORDER BY name")]
    available = sorted(f.name for f in (release / "drizzle").glob("*.sql"))
    require(applied and available[:len(applied)] == applied, "版本不支持当前数据库，拒绝降级或跳过迁移")
    return len(available) - len(applied)


def probe(version, legacy=False):
    conn = http.client.HTTPConnection("127.0.0.1", 8787, timeout=4)
    try:
        conn.request("GET", "/login" if legacy else "/healthz")
        response = conn.getresponse()
        body = response.read(65536)
        if legacy:
            require(response.status == 200 and "时序" in body.decode(), "旧版入口异常")
            return {"ok": True, "status": "legacy", "release": version}
        report = json.loads(body)
        require(report["release"] == version and report["ok"] and response.status == 200,
                "工作台版本或状态异常")
        return report
    finally:
        conn.close()


def launch(*args):
    subprocess.run(["/bin/launchctl", *args], check=True, timeout=30)


def stop_service():
    target = DOMAIN + "/" + LABEL
    if subprocess.run(["/bin/launchctl", "print", target], capture_output=True).returncode == 0:
        launch("bootout", target)


def start_service(root):
    version = read(root / "state.json")["current"]
    legacy = version == read(root / "site.json").get("legacy")
    launch("bootstrap", DOMAIN, str(PLIST))
    for _ in range(50):
        time.sleep(.25)
        try:
            if probe(version, legacy)["status"] in ("ok", "legacy"):
                return
        except (OSError, RuntimeError, ValueError, http.client.HTTPException):
            pass
    raise RuntimeError("新版入口未就绪")


def upgrade_copy(root, release, file, *, legacy=False):
    # Run the actual Node migration code. No network listeners or user requests.
    site = read(root / "site.json")
    program = """
        import {connect} from "./portable/sqlite.mjs";
        const [filename,instanceId,legacy]=process.argv.slice(1);
        for(let pass=0;pass<2;pass++){
          const db=connect(filename,{requireExisting:true,instanceId,
             allowLegacy:pass===0 && legacy==="yes"});
          if(db.instanceId!==instanceId) throw Error("数据库升级身份不匹配");
          db.close();
        }
    """
    subprocess.run([site["node"], "--experimental-strip-types", "--input-type=module",
                    "-e", program, str(file.resolve()), site["instance"], "yes" if legacy else "no"],
                   cwd=release, env={"PATH": "/opt/homebrew/bin:/usr/bin:/bin"}, check=True)
    with reader(file) as db:
        validate(db, site["instance"])
        integrity(db)


def activate(root, version):
    state = read(root / "state.json")
    old = state["current"]
    require(version != old, "已运行该版本")
    release = verify_release(root, version)
    if check_schema(root, release):
        with tempfile.TemporaryDirectory(dir=root) as temp:
            trial = Path(temp) / "upgrade.sqlite"
            copy_database(root / "data/plans.sqlite", trial, read(root / "site.json")["instance"])
            upgrade_copy(root, release, trial)
    stop_service()
    try:
        backup(root, "switch")
        write_json(root / "state.json", {"current": version, "previous": old})
        start_service(root)
    except BaseException:
        if read(root / "state.json")["current"] != old:
            # Never take down the only compatible program after a committed
            # migration. Preserve every later write, even if a probe failed.
            try:
                check_schema(root, verify_release(root, old))
            except Exception as error:
                raise RuntimeError("旧程序不完整或不兼容，保留当前服务和数据库，禁止自动降级") from error
            stop_service()
            write_json(root / "state.json", state)
        start_service(root)
        raise


def restart_due(state, healthy, now):
    state["failures"] = state.get("failures", 0) + 1 if not healthy else 0
    if state["failures"] < 3 or now - state.get("lastRestart", 0) < 600:
        return False
    state.update(lastRestart=now, failures=0)
    return True


def watch(root):
    """Called periodically by launchd, even if the Node event loop is blocked."""
    path = root / "monitor.json"
    state = read(path) if path.exists() else {}
    now = int(time.time())
    version = read(root / "state.json")["current"]
    if state.get("version") != version:
        state.update(failures=0, version=version)
    previous = state.get("status")
    try:
        report = probe(version, version == read(root / "site.json").get("legacy"))
        state.update(report=report, status=report["status"])
    except (OSError, ValueError, KeyError, RuntimeError, http.client.HTTPException):
        state.update(report=None, status="unreachable")
    if previous != state["status"]:
        print("时序状态", version, state["status"], flush=True)
    restart = restart_due(state, state["status"] != "unreachable", now)
    state["checked"] = now
    write_json(path, state)
    if restart:
        print("连续三次未通过健康检查，重启统一服务", flush=True)
        launch("kickstart", "-k", DOMAIN + "/" + LABEL)
    if now - state.get("lastBackup", 0) >= 86400:
        try:
            file = backup(root, "daily")
        except Exception:
            state.update(backupFailed=now)
            write_json(path, state)
            raise
        state.pop("backupFailed", None)
        state.update(lastBackup=now, backup=file.name)
        write_json(path, state)


def serve(root):
    site = read(root / "site.json")
    version = read(root / "state.json")["current"]
    release = verify_release(root, version)
    check_schema(root, release)
    env = dict(PATH="/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin",
               HOME=str(Path.home()), SHIXU_AUTH="local", SHIXU_RELEASE=version,
               SHIXU_DB=str(root / "data/plans.sqlite"), SHIXU_INSTANCE_ID=site["instance"])
    node = site["node"]
    os.chdir(release)
    os.execve(node, [node, "--experimental-strip-types", str(release / "portable/unified.mjs"),
                     site["ip"], site["address"], site["hostname"],
                     str(root / "tls/fullchain.pem"), str(root / "tls/privkey.key")], env)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=ROOT)
    commands = parser.add_subparsers(dest="command", required=True)
    stage_cmd = commands.add_parser("stage")
    stage_cmd.add_argument("--web", type=Path, required=True)
    commands.add_parser("deploy").add_argument("version")
    restore = commands.add_parser("restore-copy")
    restore.add_argument("snapshot", type=Path)
    restore.add_argument("destination", type=Path)
    for name in ("serve", "backup", "watch", "rollback", "status"):
        commands.add_parser(name)
    args = parser.parse_args()
    root = args.root.resolve()
    if args.command == "stage":
        print(stage(root, Path(__file__).resolve().parents[1], args.web))
        return
    if args.command == "serve":
        serve(root)
        return
    if args.command == "status":
        state = read(root / "state.json")
        state["monitor"] = read(root / "monitor.json") if (root / "monitor.json").exists() else None
        print(json.dumps(state, indent=2))
        return
    if args.command == "restore-copy":
        restore_copy(root, args.snapshot, args.destination)
        return
    with (root / "maintenance.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if args.command == "backup":
            print(backup(root, "manual"))
        else:
            require(root == ROOT.resolve(), "仅允许在已安装的生产目录管理服务")
            if args.command == "watch":
                watch(root)
            else:
                target = args.version if args.command == "deploy" else read(root / "state.json")["previous"]
                activate(root, target)


if __name__ == "__main__":
    main()
