import http from 'k6/http';
import { Counter, Rate, Trend } from 'k6/metrics';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'https://group-12-m7011e-ltu.se';
const KEYCLOAK_TOKEN_URL =
  __ENV.KEYCLOAK_TOKEN_URL ||
  `${BASE_URL}/auth/realms/charge-finder/protocol/openid-connect/token`;
const CLIENT_ID = __ENV.KEYCLOAK_CLIENT_ID || '';
const CLIENT_SECRET = __ENV.KEYCLOAK_CLIENT_SECRET || '';

const PROFILE = (__ENV.PROFILE || 'baseline').toLowerCase();
const PHASE = (__ENV.PHASE || 'phase2').toLowerCase();
const SCALE_LABEL = (__ENV.SCALE_LABEL || '1r').toLowerCase();

const ENABLE_LIVE = (__ENV.ENABLE_LIVE || (PHASE === 'phase1' ? 'false' : 'true')).toLowerCase() === 'true';
const ENABLE_LIVE_STREAM = (__ENV.ENABLE_LIVE_STREAM || 'false').toLowerCase() === 'true';

const SUMMARY_PATH =
  __ENV.SUMMARY_PATH || `/load/results/${PHASE}-${PROFILE}-${SCALE_LABEL}-summary.json`;

const TOTAL_DURATION =
  PROFILE === 'saturation' ? '140s' : PROFILE === 'stress' ? '100s' : '80s';

const AUTH_CONFIGURED = Boolean(CLIENT_ID && CLIENT_SECRET);

const cacheHits = new Counter('charger_cache_hits');
const cacheMisses = new Counter('charger_cache_misses');
const authExpired = new Rate('user_auth_expired_rate');
const tokenRefreshes = new Counter('auth_token_refreshes');

// Phase 2: live-updates metrics
const liveSnapshotHits = new Counter('live_snapshot_stations_returned');
const liveStreamTtfb = new Trend('live_stream_ttfb', true);

const CITIES = ['Lule%C3%A5', 'Kalix', 'Stockholm', 'Gothenburg', 'Ume%C3%A5', 'Malm%C3%B6'];
const CONNECTORS = ['CCS', 'Type%202', 'CHAdeMO'];
const FAVOURITE_IDS = ['SWE_00001', 'SWE_70919'];

// Realistic 24-ID page slices matching PAGE_SIZE = 24 in App.jsx
const LIVE_ID_BATCHES = [
  'SWE_74051,SWE_086434,SWE_37248,SWE_27221,SWE_07881,SWE_37187,SWE_37189,SWE_37190,SWE_37192,SWE_37197,SWE_37199,SWE_37204,SWE_37205,SWE_00001,SWE_70919',
  'SWE_60076,SWE_68745,SWE_54605,SWE_71087,SWE_59096,SWE_077692,SWE_72242,SWE_078535,SWE_077693,SWE_58001,SWE_74051,SWE_72566',
];

const FILTER_QUERIES = [
  'city=Lule%C3%A5&connector=CCS&minPower=50&limit=24',
  'city=Lule%C3%A5&minStalls=2&open24h=true&limit=24',
  'city=Ume%C3%A5&connector=Type%202&limit=24',
  'ids=SWE_00001,SWE_70919',
];

const CHARGER_STAGES =
  PROFILE === 'saturation'
    ? [
        { duration: '20s', target: 50 },
        { duration: '30s', target: 150 },
        { duration: '30s', target: 250 },
        { duration: '40s', target: 350 },
        { duration: '20s', target: 0 },
      ]
    : PROFILE === 'spike'
    ? [
        { duration: '15s', target: 10 },
        { duration: '15s', target: 80 },
        { duration: '20s', target: 10 },
        { duration: '15s', target: 100 },
        { duration: '15s', target: 0 },
      ]
    : PROFILE === 'stress'
    ? [
        { duration: '20s', target: 30 },
        { duration: '30s', target: 60 },
        { duration: '30s', target: 100 },
        { duration: '20s', target: 0 },
      ]
    : [
        { duration: '20s', target: 10 },
        { duration: '40s', target: 30 },
        { duration: '20s', target: 0 },
      ];

const LIVE_SNAPSHOT_STAGES =
  PROFILE === 'saturation'
    ? [
        { duration: '20s', target: 20 },
        { duration: '30s', target: 60 },
        { duration: '30s', target: 100 },
        { duration: '40s', target: 150 },
        { duration: '20s', target: 0 },
      ]
    : PROFILE === 'stress' || PROFILE === 'spike'
    ? [
        { duration: '20s', target: 15 },
        { duration: '60s', target: 40 },
        { duration: '20s', target: 0 },
      ]
    : [
        { duration: '20s', target: 5 },
        { duration: '40s', target: 15 },
        { duration: '20s', target: 0 },
      ];

export const options = {
  scenarios: {
    chargers_reads: {
      executor: 'ramping-vus',
      exec: 'chargersReads',
      startVUs: 0,
      stages: CHARGER_STAGES,
      gracefulRampDown: '10s',
      tags: { service: 'charger-data-service' },
    },
    ...(AUTH_CONFIGURED
      ? {
          user_traffic: {
            executor: 'constant-vus',
            exec: 'userTraffic',
            vus:
              PROFILE === 'saturation'
                ? 15
                : PROFILE === 'stress' || PROFILE === 'spike'
                ? 6
                : 3,
            duration: TOTAL_DURATION,
            gracefulStop: '10s',
            tags: { service: 'user-service' },
          },
        }
      : {}),
    ...(ENABLE_LIVE
      ? {
          live_snapshots: {
            executor: 'ramping-vus',
            exec: 'liveSnapshots',
            startVUs: 0,
            stages: LIVE_SNAPSHOT_STAGES,
            gracefulRampDown: '10s',
            tags: { service: 'live-updates-service', endpoint: 'live_availability' },
          },
        }
      : {}),
    ...(ENABLE_LIVE_STREAM
      ? {
          live_streams: {
            executor: 'constant-vus',
            exec: 'liveStreams',
            vus: PROFILE === 'saturation' ? 50 : 15,
            duration: TOTAL_DURATION,
            gracefulStop: '5s',
            tags: { service: 'live-updates-service', endpoint: 'live_stream' },
          },
        }
      : {}),
  },
  thresholds: {
    'http_req_failed{service:charger-data-service}': ['rate<0.02'],
    'http_req_duration{service:charger-data-service}': [
      PROFILE === 'baseline' ? 'p(95)<1000' : 'p(95)<2000',
    ],
    ...(AUTH_CONFIGURED
      ? {
          'http_req_failed{service:user-service}': ['rate<0.05'],
          'http_req_duration{service:user-service}': ['p(95)<1500'],
        }
      : {}),
    ...(ENABLE_LIVE
      ? {
          'http_req_failed{endpoint:live_availability}': ['rate<0.02'],
          'http_req_duration{endpoint:live_availability}': ['p(95)<1000'],
        }
      : {}),
  },
};

function fetchToken() {
  const res = http.post(KEYCLOAK_TOKEN_URL, {
    grant_type: 'client_credentials',
    client_id: CLIENT_ID,
    client_secret: CLIENT_SECRET,
  });

  if (res.status !== 200) {
    console.error(`Client credentials token fetch failed: ${res.status}`);
    return null;
  }

  const expiresIn = Number(res.json('expires_in')) || 300;
  return {
    token: res.json('access_token'),
    expiresAt: Date.now() + expiresIn * 1000,
  };
}

let cachedAuth = null;

function getValidToken(setupData) {
  if (!AUTH_CONFIGURED) return '';
  const bufferMs = 30 * 1000;

  if (!cachedAuth && setupData?.token) {
    cachedAuth = {
      token: setupData.token,
      expiresAt: setupData.expiresAt || Date.now() + 60 * 1000,
    };
  }

  if (!cachedAuth || Date.now() >= cachedAuth.expiresAt - bufferMs) {
    const refreshed = fetchToken();
    if (refreshed) {
      cachedAuth = refreshed;
      tokenRefreshes.add(1);
    }
  }

  return cachedAuth?.token || '';
}

export function setup() {
  if (!AUTH_CONFIGURED) {
    return { token: '', expiresAt: 0, authMode: 'none' };
  }

  const auth = fetchToken();
  if (!auth) {
    return { token: '', expiresAt: 0, authMode: 'failed' };
  }

  return { token: auth.token, expiresAt: auth.expiresAt, authMode: 'client_credentials' };
}

function recordSource(res) {
  if (res.status !== 200) return;
  try {
    const body = res.json();
    if (body?.source === 'redis') cacheHits.add(1);
    else if (body?.source === 'mongodb') cacheMisses.add(1);
  } catch {
    // ignore non-JSON responses
  }
}

export function chargersReads() {
  const roll = Math.random();

  if (roll < 0.2) {
    const res = http.get(`${BASE_URL}/api/chargers/facets`, {
      tags: { endpoint: 'facets' },
    });
    check(res, { 'facets 200': (r) => r.status === 200 });
    recordSource(res);
  } else if (roll < 0.65) {
    const city = CITIES[Math.floor(Math.random() * CITIES.length)];
    const res = http.get(`${BASE_URL}/api/chargers?city=${city}&limit=24`, {
      tags: { endpoint: 'chargers_city' },
    });
    check(res, { 'city 200': (r) => r.status === 200 });
    recordSource(res);
  } else if (roll < 0.9) {
    const filterQs = FILTER_QUERIES[Math.floor(Math.random() * FILTER_QUERIES.length)];
    const res = http.get(`${BASE_URL}/api/chargers?${filterQs}`, {
      tags: { endpoint: 'chargers_filter' },
    });
    check(res, { 'filter 200': (r) => r.status === 200 });
    recordSource(res);
  } else {
    const city = CITIES[Math.floor(Math.random() * CITIES.length)];
    const connector = CONNECTORS[Math.floor(Math.random() * CONNECTORS.length)];
    const minPower = 11 + Math.floor(Math.random() * 140);
    const res = http.get(
      `${BASE_URL}/api/chargers?city=${city}&connector=${connector}&minPower=${minPower}&limit=24`,
      { tags: { endpoint: 'chargers_uncached' } }
    );
    check(res, { 'uncached 200': (r) => r.status === 200 });
    recordSource(res);
  }

  sleep(0.5 + Math.random() * 1.5);
}

export function liveSnapshots() {
  const ids = LIVE_ID_BATCHES[Math.floor(Math.random() * LIVE_ID_BATCHES.length)];
  const res = http.get(`${BASE_URL}/api/live/availability?ids=${encodeURIComponent(ids)}`, {
    tags: { service: 'live-updates-service', endpoint: 'live_availability' },
  });

  const ok = check(res, { 'live availability 200': (r) => r.status === 200 });
  if (ok) {
    try {
      const body = res.json();
      const count = body?.availability ? Object.keys(body.availability).length : 0;
      if (count > 0) liveSnapshotHits.add(count);
    } catch {
      // ignore non-JSON
    }
  }

  sleep(1.0 + Math.random() * 2.0);
}

// Holds an SSE connection open until the client-side timeout elapses.
// Note: stock k6 marks timed-out HTTP requests as failed, so keep this scenario
// opt-in (ENABLE_LIVE_STREAM=true) and isolated from live_availability thresholds.
export function liveStreams() {
  const ids = LIVE_ID_BATCHES[Math.floor(Math.random() * LIVE_ID_BATCHES.length)];
  const res = http.get(`${BASE_URL}/api/live/stream?ids=${encodeURIComponent(ids)}`, {
    headers: { Accept: 'text/event-stream' },
    timeout: '15s',
    tags: { service: 'live-updates-service', endpoint: 'live_stream' },
  });

  if (res.timings?.waiting > 0) {
    liveStreamTtfb.add(res.timings.waiting);
  }

  sleep(1);
}

export function userTraffic(data) {
  const token = getValidToken(data);
  if (!token) return;

  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  for (const [path, endpoint] of [
    ['/api/users/me', 'users_me'],
    ['/api/users/me/vehicles', 'users_vehicles'],
    ['/api/users/me/favourites', 'users_favourites'],
  ]) {
    const res = http.get(`${BASE_URL}${path}`, { headers, tags: { endpoint } });
    authExpired.add(res.status === 401);
    check(res, { [`${endpoint} 200`]: (r) => r.status === 200 });
  }

  if (Math.random() < 0.2) {
    const createRes = http.post(
      `${BASE_URL}/api/users/me/vehicles`,
      JSON.stringify({
        name: `k6-car-${__VU}-${__ITER}`,
        connectorType: 'CCS',
        minPowerKw: 50,
      }),
      { headers, tags: { endpoint: 'users_vehicle_create' } }
    );
    const createdOk = check(createRes, { 'vehicle create 201': (r) => r.status === 201 });

    if (createdOk) {
      const id = createRes.json('vehicle.id');
      if (id) {
        const patchRes = http.patch(
          `${BASE_URL}/api/users/me/vehicles/${id}`,
          JSON.stringify({ minPowerKw: 100 }),
          { headers, tags: { endpoint: 'users_vehicle_update' } }
        );
        check(patchRes, { 'vehicle patch 200': (r) => r.status === 200 });

        const delRes = http.del(`${BASE_URL}/api/users/me/vehicles/${id}`, null, {
          headers,
          tags: { endpoint: 'users_vehicle_delete' },
        });
        check(delRes, { 'vehicle delete 204': (r) => r.status === 204 });
      }
    }
  }

  if (Math.random() < 0.15) {
    const chargerId = FAVOURITE_IDS[Math.floor(Math.random() * FAVOURITE_IDS.length)];
    const addFavRes = http.post(
      `${BASE_URL}/api/users/me/favourites`,
      JSON.stringify({ chargerId }),
      { headers, tags: { endpoint: 'users_favourite_add' } }
    );
    check(addFavRes, {
      'favourite add ok': (r) => r.status === 201 || r.status === 200 || r.status === 409,
    });

    const delFavRes = http.del(
      `${BASE_URL}/api/users/me/favourites/${chargerId}`,
      null,
      { headers, tags: { endpoint: 'users_favourite_delete' } }
    );
    check(delFavRes, {
      'favourite delete ok': (r) => r.status === 204 || r.status === 200 || r.status === 404,
    });
  }

  sleep(1.0 + Math.random() * 2.0);
}

export function handleSummary(data) {
  const sanitized = {
    ...data,
    meta: {
      phase: PHASE,
      profile: PROFILE,
      scaleLabel: SCALE_LABEL,
      liveEnabled: ENABLE_LIVE,
      liveStreamEnabled: ENABLE_LIVE_STREAM,
    },
    setup_data: data.setup_data
      ? { authMode: data.setup_data.authMode, token: '[REDACTED]' }
      : undefined,
  };

  const outputs = {
    stdout: JSON.stringify(
      {
        phase: PHASE,
        profile: PROFILE,
        scaleLabel: SCALE_LABEL,
        userReadsEnabled: AUTH_CONFIGURED,
        liveEnabled: ENABLE_LIVE,
        liveStreamEnabled: ENABLE_LIVE_STREAM,
        metrics: {
          http_reqs: data.metrics.http_reqs?.values,
          http_req_duration: data.metrics.http_req_duration?.values,
          http_req_failed: data.metrics.http_req_failed?.values,
          charger_cache_hits: data.metrics.charger_cache_hits?.values,
          charger_cache_misses: data.metrics.charger_cache_misses?.values,
          live_availability_duration:
            data.metrics['http_req_duration{endpoint:live_availability}']?.values,
          live_availability_failed:
            data.metrics['http_req_failed{endpoint:live_availability}']?.values,
          live_snapshot_stations_returned:
            data.metrics.live_snapshot_stations_returned?.values,
          live_stream_ttfb: data.metrics.live_stream_ttfb?.values,
          user_auth_expired_rate: data.metrics.user_auth_expired_rate?.values,
          auth_token_refreshes: data.metrics.auth_token_refreshes?.values,
        },
      },
      null,
      2
    ),
  };

  if (SUMMARY_PATH !== 'none') {
    outputs[SUMMARY_PATH] = JSON.stringify(sanitized, null, 2);
  }

  return outputs;
}
