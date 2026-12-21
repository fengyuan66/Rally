/**
 * localmap-rendersaver experiment (DOCUMENTATION/brainstorming_feature_lists.md).
 *
 *   npm run localmap:extract -- --region victoria
 *
 * Cuts one region out of Protomaps' daily world map (OpenStreetMap data, about
 * 140 GB) and writes it as a single PMTiles file the browser can draw from:
 * public/localmap/<region>.pmtiles. It reads only the parts of the world file
 * that cover the region, using HTTP range requests, so Victoria costs about
 * 14 MB of download, not 140 GB.
 *
 *   --region <id>    a lib/placeRegions.ts id
 *   --build <date>   a Protomaps build such as 20261220; default is the newest
 *   --maxzoom <n>    default 15, the world file's own limit
 *
 * Format reference: https://github.com/protomaps/PMTiles/blob/main/spec/v3/spec.md
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";
import { PLACE_REGIONS } from "../../lib/placeRegions.ts";

const BUILDS = "https://build.protomaps.com";
const OUT_DIR = join(import.meta.dirname, "../../public/localmap");
// A reader fetches the header and root directory in one 16 KiB request.
const ROOT_BUDGET = 16_384 - 127;
// Neighbouring tiles closer than this in the world file are fetched together.
const MERGE_GAP = 64 * 1024;

interface Entry {
  tileId: number;
  offset: number;
  length: number;
  runLength: number;
}

const { values } = parseArgs({
  options: {
    region: { type: "string" },
    build: { type: "string" },
    maxzoom: { type: "string", default: "15" },
  },
});
const region = PLACE_REGIONS.find((r) => r.id === values.region);
if (!region) {
  console.error(`--region must be one of: ${PLACE_REGIONS.map((r) => r.id).join(", ")}`);
  process.exit(1);
}

const url = values.build ? `${BUILDS}/${values.build}.pmtiles` : await newestBuild();
let requests = 0;
let downloaded = 0;

async function range(offset: number, length: number): Promise<Buffer> {
  for (let attempt = 0; ; attempt++) {
    try {
      requests++;
      const response = await fetch(url, { headers: { range: `bytes=${offset}-${offset + length - 1}` } });
      if (response.status !== 206) throw new Error(`HTTP ${response.status}`);
      const bytes = Buffer.from(await response.arrayBuffer());
      downloaded += bytes.length;
      return bytes;
    } catch (error) {
      if (attempt >= 4) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
    }
  }
}

/** Builds are kept for a week; the newest one may still be uploading. */
async function newestBuild(): Promise<string> {
  for (let daysAgo = 0; daysAgo < 8; daysAgo++) {
    const date = new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10).replaceAll("-", "");
    const candidate = `${BUILDS}/${date}.pmtiles`;
    const response = await fetch(candidate, { method: "HEAD" });
    if (response.ok) return candidate;
  }
  throw new Error("No Protomaps build found in the last week");
}

// --- PMTiles directories -----------------------------------------------------

function readVarint(bytes: Buffer, cursor: { pos: number }): number {
  let result = 0;
  let shift = 1;
  for (;;) {
    const byte = bytes[cursor.pos++];
    result += (byte & 0x7f) * shift;
    if (!(byte & 0x80)) return result;
    shift *= 128;
  }
}

function writeVarint(out: number[], value: number) {
  while (value >= 0x80) {
    out.push((value % 0x80) | 0x80);
    value = Math.floor(value / 0x80);
  }
  out.push(value);
}

function parseDirectory(compressed: Buffer): Entry[] {
  const bytes = gunzipSync(compressed);
  const cursor = { pos: 0 };
  const count = readVarint(bytes, cursor);
  const entries: Entry[] = Array.from({ length: count }, () => ({ tileId: 0, offset: 0, length: 0, runLength: 0 }));
  let tileId = 0;
  for (const e of entries) e.tileId = tileId += readVarint(bytes, cursor);
  for (const e of entries) e.runLength = readVarint(bytes, cursor);
  for (const e of entries) e.length = readVarint(bytes, cursor);
  entries.forEach((e, i) => {
    const value = readVarint(bytes, cursor);
    e.offset = value === 0 && i > 0 ? entries[i - 1].offset + entries[i - 1].length : value - 1;
  });
  return entries;
}

function serializeDirectory(entries: Entry[]): Buffer {
  const out: number[] = [];
  writeVarint(out, entries.length);
  let previous = 0;
  for (const e of entries) {
    writeVarint(out, e.tileId - previous);
    previous = e.tileId;
  }
  for (const e of entries) writeVarint(out, e.runLength);
  for (const e of entries) writeVarint(out, e.length);
  entries.forEach((e, i) => {
    const follows = i > 0 && e.offset === entries[i - 1].offset + entries[i - 1].length;
    writeVarint(out, follows ? 0 : e.offset + 1);
  });
  return gzipSync(Buffer.from(out));
}

/** The spec's Hilbert-curve tile id. */
function tileId(z: number, x: number, y: number): number {
  let id = (4 ** z - 1) / 3;
  for (let s = 2 ** (z - 1); s >= 1; s /= 2) {
    const rx = x & s ? 1 : 0;
    const ry = y & s ? 1 : 0;
    id += s * s * ((3 * rx) ^ ry);
    if (!ry) {
      if (rx) {
        x = s - 1 - (x & (s - 1));
        y = s - 1 - (y & (s - 1));
      }
      [x, y] = [y, x];
    }
    x &= s - 1;
    y &= s - 1;
  }
  return id;
}

function findEntry(entries: Entry[], id: number): Entry | undefined {
  let lo = 0;
  let hi = entries.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (entries[mid].tileId <= id) lo = mid + 1;
    else hi = mid - 1;
  }
  return entries[hi];
}

// --- Read the world file's index for the region -------------------------------

const header = await range(0, 127);
if (header.toString("ascii", 0, 7) !== "PMTiles" || header[7] !== 3) throw new Error("Not a PMTiles v3 file");
// parseDirectory and the copied metadata both assume gzip.
if (header[97] !== 2) throw new Error("Expected gzip-compressed directories in the world file");
const u64 = (at: number) => Number(header.readBigUInt64LE(at));
const root = parseDirectory(await range(u64(8), u64(16)));
const metadata = await range(u64(24), u64(32));
const leafBase = u64(40);
const dataBase = u64(56);
const maxzoom = Math.min(Number(values.maxzoom), header[101]);

const leaves = new Map<number, Promise<Entry[]>>();
async function lookup(id: number): Promise<Entry | undefined> {
  let entry = findEntry(root, id);
  while (entry && entry.runLength === 0) {
    const leafOffset = entry.offset;
    if (!leaves.has(leafOffset)) leaves.set(leafOffset, range(leafBase + leafOffset, entry.length).then(parseDirectory));
    entry = findEntry(await leaves.get(leafOffset)!, id);
  }
  return entry && id < entry.tileId + entry.runLength ? entry : undefined;
}

const { south, west, north, east } = region.bounds;
const wanted: { id: number; source: Entry }[] = [];
for (let z = 0; z <= maxzoom; z++) {
  const n = 2 ** z;
  const tx = (lng: number) => Math.min(n - 1, Math.floor(((lng + 180) / 360) * n));
  const ty = (lat: number) => {
    const rad = (lat * Math.PI) / 180;
    return Math.min(n - 1, Math.floor(((1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2) * n));
  };
  for (let x = tx(west); x <= tx(east); x++) {
    for (let y = ty(north); y <= ty(south); y++) {
      const id = tileId(z, x, y);
      const source = await lookup(id);
      if (source) wanted.push({ id, source });
    }
  }
}
wanted.sort((a, b) => a.id - b.id);

// --- Fetch tile bytes, merging neighbours into one request --------------------

const unique = [...new Map(wanted.map((w) => [w.source.offset, w.source])).values()].sort((a, b) => a.offset - b.offset);
const bytesAt = new Map<number, Buffer>();
for (let i = 0; i < unique.length; ) {
  let j = i;
  while (j + 1 < unique.length && unique[j + 1].offset - (unique[j].offset + unique[j].length) < MERGE_GAP) j++;
  const start = unique[i].offset;
  const chunk = await range(dataBase + start, unique[j].offset + unique[j].length - start);
  for (let k = i; k <= j; k++) {
    bytesAt.set(unique[k].offset, chunk.subarray(unique[k].offset - start, unique[k].offset - start + unique[k].length));
  }
  i = j + 1;
}

// --- Write the region file ----------------------------------------------------

// Tile data in tile-id order, each distinct tile stored once (open ocean repeats).
const newOffsetOf = new Map<number, number>();
const data: Buffer[] = [];
let dataLength = 0;
const entries: Entry[] = [];
for (const { id, source } of wanted) {
  let offset = newOffsetOf.get(source.offset);
  if (offset === undefined) {
    offset = dataLength;
    newOffsetOf.set(source.offset, offset);
    data.push(bytesAt.get(source.offset)!);
    dataLength += source.length;
  }
  const last = entries[entries.length - 1];
  if (last && last.offset === offset && last.tileId + last.runLength === id) last.runLength++;
  else entries.push({ tileId: id, offset, length: source.length, runLength: 1 });
}

// One root directory if it fits the first request, otherwise a root of leaves.
let rootDir = serializeDirectory(entries);
let leafDirs = Buffer.alloc(0);
for (let leafSize = 4096; rootDir.length > ROOT_BUDGET; leafSize *= 2) {
  const leafParts: Buffer[] = [];
  const rootEntries: Entry[] = [];
  let leafOffset = 0;
  for (let i = 0; i < entries.length; i += leafSize) {
    const leaf = serializeDirectory(entries.slice(i, i + leafSize));
    rootEntries.push({ tileId: entries[i].tileId, offset: leafOffset, length: leaf.length, runLength: 0 });
    leafParts.push(leaf);
    leafOffset += leaf.length;
  }
  rootDir = serializeDirectory(rootEntries);
  leafDirs = Buffer.concat(leafParts);
}

const out = Buffer.alloc(127);
out.write("PMTiles", 0, "ascii");
out[7] = 3;
let cursor = 127;
const put = (at: number, value: number) => out.writeBigUInt64LE(BigInt(value), at);
const sections: [number, Buffer][] = [
  [8, rootDir],
  [24, metadata],
  [40, leafDirs],
];
for (const [at, section] of sections) {
  put(at, cursor);
  put(at + 8, section.length);
  cursor += section.length;
}
put(56, cursor);
put(64, dataLength);
put(72, entries.reduce((sum, e) => sum + e.runLength, 0));
put(80, entries.length);
put(88, data.length);
out[96] = 1; // clustered: tile data follows tile-id order
out[97] = 2; // directories gzipped, as written by serializeDirectory
out[98] = header[98]; // tile compression, copied
out[99] = header[99]; // tile type, copied
out[100] = header[100];
out[101] = maxzoom;
const e7 = (deg: number) => Math.round(deg * 1e7);
out.writeInt32LE(e7(west), 102);
out.writeInt32LE(e7(south), 106);
out.writeInt32LE(e7(east), 110);
out.writeInt32LE(e7(north), 114);
out[118] = 12;
out.writeInt32LE(e7((west + east) / 2), 119);
out.writeInt32LE(e7((south + north) / 2), 123);

mkdirSync(OUT_DIR, { recursive: true });
const file = join(OUT_DIR, `${region.id}.pmtiles`);
writeFileSync(file, Buffer.concat([out, rootDir, metadata, leafDirs, ...data]));

const build = url.slice(url.lastIndexOf("/") + 1, -".pmtiles".length);
writeFileSync(join(OUT_DIR, `${region.id}.json`), JSON.stringify({ region: region.id, build, maxzoom, tiles: entries.length }, null, 2));
const mb = (n: number) => (n / 1e6).toFixed(1);
console.log(
  `${region.label}: ${entries.length} tiles, ${mb(cursor + dataLength)} MB, build ${build}. ` +
    `Downloaded ${mb(downloaded)} MB in ${requests} requests.`,
);
