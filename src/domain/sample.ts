import { official, type Data, type Feature, type Project } from "./plan.ts";
const day = (d: number) => (d ? "2027-01-" + String(d).padStart(2, "0") : "");
export function sample(): Data {
  const people = [
    "林晓",
    "陈宇",
    "周宁",
    "许然",
    "张明",
    "苏晴",
    "王磊",
    "方晨",
  ].map((name, i) => ({
    name,
    id: "p" + i,
    color: [0, 1, 2, 3, 4, 5, 6, 7][i],
    role: [
      "产品经理",
      "前端工程师",
      "后端工程师",
      "交互设计师",
      "系统工程师",
      "测试工程师",
      "算法工程师",
      "嵌入式工程师",
    ][i],
    rate: 1,
    windows: i === 6 ? [{ from: day(18), to: day(22), rate: 0.5 }] : [],
  }));
  function feature(
    id: string,
    name: string,
    color: number,
    list: [string, number, number, number, number?][],
  ): Feature {
    return {
      id,
      name,
      color,
      tasks: list.map(([name, person, start, days, rate = 1], i) => ({
        name,
        id: id + "t" + i,
        owner: person < 0 ? "" : "p" + person,
        start: day(start),
        days,
        rate,
      })),
    };
  }
  function project(id: string, name: string, features: Feature[]): Project {
    return {
      id,
      name,
      from: day(4),
      to: day(29),
      features,
      phases: ["需求分析", "设计开发", "联调测试", "上线交付"].map(
        (name, i) => ({
          name,
          date: day([4, 9, 18, 25][i]),
          id: id + "s" + i,
          color: i,
        }),
      ),
      marks: ["需求冻结", "开发完成", "版本发布"].map((name, i) => ({
        name,
        date: day([8, 15, 28][i]),
        color: i,
        id: id + "m" + i,
      })),
    };
  }
  return {
    people,
    calendar: official(),
    projects: [
      project("alpha", "智能座舱 2.0", [
        feature("a", "用户与账号", 0, [
          ["账号体系设计", 0, 4, 4],
          ["登录与鉴权", 2, 6, 4],
          ["个人中心开发", 1, 11, 5],
          ["账号联调测试", 5, 18, 4],
        ]),
        feature("b", "智能导航", 1, [
          ["地图引擎接入", 4, 5, 4],
          ["路线规划算法", 6, 8, 3, 0.5],
          ["导航界面开发", 1, 14, 4],
          ["语音导航联调", 7, 19, 4],
        ]),
        feature("c", "多媒体系统", 2, [
          ["播放器交互设计", 3, 4, 5],
          ["音频服务接入", 7, 11, 5],
          ["蓝牙连接优化", 4, 14, 4],
          ["多媒体稳定性测试", 5, 0, 3],
        ]),
        feature("d", "车辆控制", 3, [
          ["车控接口定义", 2, 13, 3],
          ["车况同步服务", -1, 0, 5],
          ["车控功能验收", -1, 0, 2],
        ]),
      ]),
      project("beta", "车联服务平台", [
        feature("e", "设备管理", 2, [
          ["设备注册服务", 2, 11, 3, 0.5],
          ["在线状态同步", 4, 18, 5],
        ]),
      ]),
      project("gamma", "移动端互联", [
        feature("f", "互联应用", 1, [
          ["消息推送接入", 2, 11, 1, 0.5],
          ["首页交互开发", 3, 11, 5],
        ]),
      ]),
    ],
  };
}
