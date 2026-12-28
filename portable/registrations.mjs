// Approval is local to the standalone identity provider. Pending credentials
// have a separate namespace, so existing login and password-reset paths ignore them.
import { owner } from "./factory.mjs";
import { check } from "../src/server/validate.ts";

const requestFields = `json_extract(value,'$.user.id') AS id,
  json_extract(value,'$.user.name') AS name,
  upper(substr(json_extract(value,'$.digest'),1,8)) AS reference, json_extract(value,'$.note') AS note, json_extract(value,'$.at') AS at, expiry`;

export function reviewRequests(db, session, form) {
  const { mode, id, group, revision } = form;
  return db.transaction((sql) => {
    const now = Date.now();
    check(
      session &&
        sql
          .prepare("SELECT 1 FROM security WHERE id=? AND value=? AND expiry>?")
          .get("session-" + session, owner.id, now),
      "请重新登录管理员账号",
      403,
    );
    if (mode === "registrationRequests") {
      sql
        .prepare(
          "DELETE FROM security WHERE (id LIKE 'signup-%' OR id LIKE 'review-result-%') AND expiry<=?",
        )
        .run(now);
      return {
        requests: sql
          .prepare(
            `SELECT ${requestFields} FROM security WHERE id LIKE 'signup-%' ORDER BY expiry,id`,
          )
          .all(),
      };
    }
    const approve = mode === "approveRegistration";
    const fields = approve
      ? ["mode", "id", "group", "revision"]
      : ["mode", "id"];
    check(
      (approve || mode === "rejectRegistration") &&
        typeof id === "string" &&
        id &&
        Object.keys(form).every((key) => fields.includes(key)),
      "请核对注册申请",
    );
    const row = sql
      .prepare(
        "SELECT id,value,expiry FROM security WHERE id LIKE 'signup-%' AND expiry>? AND json_extract(value,'$.user.id')=?",
      )
      .get(now, id);
    check(row, "申请已处理或已过期，请刷新列表", 409);
    const { user, salt, hash, digest } = JSON.parse(row.value);
    if (approve) {
      check(
        typeof group === "string" &&
          group &&
          /^[1-9]\d*$/.test(revision) &&
          Number.isSafeInteger(Number(revision)),
        "请选择工作组和有效版本",
      );
      const team = sql
        .prepare("SELECT members,history,revision FROM teams WHERE id=?")
        .get(group);
      check(
        team && team.revision === Number(revision),
        "工作组已更新，请刷新后核对",
        409,
      );
      const members = JSON.parse(team.members);
      check(
        members.some((m) => m.id === owner.id),
        "请选择管理员已加入的工作组",
        403,
      );

      check(
        sql
          .prepare("INSERT OR IGNORE INTO security VALUES (?,?,0)")
          .run(
            "account-" + user.name.toLowerCase(),
            JSON.stringify({ user, salt, hash }),
          ).changes,
        "该账号已注册，请刷新后核对",
        409,
      );
      const history = [
        {
          by: owner.name,
          at: now,
          action: "同意注册 · " + user.name + " · 只读",
        },
        ...JSON.parse(team.history),
      ].slice(0, 100);
      // Do not write data or work_delta: these trigger project and ledger snapshots.
      check(
        sql
          .prepare(
            "UPDATE teams SET members=json_insert(members,'$[#]',json(?)),history=?,revision=revision+1 WHERE id=? AND revision=?",
          )
          .run(
            JSON.stringify({ ...user, manager: false, projects: [] }),
            JSON.stringify(history),
            group,
            team.revision,
          ).changes,
        "工作组已更新",
        409,
      );
    }
    sql.prepare("DELETE FROM security WHERE id=?").run(row.id);
    // The receipt is not an account/session. Retain only the decision until expiry.
    sql
      .prepare("INSERT INTO security VALUES (?,?,?)")
      .run(
        "review-result-" + digest,
        approve ? "approved" : "rejected",
        row.expiry,
      );
    return { ok: true };
  });
}
