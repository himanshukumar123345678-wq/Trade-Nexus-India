import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCashAfterTrade,
  calculateTradeCharges,
  calculateHoldings,
  validatePaperOrder,
} from '../server/portfolio.mjs';
import { persistPaperTrade, resolveTradeIdentity } from '../server/trades.mjs';

function createMemoryConnection(startingCash) {
  let cash = startingCash;
  let trades = [];
  let transaction = null;
  let nextTradeId = 1;
  return {
    async beginTransaction() {
      transaction = { cash, trades: [...trades] };
    },
    async execute(sql, parameters) {
      if (sql.startsWith('SELECT balance')) {
        return [[{ balance: transaction.cash }], []];
      }
      if (sql.startsWith('SELECT stock_name')) {
        return [transaction.trades, []];
      }
      if (sql.startsWith('INSERT INTO trades')) {
        transaction.trades.push({
          stock_name: parameters[1],
          transaction_type: parameters[2],
          quantity: parameters[3],
          price: parameters[4],
        });
        return [{ insertId: nextTradeId++ }, []];
      }
      if (sql.startsWith('UPDATE tn_virtual_accounts')) {
        transaction.cash = parameters[0];
        return [{ affectedRows: 1 }, []];
      }
      throw new Error(`Unexpected SQL in memory connection: ${sql}`);
    },
    async commit() {
      cash = transaction.cash;
      trades = transaction.trades;
      transaction = null;
    },
    async rollback() {
      transaction = null;
    },
    get snapshot() {
      return { cash, trades: [...trades] };
    },
  };
}

test('one-share buys and sells update the paper wallet with charges', () => {
  const startingCash = 5000;
  const buy = validatePaperOrder({
    stockName: 'JPL.NS',
    type: 'BUY',
    quantity: 1,
    price: 1403,
  }, startingCash, {});
  const afterBuy = calculateCashAfterTrade(
    startingCash,
    buy.side,
    buy.total,
    buy.charges
  );
  const holdings = calculateHoldings([{
    stock_name: buy.symbol,
    transaction_type: 'BUY',
    quantity: buy.quantity,
    price: buy.price,
  }]).holdings;
  const sell = validatePaperOrder({
    stockName: 'JPL.NS',
    type: 'SELL',
    quantity: 1,
    price: 1405,
  }, afterBuy, holdings);
  const afterSell = calculateCashAfterTrade(
    afterBuy,
    sell.side,
    sell.total,
    sell.charges
  );

  assert.equal(afterBuy, startingCash - buy.total - buy.charges.totalCharges);
  assert.equal(afterSell, afterBuy + sell.total - sell.charges.totalCharges);
  assert.deepEqual(calculateHoldings([
    {
      stock_name: 'JPL.NS',
      transaction_type: 'BUY',
      quantity: 1,
      price: 1403,
    },
    {
      stock_name: 'JPL.NS',
      transaction_type: 'SELL',
      quantity: 1,
      price: 1405,
    },
  ]).holdings, {});
});

test('legacy bare NSE symbols and Yahoo BSE aliases restore to separate listings', () => {
  const portfolio = calculateHoldings([
    {
      stock_name: 'RELIANCE',
      transaction_type: 'BUY',
      quantity: 1,
      price: 1400,
    },
    {
      stock_name: 'RELIANCE.BO',
      transaction_type: 'BUY',
      quantity: 1,
      price: 1401,
    },
    {
      stock_name: 'JPL.BO',
      transaction_type: 'BUY',
      quantity: 1,
      price: 1403,
    },
  ]);
  assert.deepEqual(Object.keys(portfolio.holdings).sort(), [
    '545004.BO',
    'RELIANCE.BO',
    'RELIANCE.NS',
  ]);
});

test('validates transaction charges before accepting one-share buys', () => {
  const charges = calculateTradeCharges('BUY', 1403);
  assert.throws(
    () => validatePaperOrder({
      stockName: 'JPL.NS',
      type: 'BUY',
      quantity: 1,
      price: 1403,
    }, 1403 + charges.totalCharges - 0.01, {}),
    /Insufficient virtual cash/
  );
});

test('preserves selected JPL exchange identifiers for the trade request', () => {
  assert.deepEqual(resolveTradeIdentity({
    stockName: '545004.BO',
    symbol: '545004.BO',
    exchange: 'BSE',
    isin: 'INE0BJO01010',
    instrumentId: 'BSE:INE0BJO01010',
    providerSymbol: 'JPL.BO',
  }), {
    symbol: '545004.BO',
    exchange: 'BSE',
    isin: 'INE0BJO01010',
    instrumentId: 'BSE:INE0BJO01010',
    providerSymbol: 'JPL.BO',
    marketstackSymbol: '545004.XBOM',
  });

  assert.throws(() => resolveTradeIdentity({
    stockName: 'JPL.NS',
    symbol: '545004.BO',
    exchange: 'BSE',
    isin: 'INE0BJO01010',
    instrumentId: 'BSE:INE0BJO01010',
    providerSymbol: 'JPL.BO',
  }), /do not match/);
});

test('paper trade transactions persist one-share buys and sells with matching wallet balances', async () => {
  const connection = createMemoryConnection(5000);
  const identity = resolveTradeIdentity({
    stockName: 'JPL.NS',
    symbol: 'JPL.NS',
    exchange: 'NSE',
    isin: 'INE0BJO01010',
    instrumentId: 'NSE:INE0BJO01010',
    providerSymbol: 'JPL.NS',
  });

  const buyResponse = await persistPaperTrade(
    connection,
    'user-1',
    { type: 'BUY', quantity: 1 },
    identity,
    { price: 1403, source: 'Yahoo Finance current quote', timestamp: 100, simulated: true }
  );
  const buy = await buyResponse.json();
  assert.equal(buyResponse.status, 201);
  assert.equal(buy.stock_name, 'JPL.NS');
  assert.equal(buy.exchange, 'NSE');
  assert.equal(buy.isin, 'INE0BJO01010');
  assert.equal(connection.snapshot.cash, 5000 - 1403 - buy.charges);
  assert.equal(connection.snapshot.trades.length, 1);

  const sellResponse = await persistPaperTrade(
    connection,
    'user-1',
    { type: 'SELL', quantity: 1 },
    identity,
    { price: 1405, source: 'Yahoo Finance current quote', timestamp: 101, simulated: true }
  );
  const sell = await sellResponse.json();
  assert.equal(sellResponse.status, 201);
  assert.equal(connection.snapshot.cash, 5000 - 1403 - buy.charges + 1405 - sell.charges);
  assert.deepEqual(calculateHoldings(connection.snapshot.trades).holdings, {});
});
