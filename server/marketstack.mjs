import 'dotenv/config';
import { resolveIndianStockIdentity } from '../shared/stock-identity.mjs';
import { readYahooQuote } from '../shared/yahoo-quote.mjs';

const API_URL = 'https://api.marketstack.com/v1/';
const MARKETSTACK_ERROR_STATUS = 503;
const SYMBOL_ALIASES = new Map([
  ['ASTRA MICROWAVE PRODUCTS', 'ASTRAMICRO'],
  ['ASTRA MICROWAVE PRODUCTS LIMITED', 'ASTRAMICRO'],
  ['ASTRA MICROWAVE PRODUCTS LTD', 'ASTRAMICRO'],
  ['ESTER INDUSTRIES', 'ESTER'],
  ['ESTER INDUSTRIES LIMITED', 'ESTER'],
  ['ESTER INDUSTRIES LTD', 'ESTER'],
]);

export class MarketstackError extends Error {
  constructor(message, status = MARKETSTACK_ERROR_STATUS, code = 'MARKETSTACK_UNAVAILABLE') {
    super(message);
    this.name = 'MarketstackError';
    this.status = status;
    this.code = code;
  }
}

export function parseIndianSymbol(value) {
  const symbol = typeof value === 'string'
    ? value.trim().toUpperCase()
    : value;
  const alias = typeof symbol === 'string'
    ? SYMBOL_ALIASES.get(symbol) || symbol
    : symbol;
  let identity;
  try {
    identity = resolveIndianStockIdentity(alias);
  } catch (error) {
    throw new MarketstackError(
      error.message || 'Choose a valid NSE or BSE stock symbol.',
      400,
      'INVALID_SYMBOL'
    );
  }
  const exchangeMic = identity.exchange === 'BSE' ? 'XBOM' : 'XNSE';
  return {
    ticker: identity.marketstackSymbol.slice(0, -exchangeMic.length - 1),
    exchangeMic,
    exchange: identity.exchange,
    marketstackSymbol: identity.marketstackSymbol,
    symbol: identity.symbol,
    providerSymbol: identity.providerSymbol,
    isin: identity.isin,
    instrumentId: identity.instrumentId,
  };
}

function normalizePositivePrice(value) {
  const price = Number(value);
  return Number.isFinite(price) && price > 0 && price <= 99999999.99
    ? Number(price.toFixed(2))
    : null;
}

function paperQuote(parsedSymbol, price, source, timestamp = null) {
  return {
    symbol: parsedSymbol.symbol,
    exchange: parsedSymbol.exchange,
    isin: parsedSymbol.isin,
    instrumentId: parsedSymbol.instrumentId,
    providerSymbol: parsedSymbol.providerSymbol,
    marketstackSymbol: parsedSymbol.marketstackSymbol,
    price,
    referencePrice: price,
    quoteTimestamp: timestamp,
    timestamp,
    source,
    simulated: true,
    simulationReason: 'paper_trade',
  };
}

function providerError(response, payload) {
  const status = response.status >= 400 ? response.status : MARKETSTACK_ERROR_STATUS;
  const providerCode = String(payload?.error?.code || payload?.code || '');
  return new MarketstackError(
    'Marketstack could not provide stock data. Check the API key, account access, and symbol.',
    status,
    providerCode ? `MARKETSTACK_${providerCode.toUpperCase()}` : 'MARKETSTACK_PROVIDER_ERROR'
  );
}

function marketstackQuoteTime(value) {
  if (typeof value !== 'string') return null;
  const date = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const timestamp = new Date(`${date}T15:30:00+05:30`).getTime();
  return Number.isFinite(timestamp) ? Math.floor(timestamp / 1000) : null;
}

export async function getMarketstackQuote(value) {
  const parsedSymbol = parseIndianSymbol(value);
  const apiKey = process.env.MARKETSTACK_API_KEY?.trim();
  if (!apiKey) {
    throw new MarketstackError(
      'Market data is not configured. Set the server-side MARKETSTACK_API_KEY.',
      MARKETSTACK_ERROR_STATUS,
      'MARKETSTACK_NOT_CONFIGURED'
    );
  }

  const url = new URL('eod/latest', API_URL);
  url.searchParams.set('access_key', apiKey);
  url.searchParams.set('symbols', parsedSymbol.marketstackSymbol);

  let response;
  try {
    response = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new MarketstackError('The Marketstack API could not be reached.', 502);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    if (response.status !== 429) {
      throw new MarketstackError('Marketstack returned an invalid response.', 502);
    }
  }

  if (!response.ok || payload?.error || payload?.code) {
    throw providerError(response, payload);
  }

  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const row = rows.find((item) => {
    const symbol = String(item.symbol || '').toUpperCase();
    const exchange = String(item.exchange || '').toUpperCase();
    return symbol === parsedSymbol.marketstackSymbol
      || (symbol === parsedSymbol.ticker && exchange === parsedSymbol.exchangeMic);
  });
  const referencePrice = normalizePositivePrice(row?.close ?? row?.last);
  const timestamp = marketstackQuoteTime(row?.date);
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (
    referencePrice === null ||
    !timestamp ||
    timestamp > nowSeconds + 300 ||
    nowSeconds - timestamp > 24 * 60 * 60
  ) {
    throw new MarketstackError(
      'Marketstack returned no current, valid end-of-day quote for this symbol.',
      502,
      'MARKETSTACK_NO_CURRENT_DATA'
    );
  }

  return paperQuote(parsedSymbol, referencePrice, 'Marketstack end-of-day quote', timestamp);
}

export async function getYahooFinanceQuote(value) {
  const parsedSymbol = parseIndianSymbol(value);
  const url = new URL(
    `/v8/finance/chart/${encodeURIComponent(parsedSymbol.providerSymbol)}`,
    'https://query1.finance.yahoo.com'
  );
  url.searchParams.set('range', '1d');
  url.searchParams.set('interval', '1m');
  let response;
  try {
    response = await fetch(url, {
      headers: {
        accept: 'application/json',
        'user-agent': 'Mozilla/5.0 TradeNexusIndia/1.0',
      },
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new MarketstackError('Yahoo Finance could not be reached for a current quote.', 502, 'YAHOO_UNAVAILABLE');
  }
  if (!response.ok) {
    throw new MarketstackError(
      `Yahoo Finance could not provide a quote (HTTP ${response.status}).`,
      502,
      'YAHOO_PROVIDER_ERROR'
    );
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new MarketstackError('Yahoo Finance returned an invalid quote response.', 502, 'YAHOO_INVALID_RESPONSE');
  }

  let quote;
  try {
    quote = readYahooQuote(payload, parsedSymbol);
  } catch (error) {
    throw new MarketstackError(
      error.message || 'Yahoo Finance did not return a valid quote.',
      502,
      'YAHOO_NO_VALID_QUOTE'
    );
  }
  return {
    ...paperQuote(
      parsedSymbol,
      quote.price,
      'Yahoo Finance current quote',
      quote.quoteTimestamp
    ),
    referencePrice: quote.price,
  };
}

export async function getPaperTradeQuote(value) {
  const parsedSymbol = parseIndianSymbol(value);
  try {
    return await getMarketstackQuote(parsedSymbol.symbol);
  } catch (marketstackError) {
    if (!(marketstackError instanceof MarketstackError)) throw marketstackError;
    console.warn('Marketstack quote failed; checking Yahoo Finance fallback.', {
      code: marketstackError.code,
      symbol: parsedSymbol.symbol,
    });
  }

  return getYahooFinanceQuote({
    symbol: parsedSymbol.symbol,
    exchange: parsedSymbol.exchange,
    isin: parsedSymbol.isin,
    instrumentId: parsedSymbol.instrumentId,
    providerSymbol: parsedSymbol.providerSymbol,
  });
}
