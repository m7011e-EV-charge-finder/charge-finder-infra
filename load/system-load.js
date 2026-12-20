import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'https://group-12-m7011e-ltu.se';
const USER_TOKEN = __ENV.USER_TOKEN || '';

const CITIES = ['Lule%C3%A5', 'Kalix', 'Stockholm', 'Gothenburg'];
const FILTER_QUERIES = [
  'city=Lule%C3%A5&connector=CCS&minPower=50&limit=24',
  'city=Lule%C3%A5&minStalls=2&open24h=true&limit=24',
  'ids=SWE_00001,SWE_70919',
];

export const options = {
  scenarios: {
    chargers_reads: {
      executor: 'ramping-vus',
      exec: 'chargersReads',
      startVUs: 0,
      stages: [
        { duration: '20s', target: 10 },
        { duration: '40s', target: 30 },
        { duration: '20s', target: 0 },
      ],
      gracefulRampDown: '10s',
      tags: { service: 'charger-data-service' },
    },
    ...(USER_TOKEN
      ? {
          user_reads: {
            executor: 'constant-vus',
            exec: 'userReads',
            vus: 3,
            duration: '80s',
            gracefulStop: '10s',
            tags: { service: 'user-service' },
          },
        }
      : {}),
  },
  thresholds: {
    'http_req_failed{service:charger-data-service}': ['rate<0.02'],
    'http_req_duration{service:charger-data-service}': ['p(95)<1000'],
    ...(USER_TOKEN
      ? {
          'http_req_failed{service:user-service}': ['rate<0.05'],
          'http_req_duration{service:user-service}': ['p(95)<1500'],
        }
      : {}),
  },
};

export function chargersReads() {
  const facetsRes = http.get(`${BASE_URL}/api/chargers/facets`, {
    tags: { endpoint: 'facets' },
  });
  check(facetsRes, { 'facets 200': (r) => r.status === 200 });

  const city = CITIES[Math.floor(Math.random() * CITIES.length)];
  const cachedRes = http.get(`${BASE_URL}/api/chargers?city=${city}&limit=24`, {
    tags: { endpoint: 'chargers_city' },
  });
  check(cachedRes, { 'city 200': (r) => r.status === 200 });

  const filterQs = FILTER_QUERIES[Math.floor(Math.random() * FILTER_QUERIES.length)];
  const filterRes = http.get(`${BASE_URL}/api/chargers?${filterQs}`, {
    tags: { endpoint: 'chargers_filter' },
  });
  check(filterRes, { 'filter 200': (r) => r.status === 200 });

  sleep(1);
}

export function userReads() {
  const headers = { Authorization: `Bearer ${USER_TOKEN}` };

  const meRes = http.get(`${BASE_URL}/api/users/me`, {
    headers,
    tags: { endpoint: 'users_me' },
  });
  check(meRes, { 'me 200': (r) => r.status === 200 });

  const vehRes = http.get(`${BASE_URL}/api/users/me/vehicles`, {
    headers,
    tags: { endpoint: 'users_vehicles' },
  });
  check(vehRes, { 'vehicles 200': (r) => r.status === 200 });

  sleep(2);
}

const SUMMARY_PATH = __ENV.SUMMARY_PATH || '/load/results/phase1-summary.json';

export function handleSummary(data) {
  const outputs = {
    stdout: JSON.stringify(
      {
        metrics: {
          http_reqs: data.metrics.http_reqs?.values,
          http_req_duration: data.metrics.http_req_duration?.values,
          http_req_failed: data.metrics.http_req_failed?.values,
        },
      },
      null,
      2
    ),
  };

  if (SUMMARY_PATH !== 'none') {
    outputs[SUMMARY_PATH] = JSON.stringify(data, null, 2);
  }

  return outputs;
}
