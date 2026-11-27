import type { AppState, ServiceLayout, TimedLayout } from "./types";
/** Layouts apply from their minute until the next saved change, across midnight. */
export function layoutAt(
  s: AppState,
  date: string,
  time: number,
): ServiceLayout | undefined {
  const frames = s.serviceTimeline?.[date] ?? [];
  return (
    [...frames].reverse().find((f) => f.from <= time) ??
    s.serviceLayouts?.[date]
  );
}
export const nextLayoutTime = (s: AppState, date: string, time: number) =>
  s.serviceTimeline?.[date]?.find((f) => f.from > time)?.from ?? Infinity;
const shape = (layout: ServiceLayout) =>
  JSON.stringify({
    positions: layout.positions,
    assemblies: layout.assemblies,
  });
export function saveTimedLayout(
  s: AppState,
  layout: ServiceLayout,
): Record<string, TimedLayout[]> | undefined {
  if (!s.serviceTimeline || !s.layoutDate || s.layoutTime === undefined)
    return s.serviceTimeline;
  const frames = s.serviceTimeline[s.layoutDate] ?? [
    { ...structuredClone(layout), from: 0 },
  ];
  const current = [...frames].reverse().find((f) => f.from <= s.layoutTime!);
  if (current && shape(current) === shape(layout)) return s.serviceTimeline;
  const next = [
    ...frames.filter((f) => f.from !== s.layoutTime),
    { ...structuredClone(layout), from: s.layoutTime },
  ].sort((a, b) => a.from - b.from);
  return {
    ...s.serviceTimeline,
    [s.layoutDate]: next.filter(
      (f, i) => !i || shape(f) !== shape(next[i - 1]),
    ),
  };
}
