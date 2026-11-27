import { restaurantConfig } from "./restaurant.config";

export const timeZone = restaurantConfig.timeZone;
const partsFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
export function civilParts(value: number | Date) {
  const parts = Object.fromEntries(
    partsFormatter.formatToParts(value).map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    year: +parts.year,
    month: +parts.month,
    day: +parts.day,
    hour: +parts.hour,
    minute: +parts.minute,
    second: +parts.second,
  };
}
export const localDate = (d: Date = new Date()) => civilParts(d).date;
export const minutes = (t: string) =>
  Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const clock = (m: number) =>
  `${String(((Math.floor(m / 60) % 24) + 24) % 24).padStart(2, "0")}:${String(((m % 60) + 60) % 60).padStart(2, "0")}`;
export function addCivilDays(date: string, days: number) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
export function serviceDateTime(date: string, time: number) {
  return {
    date: addCivilDays(date, Math.floor(time / 1440)),
    time: clock(time),
  };
}
const cache = new Map<string, number>();
/** Convert restaurant civil time, independently of the browser timezone. Ambiguous times need an explicit choice. */
export function stamp(
  date: string,
  value: number | string,
  disambiguation: "reject" | "earlier" | "later" = "reject",
): number {
  if (value === Infinity || value === -Infinity) return value;
  const minute = typeof value === "number" ? value : minutes(value);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isInteger(minute) ||
    (typeof value === "string" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value))
  )
    throw Error("Data o ora non valida.");
  if (addCivilDays(date, 0) !== date) throw Error("Data non valida.");
  const civil =
    minute >= 0 && minute < 1440
      ? { date, time: clock(minute) }
      : serviceDateTime(date, minute);
  const key = `${civil.date}T${civil.time}/${disambiguation}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const [y, mo, d] = civil.date.split("-").map(Number),
    hh = Math.floor((((minute % 1440) + 1440) % 1440) / 60);
  const mm = ((minute % 60) + 60) % 60,
    target = Date.UTC(y, mo - 1, d, hh, mm);
  const offsets = new Set<number>();
  for (let hours = -36; hours <= 36; hours += 6) {
    const at = target + hours * 3600000,
      p = civilParts(at);
    offsets.add(
      Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - at,
    );
  }
  const candidates = [...offsets]
    .map((offset) => target - offset)
    .filter((at) => {
      const p = civilParts(at);
      return p.date === civil.date && p.time === civil.time;
    })
    .sort((a, b) => a - b);
  if (!candidates.length)
    throw Error(
      `L’ora ${civil.time} del ${civil.date} non esiste nel fuso ${timeZone} per il cambio dell’ora.`,
    );
  if (candidates.length > 1 && disambiguation === "reject")
    throw Error(
      `L’ora ${civil.time} del ${civil.date} è ripetuta nel fuso ${timeZone}. Scegli un orario non ambiguo.`,
    );
  const result =
    disambiguation === "later" ? candidates.at(-1)! : candidates[0];
  if (cache.size > 12000) cache.clear();
  cache.set(key, result);
  return result;
}
export function civilMinute(date: string, at: number) {
  const p = civilParts(at);
  return (
    Math.round(
      (Date.parse(`${p.date}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) /
        86400000,
    ) *
      1440 +
    minutes(p.time)
  );
}
export const formatInstant = (at: number) =>
  new Intl.DateTimeFormat("it-IT", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "shortOffset",
  }).format(at);
