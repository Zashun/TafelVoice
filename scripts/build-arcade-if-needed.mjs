import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const rootDir = process.cwd();
const outputIndex = path.join(rootDir, "public", "arcade", "index.html");
const watchPaths = [
  path.join(rootDir, "arcade", "src"),
  path.join(rootDir, "arcade", "index.html"),
  path.join(rootDir, "arcade", "package.json"),
  path.join(rootDir, "arcade", "tsconfig.json"),
  path.join(rootDir, "arcade", "vite.config.ts"),
];

function getLatestMtimeMs(targetPath) {
  if (!fs.existsSync(targetPath)) return 0;
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) return stat.mtimeMs;
  if (!stat.isDirectory()) return 0;

  let latest = stat.mtimeMs;
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    const childPath = path.join(targetPath, entry.name);
    const childMtime = getLatestMtimeMs(childPath);
    if (childMtime > latest) latest = childMtime;
  }
  return latest;
}

function needsRebuild() {
  if (process.env.FORCE_ARCADE_BUILD === "1") return true;
  if (!fs.existsSync(outputIndex)) return true;

  const builtMtime = fs.statSync(outputIndex).mtimeMs;
  for (const p of watchPaths) {
    if (getLatestMtimeMs(p) > builtMtime) {
      return true;
    }
  }
  return false;
}

if (needsRebuild()) {
  console.log("[arcade:build] Changes detected (or missing build) — building TafelArcade...");
  execSync("npm --prefix arcade run build", {
    stdio: "inherit",
    cwd: rootDir,
  });
} else {
  console.log("[arcade:build] Up to date — skipping TafelArcade rebuild.");
}
