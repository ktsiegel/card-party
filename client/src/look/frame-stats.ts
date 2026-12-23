export interface FrameSummary {
  frames: number;
  fps: number;
  average: number;
  p95: number;
  p99: number;
  worst: number;
}

/** Summarises frame times in milliseconds. Percentiles are the time that share of frames came in under. */
export function summarise(times: readonly number[]): FrameSummary {
  if (times.length === 0) return { frames: 0, fps: 0, average: 0, p95: 0, p99: 0, worst: 0 };
  const sorted = [...times].sort((a, b) => a - b);
  const at = (share: number): number => sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)]!;
  const average = sorted.reduce((sum, time) => sum + time, 0) / sorted.length;
  return { frames: sorted.length, fps: 1000 / average, average, p95: at(0.95), p99: at(0.99), worst: at(1) };
}
