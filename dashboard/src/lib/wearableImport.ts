export interface ImportedWearableRow {
  localDate: string;
  steps?: number;
  sleepMinutes?: number;
  weightKg?: number;
  activeZoneMinutes?: number;
  activityCaloriesKcal?: number;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseCsvRows(text: string): Array<Record<string, string>> {
  const lines = text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const rows: Array<Record<string, string>> = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const rec: Record<string, string> = {};
    for (let j = 0; j < headers.length; j++) {
      rec[headers[j]] = cols[j] ?? "";
    }
    rows.push(rec);
  }
  return rows;
}

function extractDate(raw?: string): string | null {
  if (!raw) return null;
  const isoMatch = raw.match(/(\d{4}-\d{2}-\d{2})/);
  if (isoMatch) return isoMatch[1];
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function parseNum(raw?: string): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/,/g, "").replace(/[^\d.-]/g, "");
  if (!cleaned) return undefined;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : undefined;
}

function parseDurationMinutes(raw?: string): number | undefined {
  if (!raw) return undefined;
  const hm = raw.match(/(\d+)\s*h(?:r|ours?)?\s*(\d+)?\s*m?/i);
  if (hm) {
    return Number(hm[1]) * 60 + Number(hm[2] ?? 0);
  }
  const colon = raw.match(/^(\d+):(\d{2})(?::\d{2})?$/);
  if (colon) {
    return Number(colon[1]) * 60 + Number(colon[2]);
  }
  return parseNum(raw);
}

function mergeRow(
  map: Map<string, ImportedWearableRow>,
  localDate: string,
  patch: Partial<ImportedWearableRow>,
) {
  const prev = map.get(localDate) ?? { localDate };
  map.set(localDate, {
    localDate,
    steps: patch.steps ?? prev.steps,
    sleepMinutes: patch.sleepMinutes ?? prev.sleepMinutes,
    weightKg: patch.weightKg ?? prev.weightKg,
    activeZoneMinutes: patch.activeZoneMinutes ?? prev.activeZoneMinutes,
    activityCaloriesKcal:
      typeof patch.activityCaloriesKcal === "number"
        ? (prev.activityCaloriesKcal ?? 0) + patch.activityCaloriesKcal
        : prev.activityCaloriesKcal,
  });
}

function parseCsvIntoMap(
  text: string,
  provider: "garmin_agg" | "whoop",
  map: Map<string, ImportedWearableRow>,
) {
  const rows = parseCsvRows(text);
  for (const r of rows) {
    const dateStr =
      extractDate(r["date"]) ??
      extractDate(r["calendar date"]) ??
      extractDate(r["start time"]) ??
      extractDate(r["cycle start time"]) ??
      extractDate(r["sleep onset"]) ??
      extractDate(r["workout start time"]) ??
      extractDate(r["timestamp"]);
    if (!dateStr) continue;

    if (provider === "whoop") {
      const sleepMin =
        parseNum(r["asleep duration (min)"]) ??
        parseNum(r["in bed duration (min)"]);
      const cal =
        parseNum(r["energy burned (cal)"]) ??
        parseNum(r["calories burned"]);
      const weight =
        parseNum(r["weight (kg)"]) ?? parseNum(r["weight_kilogram"]);
      mergeRow(map, dateStr, {
        sleepMinutes: sleepMin,
        activityCaloriesKcal: cal,
        weightKg: weight,
      });
    } else {
      const steps =
        parseNum(r["steps"]) ??
        parseNum(r["total steps"]) ??
        parseNum(r["daily steps"]);
      const sleepMin =
        parseDurationMinutes(r["sleep duration"]) ??
        parseDurationMinutes(r["total sleep time"]) ??
        parseDurationMinutes(r["duration"]);
      const weight =
        parseNum(r["weight"]) ??
        parseNum(r["weight (kg)"]) ??
        parseNum(r["weight kg"]);
      const cal =
        parseNum(r["calories"]) ??
        parseNum(r["active calories"]);
      const azm =
        parseNum(r["intensity minutes"]) ??
        parseNum(r["moderate intensity minutes"]);
      mergeRow(map, dateStr, {
        steps,
        sleepMinutes: r["activity type"] ? undefined : sleepMin,
        weightKg: weight,
        activityCaloriesKcal: cal,
        activeZoneMinutes: azm,
      });
    }
  }
}

async function extractCsvTextsFromZip(buffer: ArrayBuffer): Promise<string[]> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const decoder = new TextDecoder("utf-8");
  const texts: string[] = [];

  let offset = 0;
  while (offset + 30 <= bytes.length) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034b50) break;
    const compression = view.getUint16(offset + 8, true);
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const fileName = decoder.decode(bytes.slice(nameStart, nameStart + nameLen));
    const dataEnd = dataStart + compSize;
    if (dataEnd > bytes.length) break;

    if (fileName.toLowerCase().endsWith(".csv") && compSize > 0) {
      const slice = bytes.slice(dataStart, dataEnd);
      if (compression === 0) {
        texts.push(decoder.decode(slice));
      } else if (compression === 8 && typeof DecompressionStream !== "undefined") {
        try {
          const ds = new DecompressionStream("deflate-raw");
          const writer = ds.writable.getWriter();
          void writer.write(slice);
          void writer.close();
          const outBuf = await new Response(ds.readable).arrayBuffer();
          texts.push(decoder.decode(outBuf));
        } catch {
          // skip unreadable compressed entry
        }
      }
    }
    offset = dataEnd;
  }

  return texts;
}

export async function parseWearableExportFile(
  file: File,
  provider: "garmin_agg" | "whoop",
): Promise<ImportedWearableRow[]> {
  const map = new Map<string, ImportedWearableRow>();
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".zip")) {
    const buf = await file.arrayBuffer();
    const csvs = await extractCsvTextsFromZip(buf);
    for (const csv of csvs) {
      parseCsvIntoMap(csv, provider, map);
    }
  } else {
    const text = await file.text();
    parseCsvIntoMap(text, provider, map);
  }
  return Array.from(map.values()).sort((a, b) =>
    a.localDate.localeCompare(b.localDate),
  );
}
