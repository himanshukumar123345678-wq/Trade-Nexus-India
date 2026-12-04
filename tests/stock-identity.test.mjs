import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveIndianStockIdentity } from '../shared/stock-identity.mjs';
import { readYahooQuote } from '../shared/yahoo-quote.mjs';

test('resolves JPL NSE and BSE listings without mixing their symbols', () => {
  const nse = resolveIndianStockIdentity({
    symbol: 'JPL.NS',
    exchange: 'NSE',
    exchDisp: 'NSE',
  });
  const bse = resolveIndianStockIdentity({
    symbol: 'JPL.BO',
    exchange: 'BSE',
    exchDisp: 'Bombay',
  });

  assert.deepEqual(nse, {
    symbol: 'JPL.NS',
    exchange: 'NSE',
    isin: 'INE0BJO01010',
    instrumentId: 'NSE:INE0BJO01010',
    providerSymbol: 'JPL.NS',
    marketstackSymbol: 'JPL.XNSE',
  });
  assert.deepEqual(bse, {
    symbol: '545004.BO',
    exchange: 'BSE',
    isin: 'INE0BJO01010',
    instrumentId: 'BSE:INE0BJO01010',
    providerSymbol: 'JPL.BO',
    marketstackSymbol: '545004.XBOM',
  });
});

test('uses a stable exchange-specific identity for other searched listings', () => {
  assert.deepEqual(resolveIndianStockIdentity({
    symbol: 'TCS.NS',
    exchange: 'NSI',
  }), {
    symbol: 'TCS.NS',
    exchange: 'NSE',
    isin: null,
    instrumentId: 'NSE:TCS',
    providerSymbol: 'TCS.NS',
    marketstackSymbol: 'TCS.XNSE',
  });
  assert.equal(resolveIndianStockIdentity('RELIANCE').symbol, 'RELIANCE.NS');
});

test('rejects identity claims that mismatch the selected listing', () => {
  assert.throws(
    () => resolveIndianStockIdentity({
      symbol: 'JPL.NS',
      exchange: 'BSE',
      isin: 'INE0BJO01010',
      instrumentId: 'BSE:INE0BJO01010',
      providerSymbol: 'JPL.BO',
    }),
    /exchange does not match/
  );
  assert.throws(
    () => resolveIndianStockIdentity({
      symbol: '545004.BO',
      exchange: 'BSE',
      isin: 'INE0BJO01010',
      instrumentId: 'BSE:INE0BJO01010',
      providerSymbol: '545004.BO',
    }),
    /quote symbol does not match/
  );
});

test('validates Yahoo quotes against ticker, exchange, currency, and freshness', () => {
  const now = Date.parse('2026-12-04T10:10:00.000Z');
  const identity = resolveIndianStockIdentity('545004.BO');
  const timestamp = Math.floor(now / 1000) - 60;
  const payload = {
    chart: {
      result: [{
        meta: {
          symbol: 'JPL.BO',
          exchangeName: 'BSE',
          fullExchangeName: 'BSE',
          currency: 'INR',
          regularMarketPrice: 1403.1,
          regularMarketTime: timestamp,
        },
        timestamp: [timestamp],
        indicators: { quote: [{ close: [1403.1] }] },
      }],
    },
  };

  assert.equal(readYahooQuote(payload, identity, now).price, 1403.1);
  assert.throws(() => readYahooQuote({
    chart: { result: [{ ...payload.chart.result[0], meta: { ...payload.chart.result[0].meta, symbol: 'JPL.NS' } }] },
  }, identity, now), /different stock/);
  assert.throws(() => readYahooQuote({
    chart: { result: [{ ...payload.chart.result[0], meta: { ...payload.chart.result[0].meta, regularMarketTime: timestamp - 25 * 60 * 60 } }] },
  }, identity, now), /current, valid quote/);
});
