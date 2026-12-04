const EXCHANGES = {
  NSE: {
    suffix: 'NS',
    mic: 'XNSE',
  },
  BSE: {
    suffix: 'BO',
    mic: 'XBOM',
  },
};

const JIO_PLATFORMS = {
  NSE: {
    symbol: 'JPL.NS',
    exchange: 'NSE',
    isin: 'INE0BJO01010',
    instrumentId: 'NSE:INE0BJO01010',
    providerSymbol: 'JPL.NS',
    marketstackSymbol: 'JPL.XNSE',
  },
  BSE: {
    symbol: '545004.BO',
    exchange: 'BSE',
    isin: 'INE0BJO01010',
    instrumentId: 'BSE:INE0BJO01010',
    providerSymbol: 'JPL.BO',
    marketstackSymbol: '545004.XBOM',
  },
};

function normalizeExchange(value) {
  const exchange = String(value || '').trim().toUpperCase();
  if (['NSE', 'NSI', 'XNSE'].includes(exchange) || exchange.includes('NATIONAL STOCK EXCHANGE')) {
    return 'NSE';
  }
  if (
    ['BSE', 'BOM', 'XBOM'].includes(exchange) ||
    exchange.includes('BOMBAY')
  ) {
    return 'BSE';
  }
  return null;
}

function parseSymbol(value) {
  const symbol = String(value || '').trim().toUpperCase();
  const match = symbol.match(/^(.*?)(?:\.(NS|BO|XNSE|XBOM))?$/);
  if (!match || !match[1]) return null;

  const suffix = match[2];
  return {
    symbol,
    ticker: match[1],
    exchange: suffix
      ? suffix === 'BO' || suffix === 'XBOM'
        ? 'BSE'
        : 'NSE'
      : null,
  };
}

export function resolveIndianStockIdentity(stock) {
  const input = typeof stock === 'string'
    ? { symbol: stock }
    : stock && typeof stock === 'object' && !Array.isArray(stock)
      ? stock
      : {};
  const parsed = parseSymbol(input.symbol || input.stockName || input.providerSymbol);
  if (!parsed) {
    throw new Error('Choose a valid NSE or BSE stock symbol.');
  }

  const explicitExchange = normalizeExchange(
    input.exchange || input.exchDisp || input.exchangeName
  );
  if (input.exchange || input.exchDisp || input.exchangeName) {
    if (!explicitExchange) {
      throw new Error('The selected stock has an unsupported exchange.');
    }
  }
  if (parsed.exchange && explicitExchange && parsed.exchange !== explicitExchange) {
    throw new Error('The selected stock exchange does not match its symbol.');
  }

  const exchange = parsed.exchange || explicitExchange || 'NSE';
  const inputProviderSymbol = parseSymbol(input.providerSymbol);
  if (
    input.providerSymbol &&
    (!inputProviderSymbol || (inputProviderSymbol.exchange && inputProviderSymbol.exchange !== exchange))
  ) {
    throw new Error('The selected stock quote symbol does not match its exchange.');
  }

  const jplIdentity = exchange === 'NSE'
    ? JIO_PLATFORMS.NSE
    : JIO_PLATFORMS.BSE;
  const isJioPlatforms = (
    (exchange === 'NSE' && ['JPL', 'JPL.NS', 'JPL.XNSE'].includes(parsed.symbol))
    || (exchange === 'BSE' && [
      'JPL',
      'JPL.BO',
      'JPL.XBOM',
      '545004',
      '545004.BO',
      '545004.XBOM',
    ].includes(parsed.symbol))
  );

  let identity;
  if (isJioPlatforms) {
    identity = { ...jplIdentity };
  } else {
    const exchangeInfo = EXCHANGES[exchange];
    if (!/^[A-Z0-9&._-]{1,32}$/.test(parsed.ticker)) {
      throw new Error('Choose a valid NSE or BSE stock symbol.');
    }
    const normalizedSymbol = `${parsed.ticker}.${exchangeInfo.suffix}`;
    const providerSymbol = input.providerSymbol
      ? inputProviderSymbol.exchange
        ? `${inputProviderSymbol.ticker}.${exchangeInfo.suffix}`
        : `${inputProviderSymbol.ticker}.${exchangeInfo.suffix}`
      : `${parsed.ticker}.${exchangeInfo.suffix}`;
    if (inputProviderSymbol && inputProviderSymbol.ticker !== parsed.ticker) {
      throw new Error('The selected stock quote symbol does not match its listing.');
    }
    identity = {
      symbol: normalizedSymbol,
      exchange,
      isin: null,
      instrumentId: `${exchange}:${parsed.ticker}`,
      providerSymbol,
      marketstackSymbol: `${parsed.ticker}.${exchangeInfo.mic}`,
    };
  }

  if (input.isin !== undefined && input.isin !== identity.isin) {
    throw new Error('The selected stock ISIN does not match its listing.');
  }
  if (input.instrumentId !== undefined && input.instrumentId !== identity.instrumentId) {
    throw new Error('The selected stock instrument identifier does not match its listing.');
  }
  if (input.providerSymbol && input.providerSymbol.toUpperCase() !== identity.providerSymbol) {
    throw new Error('The selected stock quote symbol does not match its listing.');
  }
  if (
    input.symbol &&
    parsed.ticker !== identity.symbol.replace(/\.(NS|BO)$/i, '') &&
    !isJioPlatforms
  ) {
    throw new Error('The selected stock symbol does not match its listing.');
  }
  if (input.symbol && isJioPlatforms && parsed.exchange !== exchange && !explicitExchange) {
    throw new Error('The selected stock exchange does not match its symbol.');
  }

  return identity;
}

export function validateStockIdentityClaims(stock, identity) {
  const input = typeof stock === 'object' && stock !== null ? stock : {};
  for (const field of ['exchange', 'isin', 'instrumentId', 'providerSymbol']) {
    if (input[field] !== undefined && input[field] !== identity[field]) {
      throw new Error(`The selected stock ${field} does not match its listing.`);
    }
  }
  return identity;
}
