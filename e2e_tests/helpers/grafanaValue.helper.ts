// A value as Grafana prints it in a stat, legend or polystat ("1.83K io/s", "961.87 µs", "111.75 KiB", "60.9%"),
// in base units: seconds, bytes, bytes/s, operations/s, or a fraction for a percentage.
export const grafanaValuePattern =
  /^(-?\d+(?:\.\d+)?)(K|M|B|T)?(?: (K|Mil|Bil|Tri))?(?: ?(%|ns|µs|ms|s|B|KiB|MiB|GiB|TiB|B\/s|kB\/s|MB\/s|GB\/s|io\/s|ops\/s))?$/;

const prefixes: Record<string, number> = { B: 1e9, Bil: 1e9, K: 1e3, M: 1e6, Mil: 1e6, T: 1e12, Tri: 1e12 };
const units: Record<string, number> = {
  '%': 0.01,
  B: 1,
  'B/s': 1,
  'GB/s': 1e9,
  GiB: 1_024 ** 3,
  'io/s': 1,
  'kB/s': 1e3,
  KiB: 1_024,
  'MB/s': 1e6,
  MiB: 1_024 ** 2,
  ms: 1e-3,
  ns: 1e-9,
  'ops/s': 1,
  s: 1,
  TiB: 1_024 ** 4,
  µs: 1e-6,
};

export const parseGrafanaValue = (text: string) => {
  const [, value, prefix, spacedPrefix, unit] = grafanaValuePattern.exec(text.trim()) ?? [];

  if (value === undefined) return NaN;

  return Number(value) * (prefixes[prefix ?? spacedPrefix ?? ''] ?? 1) * (units[unit ?? ''] ?? 1);
};
