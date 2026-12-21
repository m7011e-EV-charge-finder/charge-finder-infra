import fs from 'node:fs';

const rawPaths = process.argv.slice(2);
const paths = rawPaths.length
  ? rawPaths
  : [
      'load/results/phase1-baseline-summary.json',
      'load/results/phase1-spike-summary.json',
      'load/results/phase1-stress-summary.json',
    ];

const load = (path) => JSON.parse(fs.readFileSync(path, 'utf8'));
const fmtMs = (n) => (typeof n === 'number' ? `${n.toFixed(1)} ms` : '—');
const fmtPct = (num, den) => (den ? `${((num / den) * 100).toFixed(num ? 2 : 0)}%` : '0%');
const checkPasses = (d, name) =>
  d.root_group?.checks?.find((c) => c.name === name)?.passes ?? 0;

const data = Object.fromEntries(
  paths.map((path, i) => {
    const doc = load(path);
    const fallback = ['Baseline', 'Spike', 'Stress'][i] || `Run ${i + 1}`;
    const label = doc.meta?.scaleLabel
      ? `${doc.meta.profile} (${doc.meta.scaleLabel}${doc.meta.liveStreamEnabled ? ' + SSE' : ''})`
      : fallback;
    return [label, doc];
  })
);

const rows = [
  ['Duration', (d) => `${(d.state.testRunDurationMs / 1000).toFixed(1)} s`],
  ['Max VUs', (d) => `${d.metrics.vus_max?.values.value ?? '—'}`],
  [
    'Total requests (rate)',
    (d) => {
      const v = d.metrics.http_reqs?.values;
      return v ? `${v.count.toLocaleString('en-US')} (${v.rate.toFixed(1)} req/s)` : '—';
    },
  ],
  [
    'Overall error rate',
    (d) => {
      const f = d.metrics.http_req_failed?.values;
      if (!f) return '—';
      const failed = f.passes ?? 0;
      const total = failed + (f.fails ?? 0);
      return `${fmtPct(failed, total)} (${failed}/${total.toLocaleString('en-US')})`;
    },
  ],
  [
    'Overall `p(95)` / `max`',
    (d) => {
      const v = d.metrics.http_req_duration?.values;
      return v ? `${fmtMs(v['p(95)'])} / ${fmtMs(v.max)}` : '—';
    },
  ],
  [
    'Charger `p(95)` / `max`',
    (d) => {
      const v = d.metrics['http_req_duration{service:charger-data-service}']?.values;
      return v ? `${fmtMs(v['p(95)'])} / ${fmtMs(v.max)}` : '—';
    },
  ],
  [
    'Redis hits / Mongo misses',
    (d) => {
      const hits = d.metrics.charger_cache_hits?.values.count ?? 0;
      const misses = d.metrics.charger_cache_misses?.values.count ?? 0;
      const pct = hits + misses ? ((misses / (hits + misses)) * 100).toFixed(1) : '0.0';
      return `${hits.toLocaleString('en-US')} / ${misses} (${pct}% miss)`;
    },
  ],
  [
    'User service `p(95)` / `max`',
    (d) => {
      const v = d.metrics['http_req_duration{service:user-service}']?.values;
      return v ? `${fmtMs(v['p(95)'])} / ${fmtMs(v.max)}` : '—';
    },
  ],
  [
    'User service error rate',
    (d) => {
      const f = d.metrics['http_req_failed{service:user-service}']?.values;
      if (!f) return '—';
      const failed = f.passes ?? 0;
      const total = failed + (f.fails ?? 0);
      return `${fmtPct(failed, total)} (${failed}/${total.toLocaleString('en-US')})`;
    },
  ],
  [
    'Vehicle CRUD (`POST`/`PATCH`/`DELETE`)',
    (d) =>
      `${checkPasses(d, 'vehicle create 201')}/${checkPasses(d, 'vehicle patch 200')}/${checkPasses(d, 'vehicle delete 204')}`,
  ],
  [
    'Favourite cycles (add/delete)',
    (d) => `${checkPasses(d, 'favourite add ok')}/${checkPasses(d, 'favourite delete ok')}`,
  ],
  ['Max `http_req_blocked`', (d) => fmtMs(d.metrics.http_req_blocked?.values.max)],
  [
    'Live availability `p(95)` / `max`',
    (d) => {
      const v = d.metrics['http_req_duration{endpoint:live_availability}']?.values;
      return v ? `${fmtMs(v['p(95)'])} / ${fmtMs(v.max)}` : '—';
    },
  ],
  [
    'Live availability error rate',
    (d) => {
      const f = d.metrics['http_req_failed{endpoint:live_availability}']?.values;
      if (!f) return '—';
      const failed = f.passes ?? 0;
      const total = failed + (f.fails ?? 0);
      return `${fmtPct(failed, total)} (${failed}/${total.toLocaleString('en-US')})`;
    },
  ],
  [
    'Live stations returned (rate)',
    (d) => {
      const v = d.metrics.live_snapshot_stations_returned?.values;
      return v ? `${v.count.toLocaleString('en-US')} (${v.rate.toFixed(1)}/s)` : '—';
    },
  ],
  [
    'Live stream TTFB `p(95)` / `max`',
    (d) => {
      const v = d.metrics.live_stream_ttfb?.values;
      return v ? `${fmtMs(v['p(95)'])} / ${fmtMs(v.max)}` : '—';
    },
  ],
];

const labels = Object.keys(data);
console.log(`| Metric | ${labels.join(' | ')} |`);
console.log(`| --- | ${labels.map(() => '---').join(' | ')} |`);
for (const [metric, fn] of rows) {
  console.log(`| ${metric} | ${labels.map((l) => fn(data[l])).join(' | ')} |`);
}
