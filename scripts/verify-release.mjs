import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { extname, join, relative, resolve, sep } from "node:path";

const directory = "dist";
const entryFile = `${directory}/index.html`;
const contentTypes = {
  ".css": ["text/css"],
  ".html": ["text/html"],
  ".js": ["text/javascript", "application/javascript"],
  ".mjs": ["text/javascript", "application/javascript"],
  ".svg": ["image/svg+xml"],
  ".txt": ["text/plain"],
  ".xml": ["text/xml", "application/xml"],
};

function checksum(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function writeManifest() {
  const root = resolve(directory);
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.isDirectory()) continue;
    const path = relative(root, join(entry.parentPath, entry.name));
    if (!entry.isFile()) throw new Error(`File della build non regolare: ${path}`);
    files.push(`${directory}/${path.split(sep).join("/")}`);
  }
  if (!files.includes(entryFile)) throw new Error(`File mancante: ${entryFile}`);
  for (const file of files.sort()) {
    const body = await readFile(file);
    console.log(JSON.stringify({ file, bytes: body.length, sha256: checksum(body) }));
  }
}

async function readManifest(filename) {
  const lines = (await readFile(filename, "utf8")).trim().split(/\r?\n/);
  const entries = lines.map((line) => JSON.parse(line));
  const files = new Set();
  for (const entry of entries) {
    const { file, bytes, sha256 } = entry ?? {};
    if (typeof file !== "string" || !file.startsWith(`${directory}/`)) {
      throw new Error(`Percorso non valido nel manifest: ${file}`);
    }
    const segments = file.split("/");
    if (segments.some((segment) => !segment || segment === "." || segment === ".." || segment.includes("\\"))) {
      throw new Error(`Percorso non valido nel manifest: ${file}`);
    }
    if (files.has(file) || !Number.isSafeInteger(bytes) || bytes < 0 ||
        typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) {
      throw new Error(`Record del manifest non valido: ${file}`);
    }
    files.add(file);
  }
  if (!files.has(entryFile)) throw new Error(`File mancante nel manifest: ${entryFile}`);
  return entries;
}

async function verifyFile(origin, { file, bytes, sha256 }) {
  const path = file === entryFile ? "/" : file.split("/").slice(1).map(encodeURIComponent).join("/");
  const url = new URL(path, origin);
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(20_000) });
  if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
  const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const allowedTypes = contentTypes[extname(file)];
  if (allowedTypes && !allowedTypes.includes(contentType)) {
    throw new Error(`Content-Type ${contentType ?? "assente"}, atteso ${allowedTypes.join(" o ")}`);
  }
  const body = Buffer.from(await response.arrayBuffer());
  const actualHash = checksum(body);
  if (body.length !== bytes || actualHash !== sha256) {
    throw new Error(`${body.length} byte, SHA-256 ${actualHash}, attesi ${bytes} byte e ${sha256}`);
  }
  console.log(`OK ${url.href} ${bytes} byte SHA-256 ${sha256}`);
}

async function check(originInput, filename) {
  const origin = new URL(originInput);
  if (origin.protocol !== "https:" || origin.pathname !== "/" || origin.username || origin.password || origin.search || origin.hash) {
    throw new Error("Indicare l'origine HTTPS del sito, senza percorso, credenziali, query o frammento");
  }
  const entries = await readManifest(filename);
  const results = await Promise.allSettled(entries.map((entry) => verifyFile(origin, entry)));
  const failures = results.flatMap((result, index) => result.status === "rejected"
    ? [`${entries[index].file}: ${result.reason.message}`]
    : []);
  if (failures.length) throw new Error(failures.join("\n"));
}

const [command, ...args] = process.argv.slice(2);
try {
  if (command === "manifest" && args.length === 0) {
    await writeManifest();
  } else if (command === "check" && args.length === 2) {
    await check(...args);
  } else {
    throw new Error("Uso: node scripts/verify-release.mjs manifest | check <origine HTTPS> <manifest.jsonl>");
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
