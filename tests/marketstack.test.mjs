import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getMarketstackQuote,
  MarketstackError,
  parseIndianSymbol,
} from '../server/marketstack.mjs';

const originalApiKey = process.env.MARKETSTACK_API_KEY;
const originalFetch = globalThis.fetch;

function withMarketstack(apiKey, fetchImplementation, run) {
  if (apiKey === undefined) delete process.env.MARKETSTACK_API_KEY;
  else process.env.MARKETSTACK_API_KEY = apiKey;
  globalThis.fetch = fetchImplementation;
  return Promise.resolve()
    .then(run)
    .finally(() => {
      if (originalApiKey === undefined) delete process.env.MARKETSTACK_API_KEY;
      else process.env.MARKETSTACK_API_KEY = originalApiKey;
      globalThis.fetch = originalFetch;
    });
}

test('maps NSE and BSE app symbols to Marketstack exchange suffixes', () => {
  const mappings = [
    ['RELIANCE.NS', 'RELIANCE.XNSE'],
    ['TCS.XNSE', 'TCS.XNSE'],
    ['INFY.NS', 'INFY.XNSE'],
    ['HDFCBANK.NS', 'HDFCBANK.XNSE'],
    ['ICICIBANK.NS', 'ICICIBANK.XNSE'],
    ['RELIANCE.BO', 'RELIANCE.XBOM'],
    ['ASTRA MICROWAVE PRODUCTS', 'ASTRAMICRO.XNSE'],
    ['ESTER INDUSTRIES', 'ESTER.XNSE'],
  ];

  for (const [input, expected] of mappings) {
    assert.equal(parseIndianSymbol(input).marketstackSymbol, expected);
  }
});

test('uses the app paper price when Marketstack returns delayed EOD data', async () => {
  await withMarketstack('test-marketstack-key', async (input) => {
    const url = new URL(input);
    assert.equal(url.pathname, '/v1/eod/latest');
    assert.equal(url.searchParams.get('symbols'), 'RELIANCE.XNSE');
    assert.equal(url.searchParams.get('access_key'), 'test-marketstack-key');
    return new Response(JSON.stringify({
      data: [{
        symbol: 'RELIANCE',
        exchange: 'XNSE',
        close: 1398.25,
        date: '2026-12-02T00:00:00+0000',
      }],
    }), { status: 200 });
  }, async () => {
    const quote = await getMarketstackQuote('RELIANCE.NS', 1401.75);
    assert.equal(quote.symbol, 'RELIANCE.NS');
    assert.ok(quote.price <= 1401.75);
    assert.ok(quote.price > 1400.34);
    assert.equal(quote.referencePrice, 1398.25);
    assert.equal(quote.simulated, true);
    assert.equal(quote.simulationReason, 'marketstack_eod');
    assert.match(quote.source, /EOD reference/);
  });
});

test('uses a simulated app price when Marketstack reports a rate limit', async () => {
  await withMarketstack('test-marketstack-key', async () =>
    new Response(JSON.stringify({
      error: { code: 'usage_limit_reached', message: 'Usage limit reached.' },
    }), { status: 429 }), async () => {
    const quote = await getMarketstackQuote('TCS.XNSE', 3456.78);
    assert.ok(quote.price <= 3456.78);
    assert.ok(quote.price >= 3453.32);
    assert.equal(quote.simulated, true);
    assert.equal(quote.simulationReason, 'marketstack_rate_limit');
    assert.match(quote.source, /rate limit/);
  });
});

test('uses the simulated price when Marketstack returns an unreadable rate-limit response', async () => {
  await withMarketstack('test-marketstack-key', async () =>
    new Response('rate limited', { status: 429 }), async () => {
    const quote = await getMarketstackQuote('INFY.NS', 1700);
    assert.equal(quote.simulated, true);
    assert.equal(quote.simulationReason, 'marketstack_rate_limit');
  });
});

test('reports missing Marketstack configuration instead of hiding it with a fallback', async () => {
  await withMarketstack(undefined, async () => {
    throw new Error('fetch should not be called without an API key');
  }, async () => {
    await assert.rejects(
      getMarketstackQuote('INFY.NS', 100),
      (error) => error instanceof MarketstackError
        && error.code === 'MARKETSTACK_NOT_CONFIGURED'
    );
  });
});

test('does not use simulated prices for non-rate-limit provider errors', async () => {
  await withMarketstack('test-marketstack-key', async () =>
    new Response(JSON.stringify({
      error: { code: 'invalid_access_key', message: 'Invalid access key.' },
    }), { status: 401 }), async () => {
    await assert.rejects(
      getMarketstackQuote('INFY.NS', 100),
      (error) => error instanceof MarketstackError
        && error.code === 'MARKETSTACK_INVALID_ACCESS_KEY'
    );
  });
});

test('rejects invalid Indian stock symbols', () => {
  assert.throws(
    () => parseIndianSymbol('NOT A REAL TICKER!'),
    (error) => error instanceof MarketstackError && error.code === 'INVALID_SYMBOL'
  );
});
