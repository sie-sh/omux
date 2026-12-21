import fs from "node:fs";
import path from "node:path";
import { createObsidianHarness } from "../support/obsidian-harness.mjs";
import { createReporter } from "../support/reporter.mjs";
import { installPageHelpers } from "./support/page.mjs";
import { setupSidebar } from "./support/setup.mjs";

const PLUGIN_ID = "omux";
const TEST_PLUGIN_ID = "sidebar-test-views";

export async function createSidebarHarness() {
  const reporter = createReporter();
  const session = createObsidianHarness({
    tempPrefix: "omux-sidebar-verify-",
    prepareVault: ({ vault, copyPlugin }) => {
      fs.mkdirSync(path.join(vault, ".obsidian", "plugins", PLUGIN_ID), { recursive: true });
      fs.mkdirSync(path.join(vault, ".obsidian", "plugins", TEST_PLUGIN_ID), { recursive: true });
      fs.writeFileSync(path.join(vault, ".obsidian", "app.json"), "{}\n");
      for (const name of ["Welcome", "Alpha", "Beta", "Gamma"]) {
        fs.writeFileSync(path.join(vault, `${name}.md`), `# ${name}\n\nBody.\n`);
      }
      copyPlugin(vault);
      fs.writeFileSync(path.join(vault, ".obsidian", "plugins", TEST_PLUGIN_ID, "manifest.json"), JSON.stringify({
        id: TEST_PLUGIN_ID,
        name: "Sidebar Test Views",
        version: "1.0.0",
        minAppVersion: "1.0.0",
        description: "Synthetic third-party sidebar views for Omux verification.",
        author: "omux-tests",
        isDesktopOnly: true,
      }));
      fs.writeFileSync(path.join(vault, ".obsidian", "plugins", TEST_PLUGIN_ID, "main.js"), `
const { Plugin, ItemView } = require("obsidian");
class TestView extends ItemView {
  constructor(leaf, type) { super(leaf); this.type = type; }
  getViewType() { return this.type; }
  getDisplayText() { return this.type; }
  getIcon() { return "lucide-box"; }
  async onOpen() {}
  async onClose() {}
}
class FocusStealView extends TestView {
  async onOpen() {
    setTimeout(() => {
      try { this.app.workspace.setActiveLeaf(this.leaf, { focus: false }); } catch (e) {}
    }, 25);
  }
}
module.exports = class SidebarTestViews extends Plugin {
  async onload() {
    this.registerView("test-a", (leaf) => new TestView(leaf, "test-a"));
    this.registerView("test-b", (leaf) => new TestView(leaf, "test-b"));
    this.registerView("test-focus-steal", (leaf) => new FocusStealView(leaf, "test-focus-steal"));
  }
};
`);
      fs.writeFileSync(
        path.join(vault, ".obsidian", "community-plugins.json"),
        JSON.stringify([PLUGIN_ID, TEST_PLUGIN_ID]),
      );
    },
  });

  session.startObsidian();
  await session.waitFor(async () => fs.existsSync(path.join(session.rt, ".obsidian-cli.sock")), 30000, "CLI socket");
  await session.sleep(400);
  const before = await session.waitFor(async () => {
    try {
      const out = session.cli(["plugins:restrict"]);
      return out === "on" || out === "off" ? out : null;
    } catch {
      return null;
    }
  }, 30000, "CLI ready");
  if (before === "on") {
    const out = session.cli(["plugins:restrict", "off"]);
    reporter.assert(/Restricted mode disabled/.test(out), `plugins:restrict off failed: ${out}`);
    await session.sleep(1500);
  }
  await session.waitFor(async () => {
    try {
      const info = session.cli(["plugin", `id=${PLUGIN_ID}`]);
      if (!/(^|\n)enabled\ttrue(\n|$)/.test(info)) return null;
      const ready = await session.evalJs(`
        const p = app.plugins.plugins.omux;
        const t = app.plugins.plugins["${TEST_PLUGIN_ID}"];
        return !!(p?.initialized && t && app.viewRegistry?.viewByType?.["test-a"]);
      `);
      return ready ? info : null;
    } catch {
      return null;
    }
  }, 30000, "omux + test views ready");
  reporter.pass("Isolated Obsidian and Omux sidebar test harness ready");

  await installPageHelpers(session);
  const setup = await setupSidebar(session);
  reporter.assert(setup.ok && setup.active === "file", `sidebar setup failed: ${JSON.stringify(setup)}`);

  return { ...session, ...reporter, setup };
}
