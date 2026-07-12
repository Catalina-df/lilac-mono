import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { env, parseCoreConfig } from "@stanley2058/lilac-utils";

import { createToolBridgePluginManager } from "./create-plugin-manager";

const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";
const originalCompatibleProvider = structuredClone(env.providers.openaiCompatible);

describe("tool-bridge plugin manager construction", () => {
  let tmpRoot: string | undefined;
  const servers: Bun.Server<unknown>[] = [];

  afterEach(async () => {
    for (const server of servers.splice(0)) server.stop(true);
    if (tmpRoot) await fs.rm(tmpRoot, { recursive: true, force: true });
    tmpRoot = undefined;
    Object.assign(env.providers.openaiCompatible, originalCompatibleProvider);
  });

  it("preserves standalone bridge Generate construction and list behavior", async () => {
    // Given
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "lilac-tool-bridge-"));
    const manager = createToolBridgePluginManager({
      dataDir: path.join(tmpRoot, "data"),
    });

    // When
    await manager.init();
    const generate = manager.getLevel2Tools().find((tool) => tool.id === "generate");

    // Then
    expect(generate).toBeDefined();
    expect(Array.isArray(await generate?.list())).toBe(true);

    await manager.destroy();
  });

  it("routes compatible images through the standalone bridge plugin manager", async () => {
    // Given
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "lilac-tool-bridge-compatible-"));
    let body: unknown;
    const server = Bun.serve({
      port: 0,
      async fetch(request) {
        body = await request.json();
        return Response.json({ data: [{ b64_json: PNG_BASE64 }] });
      },
    });
    servers.push(server);
    Object.assign(env.providers.openaiCompatible, {
      apiKey: "compatible-key",
      baseUrl: `http://127.0.0.1:${server.port}/v1`,
    });
    const config = await parseCoreConfig({
      configVersion: 2,
      tools: { generate: { image: { provider: "openai-compatible" } } },
    });
    const manager = createToolBridgePluginManager({
      dataDir: path.join(tmpRoot, "data"),
      getConfig: async () => config,
    });
    await manager.init();
    const generate = manager.getLevel2Tools().find((tool) => tool.id === "generate");

    try {
      // When
      const result = await generate?.call("generate.image", {
        prompt: "standalone compatible route",
        model: "gpt-image-2",
        outputDir: path.join(tmpRoot, "output"),
      });

      // Then
      expect(body).toMatchObject({
        model: "gpt-image-2",
        prompt: "standalone compatible route",
      });
      expect(result).toMatchObject({ ok: true, model: "gpt-image-2" });
    } finally {
      await manager.destroy();
    }
  });

  it("propagates a rejected standalone bridge config getter from Generate", async () => {
    // Given
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "lilac-tool-bridge-"));
    const config = await parseCoreConfig({ configVersion: 2 });
    const configError = new Error("invalid bridge config");
    let rejected = false;
    const manager = createToolBridgePluginManager({
      dataDir: path.join(tmpRoot, "data"),
      getConfig: async () => {
        if (rejected) throw configError;
        return config;
      },
    });
    await manager.init();
    const generate = manager.getLevel2Tools().find((tool) => tool.id === "generate");
    rejected = true;

    // When / Then
    await expect(generate?.list()).rejects.toBe(configError);

    await manager.destroy();
  });
});
