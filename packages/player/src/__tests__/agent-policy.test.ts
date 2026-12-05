import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..", "..");

const read = (path: string) => readFileSync(join(root, path), "utf8");

const walk = (dir: string): string[] => {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    const stat = statSync(path);
    if (stat.isDirectory()) files.push(...walk(path));
    else if (entry.endsWith(".ts")) files.push(path);
  }
  return files;
};

describe("agent policy", () => {
  it("keeps opus and flac on the software decoder list", () => {
    const source = read("src/decode/AudioDecoder.ts");
    const match = source.match(
      /private needsSoftwareDecoding[\s\S]*?const transcodingCodecs = \[([\s\S]*?)\];/,
    );
    expect(match, "needsSoftwareDecoding codec list").not.toBeNull();
    const list = match?.[1] ?? "";
    expect(list).toMatch(/"opus"/);
    expect(list).toMatch(/"flac"/);
  });

  it("caps playback rate at 2x for every source", () => {
    const source = read("src/render/MoviElement.ts");
    const match = source.match(
      /private getMaxAllowedRate\(\): number \{([\s\S]*?)\n  \}/,
    );
    expect(match, "getMaxAllowedRate").not.toBeNull();
    expect(match?.[1]).toMatch(/return 2;/);
    expect(source).not.toContain("tops out at 1.5x");
  });

  it("routes logs through Logger", () => {
    const offenders: string[] = [];
    for (const file of walk(join(root, "src"))) {
      if (file.endsWith(`${join("src", "utils", "Logger.ts")}`)) continue;
      if (file.includes(`${join("src", "__tests__")}`)) continue;
      const text = readFileSync(file, "utf8");
      if (/console\.(log|debug|info|warn|error|trace)\(/.test(text)) {
        offenders.push(file.slice(root.length + 1));
      }
    }
    expect(offenders).toEqual([]);
  });

  it("does not ship a player AGENTS.md", () => {
    expect(existsSync(join(root, "AGENTS.md"))).toBe(false);
    const pkg = JSON.parse(read("package.json")) as { files?: string[] };
    expect(pkg.files ?? []).not.toContain("AGENTS.md");
    expect(read("README.md")).not.toContain("](./AGENTS.md)");
  });
});
