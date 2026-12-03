import { readFile, writeFile, mkdir, copyFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [loader, texmf, fonts, glue] = await Promise.all([
  readFile(resolve(root, "build/xetex/xetex.js")), readFile(resolve(root, "config/xetex/texmf.cnf"), "utf8"),
  readFile(resolve(root, "config/xetex/fonts.conf"), "utf8"), readFile(resolve(root, "worker/xetex-worker.js")),
]);
const bytes = Buffer.concat([Buffer.from("// XeTeX engine and worker: GNU AGPL-3.0-only; see THIRD-PARTY-NOTICES.md.\n"), loader,
  Buffer.from(`\nconst TEXKIT_TEXMF_CNF = ${JSON.stringify(texmf)};\nconst TEXKIT_FONTS_CONF = ${JSON.stringify(fonts)};\n`), glue]);
const output = resolve(root, "build/cjk");
await mkdir(output, { recursive: true });
await writeFile(resolve(output, "xetex.worker.js"), bytes);
await copyFile(resolve(root, "build/xetex/xetex.wasm"), resolve(output, "xetex.wasm"));
await copyFile(resolve(root, "build/xetex/xelatex.fmt.gz"), resolve(output, "xelatex.fmt.gz"));
console.log(`PASS worker: ${bytes.length} bytes; sha256=${createHash("sha256").update(bytes).digest("hex")}`);
