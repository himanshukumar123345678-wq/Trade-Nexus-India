import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getMarketstackQuote,
  getPaperTradeQuote,
  MarketstackError,
  parseIndianSymbol,
} from '../server/marketstack.mjs';

const originalApiKey = process.env.MARKETSTACK_API_KEY;
const originalFetch = globalThis.fetch;
const originalDateNow = Date.now;

function withProviders(apiKey, fetchImplementation, run) {
  if (apiKey === undefined) delete process.env.MARKETSTACK_API_KEY;
  else process.env.MARKETSTACK_API_KEY = apiKey;
  globalThis.fetch = fetchImplementation;
  return Promise.resolve()
    .then(run)
    .finally(() => {
      if (originalApiKey === undefined) delete process.env.MARKETSTACK_API_KEY;
      else process.env.MARKETSTACK_API_KEY = originalApiKey;
      globalThis.fetch = originalFetch;
      Date.now = originalDateNow;
    });
}

function currentYahooPayload(symbol, exchange, price, timestamp = Math.floor(Date.now() / 1000)) {
  return {
    chart: {
      result: [{
        meta: {
          symbol,
          exchangeName: exchange === 'BSE' ? 'BSE' : 'NSI',
          fullExchangeName: exchange,
          currency: 'INR',
          regularMarketPrice: price,
          regularMarketTime: timestamp,
        },
        timestamp: [timestamp],
        indicators: { quote: [{ close: [price] }] },
      }],
      error: null,
    },
  };
}

test('maps NSE and BSE identities to exchange-specific Marketstack symbols', () => {
  const mappings = [
    ['RELIANCE.NS', 'RELIANCE.XNSE'],
    ['TCS.XNSE', 'TCS.XNSE'],
    ['INFY.NS', 'INFY.XNSE'],
    ['HDFCBANK.NS', 'HDFCBANK.XNSE'],
    ['ICICIBANK.NS', 'ICICIBANK.XNSE'],
    ['RELIANCE.BO', 'RELIANCE.XBOM'],
    ['JPL.NS', 'JPL.XNSE'],
    ['JPL.BO', '545004.XBOM'],
    ['545004.BO', '545004.XBOM'],
    ['ASTRA MICROWAVE PRODUCTS', 'ASTRAMICRO.XNSE'],
    ['ESTER INDUSTRIES', 'ESTER.XNSE'],
  ];

  for (const [input, expected] of mappings) {
    assert.equal(parseIndianSymbol(input).marketstackSymbol, expected);
  }
});

test('uses the exact Marketstack EOD quote without synthesizing a price', async () => {
  const now = Date.parse('2026-12-04T10:10:00.000Z');
  Date.now = () => now;
  await withProviders('test-marketstack-key', async (input) => {
    const url = new URL(input);
    assert.equal(url.pathname, '/v1/eod/latest');
    assert.equal(url.searchParams.get('symbols'), 'RELIANCE.XNSE');
    assert.equal(url.searchParams.get('access_key'), 'test-marketstack-key');
    return new Response(JSON.stringify({
      data: [{
        symbol: 'RELIANCE',
        exchange: 'XNSE',
        close: 1398.25,
        date: '2026-12-04T00:00:00+0000',
      }],
    }), { status: 200 });
  }, async () => {
    const quote = await getMarketstackQuote('RELIANCE.NS');
    assert.equal(quote.symbol, 'RELIANCE.NS');
    assert.equal(quote.price, 1398.25);
    assert.equal(quote.referencePrice, 1398.25);
    assert.equal(quote.exchange, 'NSE');
    assert.equal(quote.simulated, true);
    assert.match(quote.source, /Marketstack end-of-day quote/);
  });
});

test('falls back to the exchange-matched Yahoo quote when Marketstack does not list JPL', async () => {
  const now = Math.floor(Date.now() / 1000);
  const calls = [];
  await withProviders('test-marketstack-key', async (input) => {
    const url = new URL(input);
    calls.push(url);
    if (url.hostname === 'api.marketstack.com') {
      assert.equal(url.searchParams.get('symbols'), '545004.XBOM');
      return new Response(JSON.stringify({
        error: {
          code: 'no_valid_symbols_provided',
          message: 'No valid symbols provided.',
        },
      }), { status: 422 });
    }

    assert.equal(url.hostname, 'query1.finance.yahoo.com');
    assert.equal(url.pathname, '/v8/finance/chart/JPL.BO');
    assert.equal(url.searchParams.get('interval'), '1m');
    return new Response(JSON.stringify(currentYahooPayload('JPL.BO', 'BSE', 1403.1, now)), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }, async () => {
    const quote = await getPaperTradeQuote({
      symbol: '545004.BO',
      exchange: 'BSE',
      isin: 'INE0BJO01010',
      instrumentId: 'BSE:INE0BJO01010',
      providerSymbol: 'JPL.BO',
    });
    assert.equal(calls.length, 2);
    assert.equal(quote.symbol, '545004.BO');
    assert.equal(quote.providerSymbol, 'JPL.BO');
    assert.equal(quote.exchange, 'BSE');
    assert.equal(quote.isin, 'INE0BJO01010');
    assert.equal(quote.price, 1403.1);
    assert.equal(quote.source, 'Yahoo Finance current quote');
  });
});

test('uses Yahoo Finance when Marketstack is not configured', async () => {
  const now = Math.floor(Date.now() / 1000);
  await withProviders(undefined, async (input) => {
    const url = new URL(input);
    assert.equal(url.hostname, 'query1.finance.yahoo.com');
    assert.equal(url.pathname, '/v8/finance/chart/JPL.NS');
    return new Response(JSON.stringify(currentYahooPayload('JPL.NS', 'NSE', 1403, now)), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }, async () => {
    const quote = await getPaperTradeQuote('JPL.NS');
    assert.equal(quote.price, 1403);
    assert.equal(quote.exchange, 'NSE');
    assert.equal(quote.isin, 'INE0BJO01010');
  });
});

test('does not place a quote when both providers fail validation', async () => {
  await withProviders('test-marketstack-key', async (input) => {
    const url = new URL(input);
    if (url.hostname === 'api.marketstack.com') {
      return new Response(JSON.stringify({
        error: { code: 'no_valid_symbols_provided' },
      }), { status: 422 });
    }
    return new Response(JSON.stringify(currentYahooPayload(
      'JPL.BO',
      'BSE',
      1403.1,
      Math.floor(Date.now() / 1000) - 25 * 60 * 60
    )), { status: 200 });
  }, async () => {
    await assert.rejects(
      getPaperTradeQuote('JPL.BO'),
      (error) => error instanceof MarketstackError &&
        error.code === 'YAHOO_NO_VALID_QUOTE'
    );
  });
});

test('rejects invalid Indian stock symbols', () => {
  assert.throws(
    () => parseIndianSymbol('NOT A REAL TICKER!'),
    (error) => error instanceof MarketstackError && error.code === 'INVALID_SYMBOL'
  );
});
