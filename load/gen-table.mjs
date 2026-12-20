import fs from 'node:fs';

const files = {
  Baseline: process.argv[2] || 'load/results/phase1-baseline-summary.json',
  Spike: process.argv[3] || 'load/results/phase1-spike-summary.json',
  Stress: process.argv[4] || 'load/results/phase1-stress-summary.json',
};

const load = (path) => JSON.parse(fs.readFileSync(path, 'utf8'));
const fmtMs = (n) => `${n.toFixed(1)} ms`;
const fmtPct = (num, den) => (den ? `${((num / den) * 100).toFixed(num ? 2 : 0)}%` : '0%');
const checkPasses = (d, name) =>
  d.root_group?.checks?.find((c) => c.name === name)?.passes ?? 0;

const data = Object.fromEntries(
  Object.entries(files).map(([label, path]) => [label, load(path)])
);

const rows = [
  ['Duration', (d) => `${(d.state.testRunDurationMs / 1000).toFixed(1)} s`],
  ['Max VUs', (d) => `${d.metrics.vus_max.values.value}`],
  [
    'Total requests (rate)',
    (d) =>
      `${d.metrics.http_reqs.values.count.toLocaleString('en-US')} (${d.metrics.http_reqs.values.rate.toFixed(1)} req/s)`,
  ],
  [
    'Overall error rate',
    (d) => {
      const f = d.metrics.http_req_failed.values;
      return `${fmtPct(f.passes, f.passes + f.fails)} (${f.passes}/${(f.passes + f.fails).toLocaleString('en-US')})`;
    },
  ],
  [
    'Overall `p(95)` / `max`',
    (d) => `${fmtMs(d.metrics.http_req_duration.values['p(95)'])} / ${fmtMs(d.metrics.http_req_duration.values.max)}`,
  ],
  [
    'Charger `p(95)` / `max`',
    (d) => {
      const v = d.metrics['http_req_duration{service:charger-data-service}'].values;
      return `${fmtMs(v['p(95)'])} / ${fmtMs(v.max)}`;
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
      const v = d.metrics['http_req_duration{service:user-service}'].values;
      return `${fmtMs(v['p(95)'])} / ${fmtMs(v.max)}`;
    },
  ],
  [
    'User service error rate',
    (d) => {
      const f = d.metrics['http_req_failed{service:user-service}'].values;
      return `${fmtPct(f.passes, f.passes + f.fails)} (${f.passes}/${(f.passes + f.fails).toLocaleString('en-US')})`;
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
  ['Max `http_req_blocked`', (d) => fmtMs(d.metrics.http_req_blocked.values.max)],
];

const labels = Object.keys(data);
console.log(`| Metric | ${labels.join(' | ')} |`);
console.log(`| --- | ${labels.map(() => '---').join(' | ')} |`);
for (const [metric, fn] of rows) {
  console.log(`| ${metric} | ${labels.map((l) => fn(data[l])).join(' | ')} |`);
}
