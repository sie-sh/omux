import assert from "node:assert/strict";
import { assertLiveConsistency } from "../../support/live-oracle.mjs";

export async function run(ctx) {
  const { time, actionEval } = ctx;

  await time("startup: missing/corrupt recovery and quiet reload preserve consistent state", async () => {
    const missing = await actionEval("startup.missingData", `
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
    assert.equal(missing.ready, true);
    assert.ok(missing.workspaces > 0);
    assert.ok(missing.presets > 0);
    assert.equal(missing.dataExists, true);
    assert.equal(missing.version, 4);
    assert.equal(missing.backups, 0);
    assert.equal(missing.errors, 0);
    await assertLiveConsistency(ctx, { focus: "any" }, "startup.missingData");

    const corrupt = await actionEval("startup.corruptData", `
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
      const errors = JSON.parse(p.getErrorBundle()).entries.filter((entry) => entry.level === "error").map((entry) => entry.event);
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
    assert.equal(corrupt.ready, true);
    assert.ok(corrupt.workspaces > 0);
    assert.ok(corrupt.presets > 0);
    assert.equal(corrupt.version, 4);
    assert.equal(corrupt.backups, 1);
    assert.equal(corrupt.backupText, "{corrupt");
    assert.ok(corrupt.errors.includes("corrupt data"), `errors: ${JSON.stringify(corrupt.errors)}`);
    await assertLiveConsistency(ctx, { focus: "any", allowErrors: 1, expectedErrors: 1 }, "startup.corruptData");

    const quiet = await actionEval("startup.quietReload", `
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
    assert.equal(quiet.ready, true);
    assert.ok(quiet.workspaces > 0);
    assert.ok(quiet.presets > 0);
    assert.equal(quiet.errors, 0);
    assert.equal(quiet.traceEvents, 0);
    await assertLiveConsistency(ctx, { focus: "any" }, "startup.quietReload");
  });
}
