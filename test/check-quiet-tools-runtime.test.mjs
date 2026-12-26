import test from "node:test";
import { exerciseLaunchEnvironmentWhitelist } from "../scripts/check-quiet-tools-runtime.mjs";

test(
  "Quiet Tools detects the launch terminal when static paths contain herdr",
  { skip: process.platform === "win32" && "launch commands require a POSIX shell" },
  async () => {
    await exerciseLaunchEnvironmentWhitelist("/tmp/smoke", "/usr/bin:/bin:/opt/herdr/bin");
    await exerciseLaunchEnvironmentWhitelist("/tmp/herdr smoke", "/usr/bin:/bin");
  },
);
