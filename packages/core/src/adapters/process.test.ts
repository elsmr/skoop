import { expect, test } from "bun:test";
import { ownCgroup, statValue } from "./process";

test("a container's cgroup and the installed unit's are skoop's own", () => {
  expect(ownCgroup("0::/\n")).toBe("/");
  const unit = "/user.slice/user-1000.slice/user@1000.service/app.slice/skoop.service";
  expect(ownCgroup(`0::${unit}\n`)).toBe(unit);
});

test("a terminal session's cgroup, or cgroup v1, is not", () => {
  expect(ownCgroup("0::/user.slice/user-1000.slice/session-3.scope\n")).toBeUndefined();
  expect(ownCgroup("12:memory:/\n1:name=systemd:/\n")).toBeUndefined();
});

test("stat values are read by exact key", () => {
  const stat = "anon_thp 4096\nanon 69058560\nfile 789663744\n";
  expect(statValue(stat, "anon")).toBe(69058560);
  expect(statValue("usage_usec 623259888\nuser_usec 1\n", "usage_usec")).toBe(623259888);
  expect(statValue(stat, "shmem")).toBeUndefined();
});
