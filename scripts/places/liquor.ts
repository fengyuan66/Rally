// Reads BC's list of liquor-licensed establishments and their hours of liquor
// service (places-data.md section 2, Tier 1). These are the hours a place may
// serve alcohol, not its opening hours, and the app labels them that way.
// Licence: Open Government Licence - British Columbia.
import { DuckDBInstance } from "@duckdb/node-api";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LiquorLicence } from "./transform.ts";

const LIST_URL =
  "https://www2.gov.bc.ca/assets/gov/employment-business-and-economic-development/business-management/" +
  "liquor-regulation-licensing/reports/all_liquor_licensed_establishments_in_bc.xlsx";
/** Licences that serve on site. Stores, agents and caterers are left out. */
const ON_SITE_TYPES = ["Food Primary", "Liquor Primary", "Liquor Primary Club", "Manufacturer"];
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** "07:00 PM" to "19:00"; a close at midnight becomes "24:00". */
function clock(text: string | null, close: boolean): string | null {
  const match = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec((text ?? "").trim());
  if (!match) return null;
  let hour = Number(match[1]) % 12;
  if (match[3].toUpperCase() === "PM") hour += 12;
  if (close && hour === 0 && match[2] === "00") return "24:00";
  return `${String(hour).padStart(2, "0")}:${match[2]}`;
}

let cached: Promise<LiquorLicence[]> | undefined;

/** Downloads and reads the list once per run, however many regions use it. */
export function readLiquorLicences(): Promise<LiquorLicence[]> {
  cached ??= load();
  return cached;
}

async function load(): Promise<LiquorLicence[]> {
  const response = await fetch(LIST_URL);
  if (!response.ok) throw new Error(`Could not download the BC liquor licence list (${response.status}).`);
  const directory = mkdtempSync(join(tmpdir(), "rally-liquor-"));
  const file = join(directory, "licences.xlsx");
  try {
    writeFileSync(file, Buffer.from(await response.arrayBuffer()));
    const db = await (await DuckDBInstance.create()).connect();
    await db.run("install excel; load excel;");
    const path = file.replace(/\\/g, "/").replace(/'/g, "''");
    const dayColumns = DAYS.map((day) => `h."${day} Open" as "${day}Open", h."${day} Close" as "${day}Close"`).join(", ");
    const reader = await db.runAndReadAll(
      `select l."Establishment" as name, l."Establishment Address Street" as street, l."Licence Type" as type, ${dayColumns}
       from read_xlsx('${path}', all_varchar = true) l
       join read_xlsx('${path}', sheet = 'Hours of Service', all_varchar = true) h
         on h."Licence Number (Licence) (Licence)" = l."Licence Number"
       -- Endorsements (lounges, patios, on-site stores) have hours of their own.
       where h."Hours Type" is null
         and l."Licence Type" in (${ON_SITE_TYPES.map((type) => `'${type}'`).join(", ")})`,
    );
    const rows = reader.getRowObjectsJson() as Record<string, string | null>[];
    if (rows.length < 1000) throw new Error(`The liquor licence list looks wrong: only ${rows.length} rows with hours.`);
    return rows.map((row) => ({
      name: row.name ?? "",
      street: row.street ?? "",
      type: row.type ?? "",
      week: DAYS.map((day) => {
        const open = clock(row[`${day}Open`], false);
        const close = clock(row[`${day}Close`], true);
        return open && close ? { open, close } : null;
      }),
    }));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
