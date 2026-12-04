import test from 'node:test';
import assert from 'node:assert/strict';
import handleYahooRequest from '../server/yahoo.mjs';

const originalFetch = globalThis.fetch;

test('Yahoo chart endpoint accepts symbols in the query string', async () => {
  let upstreamUrl;
  globalThis.fetch = async (input) => {
    upstreamUrl = new URL(input);
    return new Response('{"chart":{"result":[]}}', {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    const response = await handleYahooRequest(new Request(
      'https://trade-nexus.example/api/yahoo/chart?symbol=RELIANCE.NS&range=1d&interval=5m'
    ));

    assert.equal(response.status, 200);
    assert.equal(upstreamUrl.pathname, '/v8/finance/chart/RELIANCE.NS');
    assert.equal(upstreamUrl.searchParams.get('range'), '1d');
    assert.equal(upstreamUrl.searchParams.get('interval'), '5m');
    assert.equal(upstreamUrl.searchParams.has('symbol'), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Yahoo fundamentals endpoint accepts symbols in the query string', async () => {
  let upstreamUrl;
  globalThis.fetch = async (input) => {
    upstreamUrl = new URL(input);
    return new Response('{}', { status: 200 });
  };

  try {
    const response = await handleYahooRequest(new Request(
      'https://trade-nexus.example/api/yahoo/fundamentals?symbol=RELIANCE.NS&type=trailingMarketCap'
    ));

    assert.equal(response.status, 200);
    assert.equal(
      upstreamUrl.pathname,
      '/ws/fundamentals-timeseries/v1/finance/timeseries/RELIANCE.NS'
    );
    assert.equal(upstreamUrl.searchParams.get('type'), 'trailingMarketCap');
    assert.equal(upstreamUrl.searchParams.has('symbol'), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Yahoo quote endpoints reject missing or malformed query symbols', async () => {
  globalThis.fetch = async () => {
    throw new Error('fetch should not be called for an invalid symbol');
  };

  try {
    for (const url of [
      'https://trade-nexus.example/api/yahoo/chart',
      'https://trade-nexus.example/api/yahoo/chart?symbol=NOT%20A%20TICKER',
    ]) {
      const response = await handleYahooRequest(new Request(url));
      assert.equal(response.status, 400);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});
