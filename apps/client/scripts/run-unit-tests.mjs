import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const clientDir = path.resolve(scriptDir, "..");
const srcDir = path.join(clientDir, "src");

// Executed separately via root `npm run test:client-stats` using CommonJS + tsconfig.stats-test.json.
const EXCLUDED_TESTS = new Set([
  "src/features/stats/stats.test.ts",
]);

function collectUnitTests(dir, results = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectUnitTests(fullPath, results);
      continue;
    }
    if (!entry.isFile()) {
      continue;
    }
    if (!entry.name.endsWith(".test.ts") && !entry.name.endsWith(".test.tsx")) {
      continue;
    }
    const relPosix = path.relative(clientDir, fullPath).split(path.sep).join("/");
    if (!EXCLUDED_TESTS.has(relPosix)) {
      results.push(relPosix);
    }
  }
  return results;
}

const explicitArgs = process.argv.slice(2);
const translationTest = "src/i18n/i18n.test.ts";
const targets = explicitArgs.length > 0
  ? explicitArgs
  : [...new Set([translationTest, ...collectUnitTests(srcDir)])].sort((a, b) => a.localeCompare(b));

if (targets.length === 0) {
  console.error("No client unit test files found under src/.");
  process.exit(1);
}

const require = createRequire(import.meta.url);
const tsxPkgPath = require.resolve("tsx/package.json");
const tsxPkg = JSON.parse(fs.readFileSync(tsxPkgPath, "utf8"));
const tsxBinRel = typeof tsxPkg.bin === "string" ? tsxPkg.bin : tsxPkg.bin?.tsx;
if (!tsxBinRel) {
  console.error("Failed to resolve tsx CLI entrypoint.");
  process.exit(1);
}
const tsxCliPath = path.resolve(path.dirname(tsxPkgPath), tsxBinRel);

const result = spawnSync(process.execPath, [tsxCliPath, "--test", ...targets], {
  cwd: clientDir,
  stdio: "inherit",
});

if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status ?? 1);
