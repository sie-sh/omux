import fs from "node:fs";
import path from "node:path";
import { createObsidianHarness, ROOT } from "../support/obsidian-harness.mjs";
import { createReporter } from "../support/reporter.mjs";

export async function createE2EHarness() {
  const mode = process.env.E2E_LAUNCH || "headless";
  const reporter = createReporter();
  const session = createObsidianHarness({
    tempPrefix: "omux-obs-e2e-",
    mode,
    prepareVault: ({ vault, usingTempVault, copyPlugin }) => {
      if (usingTempVault) {
        fs.mkdirSync(path.join(vault, ".obsidian", "plugins", "omux"), { recursive: true });
        fs.writeFileSync(path.join(vault, ".obsidian", "app.json"), "{}\n");
        for (const name of ["Welcome", "Alpha", "Beta", "Gamma", "Delta"]) {
          fs.writeFileSync(path.join(vault, `${name}.md`), `# ${name}\n\nBody of ${name}.\n`);
        }
      }
      copyPlugin(vault);
    },
  });
  session.startObsidian();
  await session.waitFor(async () => fs.existsSync(path.join(session.rt, ".obsidian-cli.sock")), 30000, "Obsidian CLI socket");
  await session.sleep(400);
  return {
    ...session,
    ...reporter,
    mode,
    fs,
    path,
    ROOT,
  };
}
