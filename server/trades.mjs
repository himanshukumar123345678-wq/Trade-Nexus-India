import {
  AuthenticationError,
  requireAuthenticatedUser,
} from './auth.mjs';
import {
  databaseErrorResponse,
  getDatabasePool,
  jsonResponse,
} from './database.mjs';
import { calculateCashAfterTrade, calculateHoldings, validatePaperOrder } from './portfolio.mjs';
import { getPaperTradeQuote, MarketstackError } from './marketstack.mjs';
import { resolveIndianStockIdentity } from '../shared/stock-identity.mjs';

async function getAccount(request) {
  try {
    return { account: await requireAuthenticatedUser(request) };
  } catch (error) {
    if (error instanceof AuthenticationError) {
      return { response: jsonResponse(401, { error: error.message, code: 'AUTH_REQUIRED' }) };
    }
    return { response: databaseErrorResponse(error) };
  }
}

export function resolveTradeIdentity(body) {
  const identity = resolveIndianStockIdentity({
    ...body,
    symbol: body.symbol || body.stockName,
  });
  if (body.stockName) {
    const stockNameIdentity = resolveIndianStockIdentity(body.stockName);
    if (stockNameIdentity.instrumentId !== identity.instrumentId) {
      throw new Error('The stock symbol and instrument identifier do not match.');
    }
  }
  return identity;
}

export async function persistPaperTrade(connection, accountId, body, identity, quote) {
  await connection.beginTransaction();
  try {
    const [accounts] = await connection.execute(
      'SELECT balance FROM tn_virtual_accounts WHERE user_id = ? FOR UPDATE',
      [accountId]
    );
    if (!accounts.length) {
      await connection.rollback();
      return jsonResponse(404, { error: 'Virtual account was not found.' });
    }

    const [trades] = await connection.execute(
      `SELECT stock_name, transaction_type, quantity, price
       FROM trades WHERE user_id = ? ORDER BY trade_date ASC, id ASC`,
      [accountId]
    );
    const cash = Number(accounts[0].balance);
    let order;
    try {
      order = validatePaperOrder({
        stockName: identity.symbol,
        type: body.type,
        quantity: body.quantity,
        price: quote.price,
      }, cash, calculateHoldings(trades).holdings);
    } catch (error) {
      await connection.rollback();
      return jsonResponse(400, { error: error.message });
    }

    const nextCash = calculateCashAfterTrade(cash, order.side, order.total, order.charges);
    const [result] = await connection.execute(
      'INSERT INTO trades (user_id, stock_name, transaction_type, quantity, price) VALUES (?, ?, ?, ?, ?)',
      [accountId, order.symbol, order.side, order.quantity, order.price]
    );
    await connection.execute(
      'UPDATE tn_virtual_accounts SET balance = ? WHERE user_id = ?',
      [nextCash, accountId]
    );
    await connection.commit();
    return jsonResponse(201, {
      id: Number(result.insertId),
      stock_name: order.symbol,
      transaction_type: order.side,
      quantity: order.quantity,
      price: order.price,
      exchange: identity.exchange,
      isin: identity.isin,
      instrumentId: identity.instrumentId,
      providerSymbol: identity.providerSymbol,
      trade_date: new Date().toISOString(),
      cash: nextCash,
      charges: order.charges.totalCharges,
      source: quote.source,
      quoteTimestamp: quote.timestamp,
      referencePrice: quote.referencePrice,
      simulated: quote.simulated,
      simulationReason: quote.simulationReason,
    });
  } catch (error) {
    await connection.rollback();
    throw error;
  }
}

export default async function handleTradesRequest(request) {
  if (!['GET', 'POST'].includes(request.method)) {
    return jsonResponse(405, { error: 'Only GET and POST requests are supported.' }, { allow: 'GET, POST' });
  }

  const { account, response } = await getAccount(request);
  if (response) return response;

  const pool = getDatabasePool();
  if (request.method === 'GET') {
    try {
      const [accounts] = await pool.execute(
        'SELECT balance FROM tn_virtual_accounts WHERE user_id = ? LIMIT 1',
        [account.id]
      );
      if (!accounts.length) return jsonResponse(404, { error: 'Virtual account was not found.' });
      const [trades] = await pool.execute(
        `SELECT id, stock_name, transaction_type, quantity, price, trade_date
         FROM trades WHERE user_id = ? ORDER BY trade_date ASC, id ASC`,
        [account.id]
      );
      return jsonResponse(200, { cash: Number(accounts[0].balance), trades });
    } catch (error) {
      return databaseErrorResponse(error);
    }
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse(400, { error: 'Request body must be valid JSON.' });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse(400, { error: 'Order details are invalid.' });
  }

  let identity;
  try {
    identity = resolveTradeIdentity(body);
  } catch (error) {
    return jsonResponse(400, {
      error: error.message || 'Choose a valid NSE or BSE stock symbol.',
      code: 'INVALID_STOCK_IDENTITY',
    });
  }

  let quote;
  try {
    quote = await getPaperTradeQuote(identity);
  } catch (error) {
    if (error instanceof MarketstackError) {
      return jsonResponse(error.status, { error: error.message, code: error.code });
    }
    console.error('Could not prepare simulated trade price:', error);
    return jsonResponse(502, { error: 'Could not prepare the simulated trade price.' });
  }

  const connection = await pool.getConnection();
  try {
    return await persistPaperTrade(connection, account.id, body, identity, quote);
  } catch (error) {
    return databaseErrorResponse(error);
  } finally {
    connection.release();
  }
}
