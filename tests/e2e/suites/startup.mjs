import assert from "node:assert/strict";

export async function run(ctx) {
  const { time, actionEval } = ctx;

  await time("startup: missing data initializes from the live layout", async () => {
    const result = await actionEval("startup.missingData", `
      const adapter = app.vault.adapter;
      const dir = ".obsidian/plugins/omux";
      const dataPath = dir + "/data.json";
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      await app.plugins.disablePlugin("omux");
      await wait(350);
      for (const file of (await adapter.list(dir)).files ?? []) {
        const name = file.split("/").pop() ?? "";
        if (name === "data.json" || name.startsWith("data.json.backup-")) await adapter.remove(file);
      }
      if (await adapter.exists(".obsidian/workspaces.json")) await adapter.remove(".obsidian/workspaces.json");
      await app.plugins.enablePlugin("omux");
      for (let i = 0; i < 240; i += 1) {
        if (app.plugins.plugins.omux?.initialized) break;
        await wait(25);
      }
      await wait(250);
      const p = app.plugins.plugins.omux;
      const dataExists = await adapter.exists(dataPath);
      const data = dataExists ? JSON.parse(await adapter.read(dataPath)) : null;
      const backups = ((await adapter.list(dir)).files ?? []).filter((file) => file.includes("data.json.backup-")).length;
      const errors = JSON.parse(p.getErrorBundle()).entries.filter((entry) => entry.level === "error").length;
      return {
        ready: !!p?.initialized,
        workspaces: p?.workspaces?.names?.length ?? 0,
        presets: p?.sidebars?.presetNames?.length ?? 0,
        version: data?.version ?? null,
        dataExists,
        backups,
        errors,
      };
    `);
    assert.equal(result.ready, true);
    assert.ok(result.workspaces > 0);
    assert.ok(result.presets > 0);
    assert.equal(result.dataExists, true);
    assert.equal(result.version, 4);
    assert.equal(result.backups, 0);
    assert.equal(result.errors, 0);
  });

  await time("startup: corrupt data backs up and regenerates", async () => {
    const result = await actionEval("startup.corruptData", `
      const adapter = app.vault.adapter;
      const dir = ".obsidian/plugins/omux";
      const dataPath = dir + "/data.json";
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      await app.plugins.disablePlugin("omux");
      await wait(350);
      for (const file of (await adapter.list(dir)).files ?? []) {
        if ((file.split("/").pop() ?? "").startsWith("data.json.backup-")) await adapter.remove(file);
      }
      await adapter.write(dataPath, "{corrupt");
      await app.plugins.enablePlugin("omux");
      for (let i = 0; i < 240; i += 1) {
        if (app.plugins.plugins.omux?.initialized) break;
        await wait(25);
      }
      await wait(250);
      const p = app.plugins.plugins.omux;
      const data = JSON.parse(await adapter.read(dataPath));
      const backups = ((await adapter.list(dir)).files ?? []).filter((file) => file.includes("data.json.backup-"));
      const backupText = backups[0] ? await adapter.read(backups[0]) : null;
      const errors = JSON.parse(p.getErrorBundle()).entries
        .filter((entry) => entry.level === "error")
        .map((entry) => entry.event);
      return {
        ready: !!p?.initialized,
        workspaces: p?.workspaces?.names?.length ?? 0,
        presets: p?.sidebars?.presetNames?.length ?? 0,
        version: data?.version ?? null,
        backups: backups.length,
        backupText,
        errors,
      };
    `);
    assert.equal(result.ready, true);
    assert.ok(result.workspaces > 0);
    assert.ok(result.presets > 0);
    assert.equal(result.version, 4);
    assert.equal(result.backups, 1);
    assert.equal(result.backupText, "{corrupt");
    assert.ok(result.errors.includes("corrupt data"), `errors: ${JSON.stringify(result.errors)}`);
  });

  await time("startup: normal reload stays quiet when debug logging is off", async () => {
    const result = await actionEval("startup.quietReload", `
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      await app.plugins.disablePlugin("omux");
      await wait(350);
      await app.plugins.enablePlugin("omux");
      for (let i = 0; i < 240; i += 1) {
        if (app.plugins.plugins.omux?.initialized) break;
        await wait(25);
      }
      await wait(150);
      const p = app.plugins.plugins.omux;
      const entries = JSON.parse(p.getErrorBundle()).entries;
      return {
        ready: !!p?.initialized,
        errors: entries.filter((entry) => entry.level === "error").length,
        traceEvents: entries.filter((entry) => ["startup timings", "startup commit complete", "startup capture", "apply timings", "sidebar-open"].includes(entry.event)).length,
        workspaces: p?.workspaces?.names?.length ?? 0,
        presets: p?.sidebars?.presetNames?.length ?? 0,
      };
    `);
    assert.equal(result.ready, true);
    assert.ok(result.workspaces > 0);
    assert.ok(result.presets > 0);
    assert.equal(result.errors, 0);
    assert.equal(result.traceEvents, 0);
  });
}
