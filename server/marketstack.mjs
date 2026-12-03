import 'dotenv/config';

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
  const symbol = typeof value === 'string' ? value.trim().toUpperCase() : '';
  const match = symbol.match(/^(.*?)(?:\.(NS|BO|XNSE|XBOM))?$/);
  const requestedTicker = match?.[1] || '';
  const ticker = SYMBOL_ALIASES.get(requestedTicker) || requestedTicker;
  if (!/^[A-Z0-9&._-]{1,32}$/.test(ticker)) {
    throw new MarketstackError('Choose a valid NSE or BSE stock symbol.', 400, 'INVALID_SYMBOL');
  }

  const requestedExchange = match?.[2];
  const exchangeMic = requestedExchange === 'BO' || requestedExchange === 'XBOM'
    ? 'XBOM'
    : 'XNSE';
  return {
    ticker,
    exchangeMic,
    exchange: exchangeMic === 'XBOM' ? 'BSE' : 'NSE',
    marketstackSymbol: `${ticker}.${exchangeMic}`,
    symbol: `${ticker}.${exchangeMic === 'XBOM' ? 'BO' : 'NS'}`,
  };
}

function normalizePositivePrice(value) {
  const price = Number(value);
  return Number.isFinite(price) && price > 0 && price <= 99999999.99
    ? Number(price.toFixed(2))
    : null;
}

function simulatePrice(basePrice, symbol) {
  const minute = Math.floor(Date.now() / 60000);
  let hash = 2166136261;
  for (const character of `${symbol}:${minute}`) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0;
  }
  const movement = (hash / 0xffffffff - 1) * 0.001;
  return Number(Math.max(0.01, basePrice * (1 + movement)).toFixed(2));
}

function simulatedQuote(parsedSymbol, price, reason, referencePrice = null, timestamp = null) {
  const source = reason === 'marketstack_eod'
    ? 'Simulated price (Marketstack EOD reference)'
    : reason === 'marketstack_rate_limit'
      ? 'Simulated price (Marketstack rate limit)'
      : 'Simulated paper-trading price';
  return {
    symbol: parsedSymbol.symbol,
    marketstackSymbol: parsedSymbol.marketstackSymbol,
    exchange: parsedSymbol.exchange,
    price,
    referencePrice,
    timestamp,
    source,
    simulated: true,
    simulationReason: reason,
  };
}

function isRateLimit(response, payload) {
  const error = payload?.error;
  const code = String(error?.code || payload?.code || '');
  const message = String(error?.message || payload?.message || '');
  return response.status === 429 || /rate.?limit|usage.?limit|quota/i.test(`${code} ${message}`);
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

export async function getMarketstackQuote(value, fallbackPrice) {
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
    if (isRateLimit(response, payload)) {
      const basePrice = normalizePositivePrice(fallbackPrice);
      if (basePrice === null) {
        throw new MarketstackError(
          'Marketstack is rate-limited and no valid simulated price was supplied.',
          MARKETSTACK_ERROR_STATUS,
          'MARKETSTACK_RATE_LIMITED'
        );
      }
      return simulatedQuote(
        parsedSymbol,
        simulatePrice(basePrice, parsedSymbol.marketstackSymbol),
        'marketstack_rate_limit'
      );
    }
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
  if (referencePrice === null) {
    throw new MarketstackError(
      'Marketstack returned no valid end-of-day price for this symbol.',
      502,
      'MARKETSTACK_NO_DATA'
    );
  }

  const appPrice = normalizePositivePrice(fallbackPrice);
  return simulatedQuote(
    parsedSymbol,
    simulatePrice(appPrice ?? referencePrice, parsedSymbol.marketstackSymbol),
    'marketstack_eod',
    referencePrice,
    typeof row.date === 'string' ? row.date : null
  );
}
