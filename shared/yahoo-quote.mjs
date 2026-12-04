export const MAX_YAHOO_QUOTE_AGE_SECONDS = 24 * 60 * 60;

function quoteExchange(meta) {
  const values = [meta.exchangeName, meta.fullExchangeName]
    .filter(Boolean)
    .map((value) => String(value).toUpperCase());
  if (values.some((value) =>
    ['NSE', 'NSI', 'XNSE'].includes(value) ||
    value.includes('NATIONAL STOCK EXCHANGE')
  )) {
    return 'NSE';
  }
  if (values.some((value) =>
    ['BSE', 'BOM', 'XBOM'].includes(value) ||
    value.includes('BOMBAY STOCK EXCHANGE')
  )) {
    return 'BSE';
  }
  return null;
}

export function readYahooQuote(payload, identity, now = Date.now()) {
  const result = payload?.chart?.result?.[0];
  const meta = result?.meta;
  if (!meta) {
    throw new Error(payload?.chart?.error?.description || 'No quote was returned by Yahoo Finance.');
  }
  if (String(meta.symbol || '').toUpperCase() !== identity.providerSymbol) {
    throw new Error('Yahoo Finance returned a quote for a different stock.');
  }
  if (quoteExchange(meta) !== identity.exchange) {
    throw new Error('Yahoo Finance returned a quote for a different exchange.');
  }
  if (meta.currency && String(meta.currency).toUpperCase() !== 'INR') {
    throw new Error('Yahoo Finance returned a quote in an unsupported currency.');
  }

  const timestamps = result.timestamp || [];
  const lastIndex = timestamps.length - 1;
  const close = result.indicators?.quote?.[0]?.close?.[lastIndex];
  const quoteTime = Number.isFinite(meta.regularMarketTime)
    ? meta.regularMarketTime
    : timestamps[lastIndex];
  const price = Number.isFinite(meta.regularMarketPrice)
    ? meta.regularMarketPrice
    : close;
  const nowSeconds = Math.floor(now / 1000);
  if (
    !Number.isFinite(price) ||
    price <= 0 ||
    price > 99999999.99 ||
    !Number.isFinite(quoteTime) ||
    quoteTime <= 0 ||
    quoteTime > nowSeconds + 300 ||
    nowSeconds - quoteTime > MAX_YAHOO_QUOTE_AGE_SECONDS
  ) {
    throw new Error('Yahoo Finance did not provide a current, valid quote.');
  }

  return {
    price: Number(price.toFixed(2)),
    quoteTimestamp: quoteTime,
    currency: meta.currency || 'INR',
    meta,
  };
}
