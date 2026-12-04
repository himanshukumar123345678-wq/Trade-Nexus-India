
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Navigate, useLocation, useNavigate } from 'react-router-dom';
import DashboardPage from './pages/DashboardPage';
import TradingPage from './pages/TradingPage';
import PortfolioPage from './pages/PortfolioPage';
import WatchlistPage from './pages/WatchlistPage';
import OrdersPage from './pages/OrdersPage';
import AnalyticsPage from './pages/AnalyticsPage';
import SettingsPage from './pages/SettingsPage';
import { resolveIndianStockIdentity } from '../shared/stock-identity.mjs';
import { readYahooQuote } from '../shared/yahoo-quote.mjs';
import { calculateTradeCharges } from '../shared/trade-math.mjs';

const APP_PAGES = [
  { path: '/dashboard', id: 'dashboard', label: 'Dashboard', icon: '⌂' },
  { path: '/trading', id: 'trading', label: 'Trading', icon: '↗' },
  { path: '/portfolio', id: 'portfolio', label: 'Portfolio', icon: '▦' },
  { path: '/watchlist', id: 'watchlist', label: 'Watchlist', icon: '★' },
  { path: '/orders', id: 'orders', label: 'Orders', icon: '≡' },
  { path: '/analytics', id: 'analytics', label: 'Analytics', icon: '◔' },
  { path: '/settings', id: 'settings', label: 'Settings', icon: '⚙' },
];

const STOCK_BRAND_MARKS = {
  RELIANCE: { mark: 'R', tone: 'reliance' },
  TCS: { mark: 'TCS', tone: 'tcs' },
  INFY: { mark: 'i', tone: 'infosys' },
  HDFCBANK: { mark: 'H', tone: 'hdfc' },
  ICICIBANK: { mark: 'i', tone: 'icici' },
  SBIN: { mark: 'SBI', tone: 'sbi' },
};

const GENERIC_BRAND_TONES = [
  'teal',
  'emerald',
  'cyan',
  'indigo',
  'purple',
  'rose',
  'orange',
  'lime',
  'sky',
  'fuchsia',
  'amber',
  'pink',
];

const getStockBrandMark = (symbol) => {
  const ticker = symbol.replace(/\.(NS|BO)$/i, '').toUpperCase();
  const knownBrand = STOCK_BRAND_MARKS[ticker];
  if (knownBrand) return knownBrand;

  const toneIndex = Array.from(ticker).reduce(
    (hash, character) => (hash * 31 + character.charCodeAt(0)) >>> 0,
    0
  ) % GENERIC_BRAND_TONES.length;

  return {
    mark: ticker.slice(0, 3),
    tone: `generic-${GENERIC_BRAND_TONES[toneIndex]}`,
  };
};

const INITIAL_CASH = 100000;
const GUEST_USER = 'Guest Trader';
const getPnlTone = (value) => value > 0 ? 'positive' : value < 0 ? 'negative' : 'neutral';
const getPnlValueClass = (value) => value > 0 ? 'profit-value' : value < 0 ? 'loss-value' : 'neutral-value';

const PNL_CHART_RANGES = {
  '1H': 60 * 60 * 1000,
  '1D': 24 * 60 * 60 * 1000,
  '1W': 7 * 24 * 60 * 60 * 1000,
  '1M': 30 * 24 * 60 * 60 * 1000,
  ALL: null,
};

const getDateTicks = (timestamps, showTime = false) => {
  const lastIndex = timestamps.length - 1;
  const indices = [...new Set([0, Math.floor(lastIndex / 2), lastIndex])];

  return indices.map((index) => {
    const date = new Date(timestamps[index]);
    return {
      index,
      label: showTime
        ? date.toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        : date.toLocaleDateString('en-IN', {
            day: 'numeric',
            month: 'short',
          }),
    };
  });
};

const createDemoMarketHistory = (stock, count = 21) => {
  const now = Math.floor(Date.now() / 1000);
  return Array.from({ length: count }, (_, index) => {
    const progress = index / Math.max(count - 1, 1);
    const movement =
      Math.sin(index * 0.78 + stock.symbol.length) * 0.018 +
      Math.sin(index * 0.31 + stock.symbol.length) * 0.009;
    return {
      time: now - (count - index - 1) * 24 * 60 * 60,
      price: Number((stock.price * (1 + movement * progress)).toFixed(2)),
    };
  });
};

const getLocalTradesKey = (user) => `tradeNexusTrades:${user}`;
const getLocalDepositsKey = (user) => `tradeNexusDeposits:${user}`;
const getLocalPendingOrdersKey = (user) => `tradeNexusPendingOrders:${user}`;
const getLocalPortfolioKey = (user) => `tradeNexusPortfolio:v1:${user}`;
const getLocalWatchlistKey = (user) => `tradeNexusWatchlist:v1:${user}`;
const APK_PROMPT_HIDDEN_KEY = 'tradeNexusApkPromptHidden';
const normalizeWatchlistSymbol = (symbol) =>
  resolveIndianStockIdentity(symbol).symbol;

const getMarketStatus = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const minuteOfDay = Number(values.hour) * 60 + Number(values.minute);
  const isWeekday = !['Sat', 'Sun'].includes(values.weekday);

  return isWeekday && minuteOfDay >= 555 && minuteOfDay < 930 ? 'Open' : 'Closed';
};

const readLocalDeposits = (user) => {
  const storedDeposits = localStorage.getItem(getLocalDepositsKey(user));
  if (storedDeposits === null) return 0;

  const deposits = Number(storedDeposits);
  if (!Number.isFinite(deposits) || deposits < 0) {
    throw new Error('Saved deposit data is invalid. Clear this browser’s deposit data to continue.');
  }
  return deposits;
};

const processMockPayment = async () =>
  new Promise((resolve) => window.setTimeout(() => resolve(true), 700));

const readLocalTrades = (user) => {
  const storedTrades = localStorage.getItem(getLocalTradesKey(user));
  if (!storedTrades) return [];

  const trades = JSON.parse(storedTrades);
  if (!Array.isArray(trades)) {
    throw new Error('Saved trade data is invalid. Clear this browser’s trade data to continue.');
  }
  return trades;
};

const readJsonResponse = async (response, requestName) => {
  const body = await response.text();
  try {
    return JSON.parse(body);
  } catch {
    if (response.status === 404) {
      throw new Error(`${requestName} endpoint was not found. Redeploy the app with its API routes.`);
    }
    throw new Error(`${requestName} returned an invalid response (HTTP ${response.status}).`);
  }
};

const isTradeStorageUnconfigured = (response, result) =>
  response.status === 503 && result.error === 'Trade storage is not configured.';

const restorePortfolio = (trades) => {
  let cash = INITIAL_CASH;
  const holdings = {};
  const chronologicalTrades = [...trades].sort(
    (first, second) =>
      new Date(first.trade_date).getTime() -
      new Date(second.trade_date).getTime()
  );

  const orders = chronologicalTrades.map((trade) => {
    const quantity = Number(trade.quantity);
    const price = Number(trade.price);
    const total = quantity * price;
    const side = trade.transaction_type;
    const symbol = resolveIndianStockIdentity(trade.stock_name).symbol;
    const charges =
      trade.charges && Number.isFinite(Number(trade.charges))
        ? Number(trade.charges)
        : calculateTradeCharges(side, total).totalCharges;
    let pnl = 0;

    if (side === 'BUY') {
      cash -= total + charges;
      const existing = holdings[symbol];
      const newQuantity = (existing?.qty || 0) + quantity;
      holdings[symbol] = {
        qty: newQuantity,
        avgPrice: existing
          ? (existing.qty * existing.avgPrice + total) / newQuantity
          : price,
      };
    } else {
      const holding = holdings[symbol];
      if (holding && holding.qty >= quantity) {
        pnl = (price - holding.avgPrice) * quantity;
        cash += total - charges;
        const remainingQuantity = holding.qty - quantity;
        if (remainingQuantity === 0) {
          delete holdings[symbol];
        } else {
          holdings[symbol] = { ...holding, qty: remainingQuantity };
        }
      }
    }

    return {
      id: trade.id,
      side,
      symbol,
      qty: quantity,
      price,
      pnl,
      total,
      time: new Date(trade.trade_date).toLocaleString(),
    };
  });

  return { cash, holdings, orders: orders.reverse() };
};

const calculateMovingAverage = (prices, period) =>
  prices.map((_, index) => {
    if (index < period - 1) return null;
    const window = prices.slice(index - period + 1, index + 1);
    return window.reduce((total, price) => total + price, 0) / period;
  });

const calculateRsi = (prices, period) => {
  const values = Array(prices.length).fill(null);
  if (prices.length <= period) return values;

  let averageGain = 0;
  let averageLoss = 0;
  for (let index = 1; index <= period; index += 1) {
    const change = prices[index] - prices[index - 1];
    averageGain += Math.max(change, 0);
    averageLoss += Math.max(-change, 0);
  }
  averageGain /= period;
  averageLoss /= period;

  const getRsi = () => {
    if (averageGain === 0 && averageLoss === 0) return 50;
    if (averageLoss === 0) return 100;
    if (averageGain === 0) return 0;
    const relativeStrength = averageGain / averageLoss;
    return 100 - 100 / (1 + relativeStrength);
  };

  values[period] = getRsi();
  for (let index = period + 1; index < prices.length; index += 1) {
    const change = prices[index] - prices[index - 1];
    averageGain = (averageGain * (period - 1) + Math.max(change, 0)) / period;
    averageLoss = (averageLoss * (period - 1) + Math.max(-change, 0)) / period;
    values[index] = getRsi();
  }

  return values;
};

export default function TradeNexusIndia() {
  const location = useLocation();
  const navigate = useNavigate();
  const activePage = location.pathname.replace(/^\/+|\/+$/g, '') || 'dashboard';
  const initialStocks = [
    {
      symbol: 'RELIANCE',
      company: 'Reliance Industries Ltd',
      price: 3125.5,
    },
    {
      symbol: 'TCS',
      company: 'Tata Consultancy Services',
      price: 4578.2,
    },
    {
      symbol: 'INFY',
      company: 'Infosys Ltd',
      price: 1936.8,
    },
    {
      symbol: 'HDFCBANK',
      company: 'HDFC Bank Ltd',
      price: 1812.4,
    },
    {
      symbol: 'ICICIBANK',
      company: 'ICICI Bank Ltd',
      price: 1425.3,
    },
    {
      symbol: 'SBIN',
      company: 'State Bank of India',
      price: 925.75,
    },
  ];

  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [apkModalOpen, setApkModalOpen] = useState(false);
  const [apkPromptHidden, setApkPromptHidden] = useState(
    () =>
      localStorage.getItem(APK_PROMPT_HIDDEN_KEY) === 'true' ||
      navigator.userAgent.includes('AndroidApp')
  );
  const [loginMethod, setLoginMethod] = useState('email');
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [authAction, setAuthAction] = useState('login');
  const [authError, setAuthError] = useState(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [stocks, setStocks] = useState(initialStocks);
  const [watchlist, setWatchlist] = useState(initialStocks);
  const [watchlistReadyFor, setWatchlistReadyFor] = useState(null);
  const [portfolioReadyFor, setPortfolioReadyFor] = useState(null);
  const [marketStatus, setMarketStatus] = useState(() => getMarketStatus());
  const [watchlistMessage, setWatchlistMessage] = useState('');
  const [marketHistory, setMarketHistory] = useState({});
  const [showMarketPoints, setShowMarketPoints] = useState({});
  const [marketChartWidths, setMarketChartWidths] = useState({});
  const [marketChartScrollLeft, setMarketChartScrollLeft] = useState({});
  const marketHistoryChartRefs = useRef({});
  const marketHistoryFollowLatest = useRef({});
  const lastMarketHistoryTime = useRef({});
  const [search, setSearch] = useState('');
  const normalizedSearch = search.trim();
  const [shareSearchResults, setShareSearchResults] = useState([]);
  const [shareSearchStatus, setShareSearchStatus] = useState('idle');
  const [selectedShare, setSelectedShare] = useState(null);
  const [shareDetails, setShareDetails] = useState(null);
  const [shareDetailsStatus, setShareDetailsStatus] = useState('idle');
  const [selectedShareQuote, setSelectedShareQuote] = useState(null);
  const [marketCap, setMarketCap] = useState(null);
  const [marketCapStatus, setMarketCapStatus] = useState('idle');
  const [marketPrices, setMarketPrices] = useState({});
  const [shareChartRange, setShareChartRange] = useState('1d');
  const [shareChartHoverIndex, setShareChartHoverIndex] = useState(null);
  const [showMovingAverage, setShowMovingAverage] = useState(false);
  const [showRsi, setShowRsi] = useState(false);
  const [hoveredMarketHistory, setHoveredMarketHistory] = useState({});
  const [cash, setCash] = useState(INITIAL_CASH);
  const [holdings, setHoldings] = useState({});
  const [orders, setOrders] = useState([]);
  const [pendingOrders, setPendingOrders] = useState([]);
  const [ordersError, setOrdersError] = useState(null);
  const [localTradeStorage, setLocalTradeStorage] = useState(false);
  const [quantities, setQuantities] = useState({});
  const [modal, setModal] = useState(null);
  const [tradeError, setTradeError] = useState(null);
  const [tradeSubmitting, setTradeSubmitting] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  const getAvailableSellQuantity = (symbol, excludedPendingOrderId = null) => {
    const normalizedSymbol = resolveIndianStockIdentity(symbol).symbol;
    const heldQuantity = holdings[normalizedSymbol]?.qty ?? 0;
    const reservedQuantity = pendingOrders.reduce((total, order) => {
      if (
        order.side !== 'SELL' ||
        resolveIndianStockIdentity(order.stock).symbol !== normalizedSymbol ||
        order.id === excludedPendingOrderId
      ) {
        return total;
      }
      return total + order.qty;
    }, 0);
    return Math.max(0, heldQuantity - reservedQuantity);
  };
  const [orderFilter, setOrderFilter] = useState('ALL');
  const [depositOpen, setDepositOpen] = useState(false);
  const [depositAmount, setDepositAmount] = useState('');
  const [depositError, setDepositError] = useState(null);
  const [depositSubmitting, setDepositSubmitting] = useState(false);
  const [success, setSuccess] = useState(null);
  const [pnlHistory, setPnlHistory] = useState(() =>
    Array.from({ length: 12 }, (_, index) => ({
      time: Date.now() - (11 - index) * 1500,
      realized: 0,
      unrealized: 0,
    }))
  );
  const [hoveredPnlIndex, setHoveredPnlIndex] = useState(null);
  const [showRealized, setShowRealized] = useState(true);
  const [showUnrealized, setShowUnrealized] = useState(true);
  const [showPnlPoints, setShowPnlPoints] = useState(true);
  const [pnlChartRange, setPnlChartRange] = useState('1D');
  const pnlChartScrollRef = useRef(null);
  const pnlFollowLatestRef = useRef(true);

  useEffect(() => {
    let cancelled = false;
    const restoreSession = async () => {
      const savedUser = localStorage.getItem('tradeNexusUser');
      if (savedUser === GUEST_USER) {
        setUser(GUEST_USER);
        setAuthReady(true);
        return;
      }

      try {
        const response = await fetch('/api/auth', { credentials: 'same-origin' });
        const result = await readJsonResponse(response, 'Session restore');
        if (!response.ok) {
          throw new Error(result.error || 'Could not restore your sign-in session.');
        }

        const account = result.account;
        if (account && typeof account.identifier === 'string') {
          localStorage.setItem('tradeNexusUser', account.identifier);
          if (!cancelled) setUser(account.identifier);
        } else {
          localStorage.removeItem('tradeNexusUser');
        }
      } catch (error) {
        localStorage.removeItem('tradeNexusUser');
        if (!cancelled) setAuthError(error.message || 'Could not restore your sign-in session.');
      } finally {
        if (!cancelled) setAuthReady(true);
      }
    };

    restoreSession();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const isAndroidApp = navigator.userAgent.includes('AndroidApp');
    document.body.classList.toggle('android-app', isAndroidApp);

    if (isAndroidApp) {
      localStorage.setItem(APK_PROMPT_HIDDEN_KEY, 'true');
      setApkPromptHidden(true);
    }

    return () => document.body.classList.remove('android-app');
  }, []);

  useEffect(() => {
    setApkModalOpen(Boolean(user) && !apkPromptHidden);
  }, [user, apkPromptHidden]);

  useEffect(() => {
    if (!apkModalOpen) return undefined;

    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setApkModalOpen(false);
    };

    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [apkModalOpen]);

  useEffect(() => {
    if (!user) {
      setOrders([]);
      setPendingOrders([]);
      setOrdersError(null);
      setPortfolioReadyFor(null);
      return undefined;
    }

    setPortfolioReadyFor(null);
    const controller = new AbortController();
    const loadPortfolio = async () => {
      setOrdersError(null);
      try {
        const savedPortfolio = localStorage.getItem(getLocalPortfolioKey(user));
        if (savedPortfolio !== null) {
          const snapshot = JSON.parse(savedPortfolio);
          if (
            snapshot?.version !== 1 ||
            !Number.isFinite(snapshot.cash) ||
            !snapshot.holdings ||
            typeof snapshot.holdings !== 'object' ||
            !Array.isArray(snapshot.orders) ||
            !Array.isArray(snapshot.pendingOrders)
          ) {
            throw new Error('Saved portfolio data is invalid. Reset your virtual portfolio to continue.');
          }
          setCash(snapshot.cash);
          setHoldings(snapshot.holdings);
          setOrders(snapshot.orders);
          setPendingOrders(snapshot.pendingOrders);
          setLocalTradeStorage(true);
          setPortfolioReadyFor(user);
          return;
        }

        const storedPendingOrders = JSON.parse(
          localStorage.getItem(getLocalPendingOrdersKey(user)) || '[]'
        );
        setPendingOrders(Array.isArray(storedPendingOrders) ? storedPendingOrders : []);
        const localDeposits = readLocalDeposits(user);
        setCash(INITIAL_CASH + localDeposits);
        if (user === GUEST_USER) {
          const portfolio = restorePortfolio(readLocalTrades(user));
          setCash(portfolio.cash + localDeposits);
          setHoldings(portfolio.holdings);
          setOrders(portfolio.orders);
          setLocalTradeStorage(true);
          setPortfolioReadyFor(user);
          return;
        }
        const response = await fetch(
          `/api/trades?userId=${encodeURIComponent(user)}`,
          { credentials: 'same-origin', signal: controller.signal }
        );
        let result = await readJsonResponse(response, 'Trade history');
        if (isTradeStorageUnconfigured(response, result)) {
          result = readLocalTrades(user);
          setLocalTradeStorage(true);
        } else if (!response.ok) {
          throw new Error(result.error || 'Could not load your trades.');
        } else {
          setLocalTradeStorage(false);
        }

        const trades = Array.isArray(result) ? result : result.trades;
        if (!Array.isArray(trades)) {
          throw new Error('Trade history returned an invalid portfolio.');
        }
        const portfolio = restorePortfolio(trades);
        const loadedOrders = portfolio.orders;
        const serverCash = !Array.isArray(result) ? Number(result.cash) : NaN;
        setCash((Number.isFinite(serverCash) ? serverCash : portfolio.cash) + localDeposits);
        setHoldings(portfolio.holdings);
        setOrders(loadedOrders);
        setPortfolioReadyFor(user);
      } catch (error) {
        if (error.name !== 'AbortError') {
          setOrdersError(error.message || 'Could not load your trades.');
        }
      }
    };

    loadPortfolio();
    return () => controller.abort();
  }, [user]);

  useEffect(() => {
    if (!user || portfolioReadyFor !== user) return;
    try {
      localStorage.setItem(
        getLocalPortfolioKey(user),
        JSON.stringify({
          version: 1,
          cash,
          holdings,
          orders,
          pendingOrders,
          savedAt: new Date().toISOString(),
        })
      );
      localStorage.setItem(getLocalPendingOrdersKey(user), JSON.stringify(pendingOrders));
    } catch (error) {
      setOrdersError(error.message || 'Could not save your portfolio in this browser.');
    }
  }, [user, portfolioReadyFor, cash, holdings, orders, pendingOrders]);

  useEffect(() => {
    if (!user) {
      setWatchlistReadyFor(null);
      return;
    }

    try {
      const savedWatchlist = localStorage.getItem(getLocalWatchlistKey(user));
      const parsed = savedWatchlist === null
        ? initialStocks
        : JSON.parse(savedWatchlist);
      if (!Array.isArray(parsed)) {
        throw new Error('Saved watchlist data is invalid.');
      }
      const entries = parsed
        .map((item) => {
          if (typeof item === 'string') {
            return initialStocks.find((stock) => stock.symbol === item);
          }
          if (
            item &&
            typeof item.symbol === 'string' &&
            typeof item.company === 'string'
          ) {
            const price = Number(item.price);
            return {
              ...item,
              price: Number.isFinite(price) && price > 0 ? price : null,
            };
          }
          return null;
        })
        .filter(Boolean);
      setWatchlist(entries);
      setStocks((currentStocks) => {
        const nextStocks = [...currentStocks];
        entries.forEach((entry) => {
          if (
            Number.isFinite(entry.price) &&
            entry.price > 0 &&
            !nextStocks.some((stock) => stock.symbol === entry.symbol)
          ) {
            nextStocks.push(entry);
          }
        });
        return nextStocks;
      });
      setWatchlistReadyFor(user);
    } catch (error) {
      setWatchlistMessage(error.message || 'Could not load your watchlist.');
    }
  }, [user]);

  useEffect(() => {
    if (!user || watchlistReadyFor !== user) return;
    try {
      localStorage.setItem(getLocalWatchlistKey(user), JSON.stringify(watchlist));
    } catch (error) {
      setWatchlistMessage(error.message || 'Could not save your watchlist in this browser.');
    }
  }, [user, watchlistReadyFor, watchlist]);

  useEffect(() => {
    const updateStatus = () => setMarketStatus(getMarketStatus());
    updateStatus();
    const timer = window.setInterval(updateStatus, 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      setStocks((prev) =>
        prev.map((s) => ({
          ...s,
          price: Number(
            (s.price + (Math.random() - 0.5) * s.price * 0.003).toFixed(2)
          ),
        }))
      );
    }, 1500);

    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!user) {
      setMarketHistory({});
      marketHistoryFollowLatest.current = {};
      lastMarketHistoryTime.current = {};
      return undefined;
    }

    const controller = new AbortController();
    setMarketHistory((previous) =>
      Object.fromEntries(
        initialStocks.map((stock) => [
          stock.symbol,
          {
            points: previous[stock.symbol]?.points || [],
            status: previous[stock.symbol]?.points?.length ? 'ready' : 'loading',
            source: previous[stock.symbol]?.source || null,
            error: null,
          },
        ])
      )
    );

    const refreshMarketHistory = async () => {
      for (const stock of initialStocks) {
        if (controller.signal.aborted) return;

        try {
          const response = await fetch(
            `/api/yahoo/chart/${encodeURIComponent(`${stock.symbol}.NS`)}?range=1mo&interval=1d`,
            { signal: controller.signal }
          );
          if (!response.ok) {
            throw new Error(`Market history request failed (${response.status})`);
          }

          const data = await response.json();
          const result = data.chart?.result?.[0];
          if (!result) {
            throw new Error(data.chart?.error?.description || 'No market history was returned.');
          }

          const closes = result.indicators?.quote?.[0]?.close || [];
          const historyPoints = (result.timestamp || [])
            .map((time, index) => ({ time, price: closes[index] }))
            .filter((point) => Number.isFinite(point.price));
          if (historyPoints.length < 8) {
            throw new Error('At least 8 historical prices are required to draw this chart.');
          }

          const quoteTime = result.meta?.regularMarketTime;
          const quotePrice = result.meta?.regularMarketPrice;
          const points =
            Number.isFinite(quoteTime) && Number.isFinite(quotePrice)
              ? [...historyPoints, { time: quoteTime, price: quotePrice }]
              : historyPoints;

          if (!controller.signal.aborted) {
            setMarketHistory((previous) => {
              const existing = previous[stock.symbol]?.points || [];
              const mergedPoints = new Map(
                existing.map((point) => [point.time, point])
              );
              points.forEach((point) => mergedPoints.set(point.time, point));
              return {
                ...previous,
                [stock.symbol]: {
                  points: [...mergedPoints.values()].sort((first, second) => first.time - second.time),
                  status: 'ready',
                  source: 'market',
                  error: null,
                },
              };
            });
          }
        } catch (error) {
          if (!controller.signal.aborted && error.name !== 'AbortError') {
            setMarketHistory((previous) => {
              const existing = previous[stock.symbol]?.points || [];
              const hasMarketHistory = existing.length > 0;
              return {
                ...previous,
                [stock.symbol]: {
                  points: hasMarketHistory ? existing : createDemoMarketHistory(stock),
                  status: 'ready',
                  source: hasMarketHistory
                    ? previous[stock.symbol]?.source || 'market'
                    : 'simulated',
                  error: error.message || 'Could not load market history.',
                },
              };
            });
          }
        }
      }
    };

    refreshMarketHistory();
    const refreshTimer = window.setInterval(refreshMarketHistory, 5 * 60 * 1000);

    return () => {
      window.clearInterval(refreshTimer);
      controller.abort();
    };
  }, [user]);

  useEffect(() => {
    if (!user) return undefined;

    const timer = window.setInterval(() => {
      const time = Math.floor(Date.now() / 1000);
      setMarketHistory((previous) =>
        Object.fromEntries(
          Object.entries(previous).map(([symbol, history]) => {
            if (history.status !== 'ready' || history.points.length === 0) {
              return [symbol, history];
            }

            const lastPoint = history.points[history.points.length - 1];
            if (time <= lastPoint.time) return [symbol, history];

            const movement = (Math.random() - 0.5) * 0.0012;
            const nextPrice = Number((lastPoint.price * (1 + movement)).toFixed(2));
            return [
              symbol,
              {
                ...history,
                points: [...history.points, { time, price: nextPrice }],
                source: history.source === 'simulated' ? 'simulated' : 'live-demo',
              },
            ];
          })
        )
      );
    }, 10 * 1000);

    return () => window.clearInterval(timer);
  }, [user]);

  useEffect(() => {
    Object.entries(marketHistory).forEach(([symbol, history]) => {
      const lastPoint = history.points[history.points.length - 1];
      if (!lastPoint || lastMarketHistoryTime.current[symbol] === lastPoint.time) return;

      const chart = marketHistoryChartRefs.current[symbol];
      const wasFollowingLatest =
        lastMarketHistoryTime.current[symbol] === undefined ||
        marketHistoryFollowLatest.current[symbol] !== false;
      lastMarketHistoryTime.current[symbol] = lastPoint.time;

      if (chart && wasFollowingLatest) {
        chart.scrollLeft = chart.scrollWidth;
      }
    });
  }, [marketHistory]);

  useEffect(() => {
    if (!user || typeof ResizeObserver === 'undefined') return undefined;

    const observer = new ResizeObserver((entries) => {
      setMarketChartWidths((previous) => {
        let changed = false;
        const next = { ...previous };
        entries.forEach(({ target }) => {
          const symbol = target.dataset.marketSymbol;
          const width = Math.floor(target.clientWidth);
          if (symbol && width > 0 && next[symbol] !== width) {
            next[symbol] = width;
            changed = true;
          }
        });
        return changed ? next : previous;
      });
    });

    Object.values(marketHistoryChartRefs.current).forEach((chart) => {
      if (chart) observer.observe(chart);
    });

    return () => observer.disconnect();
  }, [marketHistory, user]);

  useEffect(() => {
    const query = normalizedSearch;
    if (query.length < 2) {
      setShareSearchResults([]);
      setShareSearchStatus('idle');
      return undefined;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setShareSearchStatus('loading');
      try {
        const response = await fetch(
          `/api/yahoo/search?q=${encodeURIComponent(query)}&quotesCount=25&newsCount=0`,
          { signal: controller.signal }
        );
        if (!response.ok) {
          throw new Error(`Stock search failed (${response.status})`);
        }

        const data = await response.json();
        const results = (data.quotes || [])
          .filter(
            (quote) =>
              quote.quoteType === 'EQUITY' &&
              /\.(NS|BO)$/i.test(quote.symbol || '')
          )
          .map((quote) => ({
            ...quote,
            ...resolveIndianStockIdentity({
              ...quote,
              symbol: quote.symbol,
            }),
          }))
          .filter(
            (quote, index, entries) =>
              entries.findIndex((entry) => entry.symbol === quote.symbol) === index
          );

        if (!controller.signal.aborted) {
          setShareSearchResults(results);
          setShareSearchStatus(results.length ? 'ready' : 'empty');
        }
      } catch (error) {
        if (!controller.signal.aborted && error.name !== 'AbortError') {
          setShareSearchResults([]);
          setShareSearchStatus('error');
        }
      }
    }, 250);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [normalizedSearch]);

  useEffect(() => {
    if (!selectedShare) {
      setShareDetails(null);
      setShareDetailsStatus('idle');
      return undefined;
    }

    const controller = new AbortController();
    const intervalByRange = {
      '1d': '5m',
      '5d': '15m',
      '1mo': '1d',
      '1y': '1wk',
    };

    const loadDetails = async () => {
      setShareDetailsStatus('loading');
      setShareDetails(null);
      try {
        const response = await fetch(
          `/api/yahoo/chart?symbol=${encodeURIComponent(selectedShare.providerSymbol)}&range=${shareChartRange}&interval=${intervalByRange[shareChartRange]}`,
          { signal: controller.signal }
        );
        if (!response.ok) {
          throw new Error(`Share details failed (${response.status})`);
        }

        const data = await response.json();
        const result = data.chart?.result?.[0];
        if (!result?.meta) {
          throw new Error(data.chart?.error?.description || 'No quote details were returned.');
        }

        const indicators = result.indicators?.quote?.[0] || {};
        const series = (result.timestamp || [])
          .map((timestamp, index) => ({
            time: timestamp,
            price: indicators.close?.[index],
            open: indicators.open?.[index],
            high: indicators.high?.[index],
            low: indicators.low?.[index],
            volume: indicators.volume?.[index],
          }))
          .filter((point) => Number.isFinite(point.price));
        const latestPrice = Number.isFinite(result.meta.regularMarketPrice)
          ? result.meta.regularMarketPrice
          : series[series.length - 1]?.price;
        if (Number.isFinite(latestPrice)) {
          setMarketPrices((previous) => ({
            ...previous,
            [selectedShare.symbol]: latestPrice,
          }));
        }
        setShareDetails({ meta: result.meta, series });
        setShareDetailsStatus('ready');
      } catch (error) {
        if (error.name !== 'AbortError') {
          setShareDetailsStatus('error');
        }
      }
    };

    loadDetails();
    return () => controller.abort();
  }, [selectedShare, shareChartRange]);

  useEffect(() => {
    if (!selectedShare) {
      setSelectedShareQuote(null);
      return undefined;
    }

    const controller = new AbortController();
    const requestIdentity = {
      symbol: selectedShare.symbol,
      providerSymbol: selectedShare.providerSymbol,
      instrumentId: selectedShare.instrumentId,
    };
    const loadQuote = async () => {
      setSelectedShareQuote({ ...requestIdentity, status: 'loading' });
      try {
        const response = await fetch(
          `/api/yahoo/chart?symbol=${encodeURIComponent(selectedShare.providerSymbol)}&range=1d&interval=1m`,
          { signal: controller.signal }
        );
        if (!response.ok) {
          throw new Error(`Quote request failed (${response.status}).`);
        }

        const data = await response.json();
        const quote = readYahooQuote(data, selectedShare);
        if (controller.signal.aborted) return;
        setSelectedShareQuote({
          ...requestIdentity,
          ...quote,
          status: 'ready',
        });
        setMarketPrices((previous) => ({
          ...previous,
          [selectedShare.symbol]: quote.price,
        }));
      } catch (error) {
        if (error.name !== 'AbortError' && !controller.signal.aborted) {
          setSelectedShareQuote({
            ...requestIdentity,
            status: 'error',
            error: error.message,
          });
        }
      }
    };

    loadQuote();
    return () => controller.abort();
  }, [selectedShare]);

  useEffect(() => {
    if (!selectedShare) {
      setMarketCap(null);
      setMarketCapStatus('idle');
      return undefined;
    }

    const controller = new AbortController();
    const currentTime = Math.floor(Date.now() / 1000);
    const loadMarketCap = async () => {
      setMarketCap(null);
      setMarketCapStatus('loading');
      try {
        const response = await fetch(
          `/api/yahoo/fundamentals?symbol=${encodeURIComponent(selectedShare.providerSymbol)}&type=trailingMarketCap&merge=false&period1=${currentTime - 2 * 365 * 24 * 60 * 60}&period2=${currentTime + 24 * 60 * 60}`,
          { signal: controller.signal }
        );
        if (!response.ok) {
          throw new Error(`Market capitalization request failed (${response.status})`);
        }

        const fundamentals = await response.json();
        const result = fundamentals.timeseries?.result?.find(
          (item) => item.meta?.type?.includes('trailingMarketCap')
        );
        const values = result?.trailingMarketCap || [];
        const latest = values[values.length - 1];
        if (!latest?.reportedValue) {
          setMarketCapStatus('unavailable');
          return;
        }

        setMarketCap({
          formatted: latest.reportedValue.fmt,
          currency: latest.currencyCode,
          date: latest.asOfDate,
        });
        setMarketCapStatus('ready');
      } catch (error) {
        if (error.name !== 'AbortError') {
          setMarketCapStatus('unavailable');
        }
      }
    };

    loadMarketCap();
    return () => controller.abort();
  }, [selectedShare]);

  const watchlistSymbols = useMemo(
    () => new Set(watchlist.map((stock) => normalizeWatchlistSymbol(stock.symbol))),
    [watchlist]
  );
  const isWatchlisted = (symbol) =>
    watchlistSymbols.has(normalizeWatchlistSymbol(symbol));
  const watchlistStocks = useMemo(
    () => stocks.filter((stock) => watchlistSymbols.has(normalizeWatchlistSymbol(stock.symbol))),
    [stocks, watchlistSymbols]
  );
  const filteredStocks = useMemo(() => {
    const searchTerm = normalizedSearch.toLowerCase();
    const browseStocks = activePage === 'watchlist' ? watchlistStocks : stocks;
    if (!searchTerm) {
      return browseStocks;
    }

    return browseStocks.filter(
      (stock) =>
        stock.symbol.toLowerCase().includes(searchTerm) ||
        stock.company.toLowerCase().includes(searchTerm)
    );
  }, [activePage, normalizedSearch, stocks, watchlistStocks]);
  const unrealizedPnL = Object.entries(holdings).reduce((total, [symbol, h]) => {
    const currentPrice = stocks.find((s) => s.symbol === symbol)?.price ?? marketPrices[symbol];
    if (!Number.isFinite(currentPrice)) return total;

    return total + (currentPrice - h.avgPrice) * h.qty;
  }, 0);

  const realizedPnL = orders.reduce((sum, o) => sum + (o.pnl || 0), 0);
  const totalPnL = realizedPnL + unrealizedPnL;
  const portfolioPositions = Object.entries(holdings).map(([symbol, holding]) => {
    const currentPrice =
      stocks.find((stock) => stock.symbol === symbol)?.price ??
      marketPrices[symbol] ??
      holding.avgPrice;
    const invested = holding.qty * holding.avgPrice;
    const currentValue = holding.qty * currentPrice;
    return {
      symbol,
      invested,
      currentValue,
      pnl: currentValue - invested,
    };
  });
  const totalInvested = portfolioPositions.reduce((sum, position) => sum + position.invested, 0);
  const currentPortfolioValue = portfolioPositions.reduce(
    (sum, position) => sum + position.currentValue,
    0
  );
  const portfolioPnl = currentPortfolioValue - totalInvested;
  const portfolioPnlTone = getPnlTone(portfolioPnl);
  const portfolioPnlPercent = totalInvested > 0
    ? (portfolioPnl / totalInvested) * 100
    : 0;
  const closedSellOrders = orders.filter((order) => order.side === 'SELL');
  const winningSellOrders = closedSellOrders.filter((order) => (order.pnl || 0) > 0);
  const winRate = closedSellOrders.length > 0
    ? (winningSellOrders.length / closedSellOrders.length) * 100
    : 0;

  let allocationStart = 0;
  const allocationSegments = portfolioPositions
    .filter((position) => position.currentValue > 0)
    .map((position, index) => {
      const share = currentPortfolioValue > 0
        ? (position.currentValue / currentPortfolioValue) * 100
        : 0;
      const segment = {
        ...position,
        share,
        start: allocationStart,
        end: allocationStart + share,
        color: ['#e5a93c', '#38bdf8', '#fb923c', '#a78bfa', '#34d399', '#f472b6'][index % 6],
      };
      allocationStart += share;
      return segment;
    });
  const allocationGradient = allocationSegments.length > 0
    ? allocationSegments
      .map((segment) => `${segment.color} ${segment.start}% ${segment.end}%`)
      .join(', ')
    : '#26313f 0 100%';
  const visibleOrders = orderFilter === 'PENDING' ? [] : orders;
  const showPendingOrders = orderFilter !== 'COMPLETED';

  useEffect(() => {
    setPnlHistory((previous) => {
      const lastPoint = previous[previous.length - 1];
      if (
        lastPoint?.realized === realizedPnL &&
        lastPoint?.unrealized === unrealizedPnL
      ) {
        return previous;
      }

      return [
        ...previous,
        { time: Date.now(), realized: realizedPnL, unrealized: unrealizedPnL },
      ];
    });
  }, [realizedPnL, unrealizedPnL]);

  const pnlRangeDuration = PNL_CHART_RANGES[pnlChartRange];
  const pnlVisibleHistory =
    pnlRangeDuration === null
      ? pnlHistory
      : pnlHistory.filter((point) => point.time >= Date.now() - pnlRangeDuration);
  const chartHistory =
    pnlVisibleHistory.length > 0
      ? pnlVisibleHistory
      : [pnlHistory[pnlHistory.length - 1]];
  const pnlChart = {
    width: 720 + Math.max(0, chartHistory.length - 12) * 32,
    initialWidth: 720,
    height: 220,
    paddingX: 8,
    paddingY: 18,
  };
  const pnlValues = chartHistory.flatMap((point) => [point.realized, point.unrealized]);
  const pnlMagnitude = Math.max(...pnlValues.map(Math.abs), 0);
  const pnlAxisMax = pnlMagnitude > 0 ? pnlMagnitude * 1.15 : 100;
  const pnlAxisMin = -pnlAxisMax;
  const pnlRange = pnlAxisMax - pnlAxisMin;
  const pnlPlotHeight = pnlChart.height - pnlChart.paddingY * 2;
  const pnlZeroY = pnlChart.paddingY + ((pnlAxisMax - 0) / pnlRange) * pnlPlotHeight;
  const pnlInitialPlotWidth = pnlChart.initialWidth - pnlChart.paddingX * 2;
  const getPnlX = (index) =>
    index < 12
      ? pnlChart.paddingX +
        (index / Math.max(Math.min(chartHistory.length, 12) - 1, 1)) *
          pnlInitialPlotWidth
      : pnlChart.initialWidth - pnlChart.paddingX + (index - 11) * 32;
  const getPnlY = (value) =>
    pnlChart.paddingY + ((pnlAxisMax - value) / pnlRange) * pnlPlotHeight;
  const getPnlPath = (key) => {
    const points = chartHistory.map((point, index) => ({
      x: getPnlX(index),
      y: getPnlY(point[key]),
    }));
    if (points.length === 0) return '';
    if (points.length === 1) return `M ${points[0].x},${points[0].y}`;

    return points.reduce((path, point, index) => {
      if (index === 0) return `M ${point.x},${point.y}`;
      const previous = points[index - 1];
      const beforePrevious = points[Math.max(0, index - 2)];
      const next = points[Math.min(points.length - 1, index + 1)];
      const controlOne = {
        x: previous.x + (point.x - beforePrevious.x) / 6,
        y: previous.y + (point.y - beforePrevious.y) / 6,
      };
      const controlTwo = {
        x: point.x - (next.x - previous.x) / 6,
        y: point.y - (next.y - previous.y) / 6,
      };
      return `${path} C ${controlOne.x},${controlOne.y} ${controlTwo.x},${controlTwo.y} ${point.x},${point.y}`;
    }, '');
  };
  const getPnlAreaPath = (key) => {
    const linePath = getPnlPath(key);
    if (!linePath) return '';
    return `${linePath} L ${getPnlX(chartHistory.length - 1)},${pnlZeroY} L ${getPnlX(0)},${pnlZeroY} Z`;
  };
  const hoveredPnlPoint =
    hoveredPnlIndex === null ? null : chartHistory[hoveredPnlIndex] ?? null;
  const pnlDateTicks = getDateTicks(
    chartHistory.map((point) => point.time),
    pnlChartRange === '1H' || pnlChartRange === '1D'
  );
  const formatPnlAxisValue = (value) =>
    value.toLocaleString('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: pnlAxisMax < 100 ? 1 : 0,
    });

  useEffect(() => {
    const chart = pnlChartScrollRef.current;
    if (!user || !chart || !pnlFollowLatestRef.current) return;
    chart.scrollLeft = chart.scrollWidth;
  }, [chartHistory.length, pnlChartRange, user]);

  const handlePnlPointerMove = (event) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const pointerX =
      event.clientX - bounds.left + event.currentTarget.scrollLeft;
    const closestIndex = chartHistory.reduce(
      (closest, _point, index) =>
        Math.abs(getPnlX(index) - pointerX) <
        Math.abs(getPnlX(closest) - pointerX)
          ? index
          : closest,
      0
    );
    setHoveredPnlIndex(closestIndex);
  };

  const shareSeries = shareDetails?.series || [];
  const shareChart = { width: 720, height: 190, paddingX: 8, paddingY: 12 };
  const sharePrices = shareSeries.map((point) => point.price);
  const movingAverage = calculateMovingAverage(sharePrices, 20);
  const rsiValues = calculateRsi(sharePrices, 14);
  const shareChartValues = [
    ...sharePrices,
    ...(showMovingAverage ? movingAverage.filter(Number.isFinite) : []),
  ];
  const sharePriceMin = Math.min(...shareChartValues);
  const sharePriceMax = Math.max(...shareChartValues);
  const sharePriceRange = sharePriceMax - sharePriceMin || sharePriceMax * 0.01 || 1;
  const shareChartWidth = shareChart.width - shareChart.paddingX * 2;
  const shareChartHeight = shareChart.height - shareChart.paddingY * 2;
  const shareChartPoints = shareSeries
    .map((point, index) => {
      const x =
        shareChart.paddingX +
        (index / Math.max(shareSeries.length - 1, 1)) * shareChartWidth;
      const y =
        shareChart.paddingY +
        ((sharePriceMax - point.price) / sharePriceRange) * shareChartHeight;
      return `${x},${y}`;
    })
    .join(' ');
  const movingAveragePoints = movingAverage
    .map((value, index) => {
      if (!Number.isFinite(value)) return null;
      const x =
        shareChart.paddingX +
        (index / Math.max(shareSeries.length - 1, 1)) * shareChartWidth;
      const y =
        shareChart.paddingY +
        ((sharePriceMax - value) / sharePriceRange) * shareChartHeight;
      return `${x},${y}`;
    })
    .filter(Boolean)
    .join(' ');
  const shareChartArea = shareChartPoints
    ? `${shareChart.paddingX},${shareChart.height - shareChart.paddingY} ${shareChartPoints} ${shareChart.width - shareChart.paddingX},${shareChart.height - shareChart.paddingY}`
    : '';

  const handleShareChartPointerMove = (event) => {
    if (shareSeries.length === 0) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const ratio = Math.max(
      0,
      Math.min(1, (event.clientX - bounds.left) / bounds.width)
    );
    setShareChartHoverIndex(
      Math.round(ratio * Math.max(shareSeries.length - 1, 0))
    );
  };

  const handleLogin = async (event) => {
    event.preventDefault();
    setAuthSubmitting(true);
    setAuthError(null);
    try {
      const response = await fetch('/api/auth', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: authAction,
          identifier: loginIdentifier.trim(),
          password: loginPassword,
        }),
      });
      const result = await readJsonResponse(response, authAction === 'register' ? 'Account creation' : 'Sign in');
      if (!response.ok) {
        throw new Error(result.error || 'Could not sign in.');
      }
      if (!result.account || typeof result.account.identifier !== 'string') {
        throw new Error('Sign in returned an invalid account.');
      }

      const sessionResponse = await fetch('/api/auth', {
        credentials: 'include',
        cache: 'no-store',
      });
      const sessionResult = await readJsonResponse(sessionResponse, 'Session verification');
      if (
        !sessionResponse.ok ||
        !sessionResult.account ||
        sessionResult.account.identifier !== result.account.identifier
      ) {
        throw new Error('Sign-in succeeded, but the session could not be verified. Please check that cookies are enabled and sign in again.');
      }

      localStorage.setItem('tradeNexusUser', result.account.identifier);
      setUser(result.account.identifier);
      setLoginPassword('');
      navigate('/dashboard');
    } catch (error) {
      setAuthError(error.message || 'Could not sign in.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleGuestDemo = () => {
    setAuthError(null);
    localStorage.setItem('tradeNexusUser', GUEST_USER);
    setUser(GUEST_USER);
    navigate('/dashboard');
  };

  const handleLogout = async () => {
    setAuthError(null);
    if (user !== GUEST_USER) {
      try {
        const response = await fetch('/api/auth', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'logout' }),
        });
        const result = await readJsonResponse(response, 'Sign out');
        if (!response.ok) {
          throw new Error(result.error || 'Could not sign out.');
        }
      } catch (error) {
        setAuthError(error.message || 'Could not sign out.');
        return;
      }
    }

    localStorage.removeItem('tradeNexusUser');
    setUser(null);
  };

  const toggleWatchlist = (entry) => {
    const savedEntry = watchlist.find(
      (stock) =>
        normalizeWatchlistSymbol(stock.symbol) ===
        normalizeWatchlistSymbol(entry.symbol)
    );
    const alreadyAdded = Boolean(savedEntry);
    if (alreadyAdded) {
      const currentPrice = Number(entry.price);
      if (
        (!Number.isFinite(savedEntry.price) || savedEntry.price <= 0) &&
        Number.isFinite(currentPrice) &&
        currentPrice > 0
      ) {
        const updatedEntry = {
          ...savedEntry,
          company: entry.company || savedEntry.company,
          price: currentPrice,
        };
        setWatchlist((previous) =>
          previous.map((stock) => stock === savedEntry ? updatedEntry : stock)
        );
        setStocks((previous) =>
          previous.some((stock) => stock.symbol === savedEntry.symbol)
            ? previous.map((stock) => stock.symbol === savedEntry.symbol ? updatedEntry : stock)
            : [...previous, updatedEntry]
        );
        return;
      }
      setWatchlist((previous) =>
        previous.filter(
          (stock) =>
            normalizeWatchlistSymbol(stock.symbol) !==
            normalizeWatchlistSymbol(entry.symbol)
        )
      );
      return;
    }

    const price = Number(entry.price);
    const watchlistEntry = {
      symbol: entry.symbol,
      company: entry.company || entry.longname || entry.shortname || entry.symbol,
      price: Number.isFinite(price) && price > 0 ? price : null,
    };
    setWatchlist((previous) => [...previous, watchlistEntry]);
    if (Number.isFinite(watchlistEntry.price)) {
      setStocks((previous) =>
        previous.some((stock) => stock.symbol === watchlistEntry.symbol)
          ? previous
          : [...previous, watchlistEntry]
      );
    }
    setWatchlistMessage('');
  };

  const resetVirtualPortfolio = () => {
    localStorage.setItem(getLocalTradesKey(user), '[]');
    localStorage.setItem(getLocalDepositsKey(user), '0');
    localStorage.setItem(getLocalPendingOrdersKey(user), '[]');
    localStorage.setItem(
      getLocalPortfolioKey(user),
      JSON.stringify({
        version: 1,
        cash: INITIAL_CASH,
        holdings: {},
        orders: [],
        pendingOrders: [],
        savedAt: new Date().toISOString(),
      })
    );
    setCash(INITIAL_CASH);
    setHoldings({});
    setOrders([]);
    setPendingOrders([]);
    setPnlHistory([{
      time: Date.now(),
      realized: 0,
      unrealized: 0,
    }]);
    setResetConfirmOpen(false);
  };

  const handleDeposit = async (event) => {
    event.preventDefault();
    if (depositSubmitting) return;

    const amount = Number(depositAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setDepositError('Enter a deposit amount greater than ₹0.');
      return;
    }

    setDepositSubmitting(true);
    setDepositError(null);
    try {
      const paymentSucceeded = await processMockPayment(amount);
      if (!paymentSucceeded) {
        throw new Error('Payment was not completed. Please try again.');
      }

      const updatedDeposits = Number((readLocalDeposits(user) + amount).toFixed(2));
      localStorage.setItem(getLocalDepositsKey(user), String(updatedDeposits));
      setCash((balance) => balance + amount);
      setDepositAmount('');
      setDepositOpen(false);
    } catch (error) {
      setDepositError(error.message || 'Could not complete the deposit.');
    } finally {
      setDepositSubmitting(false);
    }
  };

  const handleStockSearchChange = (value) => {
    const nextValue = value.trimStart();
    setSearch(nextValue);
    setShareSearchResults([]);
    setShareSearchStatus(nextValue.length >= 2 ? 'loading' : 'idle');
    setSelectedShare(null);
    setShareChartHoverIndex(null);
  };

  const openTradeOrder = (side, stock, qty) => {
    if (!stock) return;
    if (!Number.isFinite(Number(stock.price)) || Number(stock.price) <= 0) {
      setTradeError('A current validated quote is unavailable. This order cannot be opened.');
      return;
    }
    if (side === 'SELL' && getAvailableSellQuantity(stock.symbol) < qty) {
      setTradeError('Not enough unreserved shares available.');
      return;
    }

    setTradeError(null);
    setModal({
      side,
      stock,
      qty,
      orderType: 'MARKET',
      limitPrice: stock.price.toFixed(2),
      triggerPrice: stock.price.toFixed(2),
    });
  };

  const executeTrade = async ({
    side,
    stock,
    qty,
    orderType = 'MARKET',
    limitPrice = null,
    triggerPrice = null,
    pendingOrderId = null,
  }) => {
    let executionPrice = Number(stock.price);
    if (!Number.isFinite(executionPrice) || executionPrice <= 0) {
      throw new Error('A current validated quote is unavailable. No order was placed.');
    }
    const identity = resolveIndianStockIdentity(stock);
    const tradeSymbol = identity.symbol;
    let total = executionPrice * qty;
    let charges = calculateTradeCharges(side, total);
    let tradePnl = 0;

    if (side === 'BUY') {
      if (cash < total + charges.totalCharges) {
        throw new Error('Insufficient balance for the trade and transaction charges.');
      }
    }

    if (side === 'SELL') {
      const holding = holdings[tradeSymbol];
      if (!holding || getAvailableSellQuantity(stock.symbol, pendingOrderId) < qty) {
        throw new Error('Not enough unreserved shares available.');
      }
      tradePnl = (executionPrice - holding.avgPrice) * qty;
    }

    setTradeSubmitting(true);
    setTradeError(null);
    try {
      let response;
      let result;
      if (user !== GUEST_USER) {
        response = await fetch('/api/trade', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            stockName: identity.symbol,
            symbol: identity.symbol,
            exchange: identity.exchange,
            isin: identity.isin,
            instrumentId: identity.instrumentId,
            providerSymbol: identity.providerSymbol,
            type: side,
            quantity: qty,
            price: executionPrice,
          }),
        });
        result = await readJsonResponse(response, 'Trade save');
        const serverPrice = Number(result.price);
        if (response.ok && Number.isFinite(serverPrice) && serverPrice > 0) {
          executionPrice = serverPrice;
          total = executionPrice * qty;
          charges = calculateTradeCharges(side, total);
          if (side === 'SELL') {
            tradePnl = (executionPrice - holdings[tradeSymbol].avgPrice) * qty;
          }
        }
      }

      if (
        user === GUEST_USER ||
        isTradeStorageUnconfigured(response, result)
      ) {
        const localTrades = readLocalTrades(user);
        result = {
          id: `local-${Date.now()}`,
          user_id: user,
          stock_name: stock.symbol,
          transaction_type: side,
          quantity: qty,
          price: executionPrice,
          charges: charges.totalCharges,
          order_type: orderType,
          limit_price: limitPrice,
          trigger_price: triggerPrice,
          trade_date: new Date().toISOString(),
          source: 'Simulated local paper-trading price',
          simulated: true,
        };
        localStorage.setItem(
          getLocalTradesKey(user),
          JSON.stringify([result, ...localTrades])
        );
        setLocalTradeStorage(true);
      } else if (!response.ok) {
        if (response.status === 401 && result.code === 'AUTH_REQUIRED') {
          localStorage.removeItem('tradeNexusUser');
          setAuthError('Your sign-in session has expired. Please sign in again.');
          setUser(null);
        }
        throw new Error(result.error || 'Could not save this trade.');
      } else {
        setLocalTradeStorage(false);
      }

      if (side === 'BUY') {
        setCash((value) => value - total - charges.totalCharges);
        setHoldings((previous) => {
          const existing = previous[tradeSymbol];
          if (!existing) {
            return {
              ...previous,
              [tradeSymbol]: { qty, avgPrice: executionPrice },
            };
          }
          const newQty = existing.qty + qty;
          const avgPrice =
            (existing.qty * existing.avgPrice + qty * executionPrice) / newQty;
          return {
            ...previous,
            [tradeSymbol]: { qty: newQty, avgPrice },
          };
        });
      } else {
        setCash((value) => value + total - charges.totalCharges);
        setHoldings((previous) => {
          const remainingQuantity = previous[tradeSymbol].qty - qty;
          if (remainingQuantity === 0) {
            const updatedHoldings = { ...previous };
            delete updatedHoldings[tradeSymbol];
            return updatedHoldings;
          }
          return {
            ...previous,
            [tradeSymbol]: {
              ...previous[tradeSymbol],
              qty: remainingQuantity,
            },
          };
        });
      }

      setMarketPrices((previous) => ({
        ...previous,
        [stock.symbol]: executionPrice,
        [tradeSymbol]: executionPrice,
      }));

      const order = {
        id: result.id,
        side,
        symbol: tradeSymbol,
        qty,
        price: executionPrice,
        pnl: tradePnl,
        total,
        charges: charges.totalCharges,
        simulated: Boolean(result.simulated),
        priceSource: result.source || null,
        orderType,
        time: new Date(result.trade_date).toLocaleString(),
      };
      setOrders((previous) => [order, ...previous]);
      setSuccess(order);
      setModal(null);
    } catch (error) {
      setTradeError(error.message || 'Could not save this trade.');
      throw error;
    } finally {
      setTradeSubmitting(false);
    }
  };

  const confirmOrder = async () => {
    if (!modal || tradeSubmitting) return;
    const { side, stock, qty, orderType = 'MARKET', limitPrice, triggerPrice } = modal;
    const selectedPrice = Number(orderType === 'LIMIT'
      ? limitPrice
      : orderType === 'SL'
        ? triggerPrice
        : stock.price);

    if (orderType !== 'MARKET' && (!Number.isFinite(selectedPrice) || selectedPrice <= 0)) {
      setTradeError(orderType === 'LIMIT' ? 'Enter a valid limit price.' : 'Enter a valid stop-loss trigger price.');
      return;
    }

    if (orderType === 'MARKET') {
      await executeTrade({ side, stock, qty });
      return;
    }

    if (side === 'SELL') {
      if (getAvailableSellQuantity(stock.symbol) < qty) {
        setTradeError('Not enough unreserved shares available.');
        return;
      }
    }

    const pendingOrder = {
      id: `pending-${Date.now()}`,
      side,
      stock,
      qty,
      orderType,
      limitPrice: orderType === 'LIMIT' ? selectedPrice : null,
      triggerPrice: orderType === 'SL' ? selectedPrice : null,
      createdAt: new Date().toISOString(),
    };
    setPendingOrders((previous) => {
      const updated = [pendingOrder, ...previous];
      localStorage.setItem(getLocalPendingOrdersKey(user), JSON.stringify(updated));
      return updated;
    });
    setSuccess({ ...pendingOrder, pending: true, total: selectedPrice * qty });
    setModal(null);
  };

  useEffect(() => {
    if (!user || pendingOrders.length === 0) return;

    pendingOrders.forEach((pendingOrder) => {
      const stock = stocks.find((item) => item.symbol === pendingOrder.stock.symbol);
      if (!stock) return;

      const marketPrice = stock.price;
      const limitPrice = Number(pendingOrder.limitPrice);
      const triggerPrice = Number(pendingOrder.triggerPrice);
      const triggered =
        pendingOrder.orderType === 'LIMIT'
          ? pendingOrder.side === 'BUY'
            ? marketPrice <= limitPrice
            : marketPrice >= limitPrice
          : pendingOrder.side === 'BUY'
            ? marketPrice >= triggerPrice
            : marketPrice <= triggerPrice;

      if (!triggered) return;

      setPendingOrders((previous) => {
        const updated = previous.filter((item) => item.id !== pendingOrder.id);
        localStorage.setItem(getLocalPendingOrdersKey(user), JSON.stringify(updated));
        return updated;
      });

      executeTrade({
        side: pendingOrder.side,
        stock: { ...stock },
        qty: pendingOrder.qty,
        orderType: pendingOrder.orderType,
        limitPrice: pendingOrder.limitPrice,
        triggerPrice: pendingOrder.triggerPrice,
        pendingOrderId: pendingOrder.id,
      }).catch(() => {});
    });
  }, [stocks, pendingOrders, user]);

  if (!authReady) {
    return <div className="app-container login-container" role="status">Restoring your session…</div>;
  }

  if (!user) {
    return (
      <div className="app-container login-container">
        <svg className="login-market-art" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
          <defs>
            <linearGradient id="market-line-gold" x1="0" x2="1">
              <stop offset="0" stopColor="#b8873b" stopOpacity="0.08" />
              <stop offset="0.5" stopColor="#f3c66b" stopOpacity="0.72" />
              <stop offset="1" stopColor="#b8873b" stopOpacity="0.08" />
            </linearGradient>
            <filter id="market-glow-color" x="-80%" y="-80%" width="260%" height="260%">
              <feGaussianBlur stdDeviation="5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <filter id="market-glow">
              <feGaussianBlur stdDeviation="4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
          <g className="login-map-lines" fill="none" stroke="#d5ad61" strokeWidth="1.35">
            <path d="m205 244 36-28 58 8 27 27 48 4 18 25-18 25-41 4-13 29-29 4-15 39-31 6-12-31-30-10-19-44-29-21 11-35-19-22z" />
            <path d="m338 425 27 12 18 32-8 44-19 36-8 52-22 25-17-38 3-49-20-42 6-40 20-32z" />
            <path d="m585 238 43-22 45 13 26-10 38 16 24-8 38 25 40 2 34 25-10 25-45 2-16 25-47-5-20 24-40-4-32 25-26-12-30 22-28-14 5-32-23-23 10-28-25-21 13-25-21-25z" />
            <path d="m701 387 40-13 42 13 27 34-5 37-27 25-10 42-32 35-17 51-30 34-20-26 4-45-21-39 6-39-17-42 21-34z" />
            <path d="m940 252 47-27 73 7 31 22 51-2 40 26-7 27-38 12-27 32-46-9-31 21-35-12-30 14-32-25 5-34-21-23z" />
            <path d="m1117 470 36-17 40 15 25 34-15 37-32 20-27-17-33 9-20-34 11-29z" />
            <path d="M120 575h1200M160 620h1120M210 665h1020" opacity=".28" />
          </g>
          <g className="login-candles" filter="url(#market-glow)" stroke="url(#market-line-gold)">
            <path d="M80 710 165 670 220 688 285 616 350 640 420 558 480 580 555 520 630 544 700 462 760 490 830 410 890 438 960 350 1030 380 1090 296 1165 328 1230 238 1300 270 1370 180" fill="none" strokeWidth="3" />
          </g>
          <g className="login-candle-bars" filter="url(#market-glow-color)" strokeWidth="2">
            <g className="candle-amber" stroke="#f3bd59" fill="#c78b30" fillOpacity=".52">
              <path d="M185 640v78M173 666h24v31h-24zM365 594v78M353 620h24v32h-24zM545 484v78M533 508h24v30h-24zM725 430v82M713 457h24v32h-24zM905 396v72M893 420h24v27h-24zM1085 264v80M1073 290h24v31h-24zM1265 205v80M1253 231h24v31h-24z" />
            </g>
            <g className="candle-green" stroke="#55e6a5" fill="#21b879" fillOpacity=".55">
              <path d="M275 580v74M263 605h24v28h-24zM635 506v72M623 530h24v27h-24zM815 374v78M803 399h24v30h-24zM1175 290v72M1163 314h24v27h-24z" />
            </g>
            <g className="candle-cyan" stroke="#56d8f4" fill="#1ca3c5" fillOpacity=".52">
              <path d="M455 526v82M443 555h24v31h-24zM995 316v78M983 342h24v30h-24z" />
            </g>
          </g>
        </svg>
        <main className="login-shell">
        <section className="login-card" aria-label="Sign in to TradeNexus India">
          <header className="login-brand">
            <span className="login-brand-mark" aria-hidden="true">
              <svg viewBox="0 0 64 64">
                <path className="brand-shield" d="M32 5 51 12v16c0 14-8 24-19 31C21 52 13 42 13 28V12L32 5Z" />
                <g className="brand-laurel">
                  <path d="M17 43c-5-10-5-20 1-29M47 43c5-10 5-20-1-29" />
                  <path d="M15 19c6 0 9 3 9 8-5 0-8-2-9-8ZM14 28c6-1 10 1 11 6-5 1-9-1-11-6ZM18 37c5-2 9-1 12 3-4 3-8 2-12-3ZM49 19c-6 0-9 3-9 8 5 0 8-2 9-8ZM50 28c-6-1-10 1-11 6 5 1 9-1 11-6ZM46 37c-5-2-9-1-12 3 4 3 8 2 12-3Z" />
                </g>
                <text x="32" y="39" textAnchor="middle">T</text>
              </svg>
            </span>
            <div>
              <p className="eyebrow">PAPER TRADING • NSE</p>
              <h1>TradeNexus <span>India</span></h1>
              <p className="login-brand-tagline">Trading Your Market, At a Glance</p>
            </div>
          </header>

          <div className="login-intro">
            <h2>{authAction === 'register' ? 'Create your account' : 'Welcome back'}</h2>
            <p>{authAction === 'register'
              ? 'Create an account to save your virtual portfolio across devices.'
              : 'Sign in to follow the market and manage your portfolio.'}</p>
          </div>

          <button
            type="button"
            className="guest-demo-button"
            onClick={handleGuestDemo}
          >
            <span className="guest-demo-icon" aria-hidden="true">▶</span>
            <span>
              <strong>One-Click Instant Guest Demo</strong>
              <small>Enter dashboard without credentials</small>
            </span>
            <span className="guest-demo-arrow" aria-hidden="true">→</span>
          </button>

          <div className="login-methods" role="tablist" aria-label="Choose sign-in method">
            <button
              type="button"
              role="tab"
              aria-selected={loginMethod === 'email'}
              className={`login-method ${loginMethod === 'email' ? 'active' : ''}`}
              onClick={() => {
                setLoginMethod('email');
                setLoginIdentifier('');
              }}
            >
              Email
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={loginMethod === 'mobile'}
              className={`login-method ${loginMethod === 'mobile' ? 'active' : ''}`}
              onClick={() => {
                setLoginMethod('mobile');
                setLoginIdentifier('');
              }}
            >
              Mobile number
            </button>
          </div>

          <form className="login-form" onSubmit={handleLogin}>
            <label htmlFor="login-identifier">
              {loginMethod === 'email' ? 'Email address' : 'Mobile number'}
            </label>
            <input
              id="login-identifier"
              type={loginMethod === 'email' ? 'email' : 'tel'}
              inputMode={loginMethod === 'email' ? 'email' : 'numeric'}
              autoComplete={loginMethod === 'email' ? 'email' : 'tel'}
              pattern={loginMethod === 'mobile' ? '[0-9]{7,15}' : undefined}
              placeholder={loginMethod === 'email' ? 'you@example.com' : '9876543210'}
              value={loginIdentifier}
              onChange={(event) => setLoginIdentifier(event.target.value)}
              required
            />

            <label htmlFor="login-password">Password</label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              minLength={authAction === 'register' ? 10 : undefined}
              placeholder={authAction === 'register' ? 'At least 10 characters' : 'Enter your password'}
              value={loginPassword}
              onChange={(event) => setLoginPassword(event.target.value)}
              required
            />

            {authError && <p className="login-error" role="alert">{authError}</p>}

            <button
              className="login-submit"
              type="submit"
              disabled={authSubmitting || !loginIdentifier.trim() || !loginPassword.trim()}
            >
              {authSubmitting
                ? (authAction === 'register' ? 'Creating account…' : 'Signing in…')
                : (authAction === 'register' ? 'Create account' : 'Sign in')}
            </button>
          </form>

          <button
            type="button"
            className="login-mode-toggle"
            onClick={() => {
              setAuthAction((action) => action === 'login' ? 'register' : 'login');
              setAuthError(null);
            }}
          >
            {authAction === 'register'
              ? 'Already have an account? Sign in'
              : 'New here? Create an account'}
          </button>
          <p className="login-demo-note">
            Guest demo trades stay on this device. Sign in to save your portfolio to your account.
          </p>
        </section>
        <aside className="login-feature-preview" aria-label="TradeNexus feature preview">
          <p className="eyebrow">PRACTICE WITH CONFIDENCE</p>
          <h2>Your trading journey,<br /><span>without real-world risk.</span></h2>
          <div className="login-feature-list">
            <article className="login-feature">
              <span className="feature-icon" aria-hidden="true">₹</span>
              <div>
                <strong>₹1,00,000 Virtual Capital</strong>
                <p>Start with a substantial practice portfolio.</p>
              </div>
            </article>
            <article className="login-feature">
              <span className="feature-icon feature-icon-live" aria-hidden="true">N</span>
              <div>
                <strong>Real-time NSE Simulation</strong>
                <p>Explore market movements in a live-feeling environment.</p>
              </div>
            </article>
            <article className="login-feature">
              <span className="feature-icon" aria-hidden="true">↗</span>
              <div>
                <strong>Portfolio Analytics</strong>
                <p>Track positions, P&amp;L, and trading performance.</p>
              </div>
            </article>
          </div>
          <p className="login-disclaimer">
            <strong>Educational disclaimer:</strong> TradeNexus India is a simulated paper trading platform.
            It is not a SEBI-registered broker and does not offer real investments or financial services.
          </p>
        </aside>
        </main>
      </div>
    );
  }

  if (location.pathname === '/') {
    return <Navigate to="/dashboard" replace />;
  }
  if (!APP_PAGES.some((page) => page.id === activePage)) {
    return <Navigate to="/dashboard" replace />;
  }
  const PageComponent = {
    dashboard: DashboardPage,
    trading: TradingPage,
    portfolio: PortfolioPage,
    watchlist: WatchlistPage,
    orders: OrdersPage,
    analytics: AnalyticsPage,
    settings: SettingsPage,
  }[activePage];

  return (
    <div className="app-container">
      <div className="app-shell">
        <aside className="app-sidebar" aria-label="Main navigation">
          <div className="sidebar-brand">
            <span className="sidebar-brand-mark" aria-hidden="true">T</span>
            <span>
              <strong>TradeNexus</strong>
              <small>INDIA · PAPER TRADING</small>
            </span>
          </div>
          <p className="sidebar-label">WORKSPACE</p>
          <nav className="sidebar-nav">
            {APP_PAGES.map((page) => (
              <NavLink
                key={page.id}
                to={page.path}
                className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
              >
                <span className="sidebar-link-icon" aria-hidden="true">{page.icon}</span>
                <span>{page.label}</span>
                {page.id === 'orders' && pendingOrders.length > 0 && (
                  <span className="sidebar-link-count">{pendingOrders.length}</span>
                )}
              </NavLink>
            ))}
          </nav>
          <div className="sidebar-footer">
            <span className="sidebar-status-dot" />
            Simulated market data
          </div>
        </aside>

        <div className="app-main-column">
        <div className="dashboard">
        <header className="app-header">
          <div>
            <p className="eyebrow">PAPER TRADING • NSE</p>
            <h1>TradeNexus <span>India</span></h1>
            <p className="header-subtitle">
              {activePage === 'dashboard'
                ? 'Trading Your Market, At a Glance'
                : `${APP_PAGES.find((page) => page.id === activePage)?.label} · Your market, at a glance`}
            </p>
          </div>

          <div className="app-header-actions">
            <span
              className={`market-status-badge ${marketStatus === 'Open' ? 'market-is-open' : 'market-is-closed'}`}
              title="Simulated weekday NSE hours: 09:15–15:30 IST; exchange holidays are not included"
            >
              <span aria-hidden="true" />
              NSE Simulated · {marketStatus}
            </span>
            <button
              type="button"
              className="wallet-navbar-button"
              onClick={() => {
                setDepositError(null);
                setDepositOpen(true);
              }}
            >
              <span>VIRTUAL WALLET</span>
              <strong>₹{cash.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>
            </button>
            {!apkPromptHidden && (
              <button
                className="dashboard-download-trigger get-android-app-btn"
                type="button"
                onClick={() => setApkModalOpen(true)}
              >
                Get Android app
              </button>
            )}
            <button
              className="logout-button"
              onClick={handleLogout}
            >
              Logout
            </button>
          </div>
        </header>
        {authError && <p className="login-error" role="alert">{authError}</p>}

        <PageComponent>
        {activePage === 'dashboard' && (
          <>
        <section className="metrics-grid" aria-label="Portfolio summary">
          <div className="metric-card metric-cash">
            <span className="metric-label">Available cash</span>
            <div className="metric-value">₹{cash.toFixed(0)}</div>
            <button
              type="button"
              className="add-funds-button"
              onClick={() => {
                setDepositError(null);
                setDepositOpen(true);
              }}
            >
              + Add funds
            </button>
          </div>

          <div className={`metric-card metric-${getPnlTone(realizedPnL)}`}>
            <span className="metric-label">Realized P&amp;L</span>
            <div className="metric-value">₹{realizedPnL.toFixed(0)}</div>
          </div>

          <div className={`metric-card metric-${getPnlTone(unrealizedPnL)}`}>
            <span className="metric-label">Unrealized P&amp;L</span>
            <div className="metric-value">₹{unrealizedPnL.toFixed(0)}</div>
          </div>

          <div className={`metric-card metric-${getPnlTone(totalPnL)}`}>
            <span className="metric-label">Total P&amp;L</span>
            <div className="metric-value">₹{totalPnL.toFixed(0)}</div>
          </div>
        </section>
            <section className="dashboard-summary-grid" aria-label="Investment summary">
              <article className="dashboard-summary-card">
                <span>Total invested</span>
                <strong>₹{totalInvested.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>
                <small>Across {Object.keys(holdings).length} active positions</small>
              </article>
              <article className={`dashboard-summary-card summary-${portfolioPnlTone}`}>
                <span>Overall portfolio P&amp;L</span>
                <strong>{portfolioPnl > 0 ? '+' : ''}₹{portfolioPnl.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>
                <small className={getPnlValueClass(portfolioPnl)}>
                  {portfolioPnl > 0 ? '+' : ''}{portfolioPnlPercent.toFixed(2)}% on invested value
                </small>
              </article>
            </section>
            <section className="market-overview-panel" aria-label="Top NSE stocks">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">MARKET OVERVIEW</p>
                  <h2>Top NSE stocks</h2>
                </div>
                <NavLink className="text-navigation-link" to="/trading">Open trading →</NavLink>
              </div>
              <div className="market-overview-grid">
                {initialStocks.slice(0, 6).map((listedStock) => {
                  const stock = stocks.find((item) => item.symbol === listedStock.symbol) || listedStock;
                  return (
                    <article className="market-overview-item" key={listedStock.symbol}>
                      <span>{listedStock.symbol}</span>
                      <strong>₹{stock.price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>
                      <small>Simulated quote</small>
                    </article>
                  );
                })}
              </div>
            </section>
          </>
        )}

        {(activePage === 'portfolio' || activePage === 'analytics') && (
        <section className="portfolio-analytics-card" aria-label="Portfolio P&amp;L and allocation">
          <div className="portfolio-analytics-summary">
            <div className="portfolio-analytics-heading">
              <div>
                <p className="eyebrow">PORTFOLIO MANAGEMENT</p>
                <h2>P&amp;L Summary</h2>
              </div>
              <span className={`analytics-status-${portfolioPnlTone}`}>
                {portfolioPnlTone === 'positive' ? 'Profit' : portfolioPnlTone === 'negative' ? 'Loss' : 'Break-even'}
              </span>
            </div>

            <div className="portfolio-analytics-grid">
              <div>
                <span>Total Invested</span>
                <strong>₹{totalInvested.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>
              </div>
              <div>
                <span>Current Value</span>
                <strong>₹{currentPortfolioValue.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>
              </div>
              <div>
                <span>Overall P&amp;L</span>
                <strong className={`analytics-${portfolioPnlTone}`}>
                  {portfolioPnl > 0 ? '+' : ''}₹{portfolioPnl.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                  {' '}({portfolioPnl > 0 ? '+' : ''}{portfolioPnlPercent.toFixed(2)}%)
                </strong>
              </div>
              <div>
                <span>Win Rate</span>
                <strong>{winRate.toFixed(0)}%</strong>
              </div>
            </div>
          </div>

          <div className="portfolio-allocation">
            <div
              className="allocation-donut"
              style={{ background: `conic-gradient(${allocationGradient})` }}
              role="img"
              aria-label="Stock-wise portfolio allocation"
            >
              <div>
                <strong>₹{currentPortfolioValue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</strong>
                <span>Total holdings</span>
              </div>
            </div>
            <div className="allocation-legend">
              {allocationSegments.map((segment) => (
                <div key={segment.symbol}>
                  <span className="allocation-swatch" style={{ background: segment.color }} />
                  <strong>{segment.symbol}</strong>
                  <span>{segment.share.toFixed(1)}%</span>
                </div>
              ))}
              {allocationSegments.length === 0 && <p>No holdings allocated yet.</p>}
            </div>
          </div>
        </section>
        )}

        {activePage === 'analytics' && (
        <section className="pnl-panel" aria-labelledby="pnl-chart-title">
          <div className="pnl-panel-heading">
            <div>
              <p className="eyebrow">PORTFOLIO PERFORMANCE</p>
              <h2 id="pnl-chart-title">Profit &amp; loss</h2>
              <p className="pnl-chart-description">Gross P&amp;L combines realized results from closed trades and unrealized changes in open shares.</p>
            </div>
            <span className="pnl-chart-note">SIMULATED</span>
          </div>

          <div className="pnl-chart-toolbar">
            <div className="pnl-range-buttons" role="group" aria-label="P&amp;L chart time range">
              {Object.keys(PNL_CHART_RANGES).map((range) => (
                <button
                  type="button"
                  key={range}
                  className={pnlChartRange === range ? 'active' : ''}
                  aria-pressed={pnlChartRange === range}
                  aria-label={range === 'ALL' ? 'Show all historical P&L data' : `Show P&L data for ${range}`}
                  onClick={() => {
                    setPnlChartRange(range);
                    setHoveredPnlIndex(null);
                  }}
                >
                  {range}
                </button>
              ))}
            </div>
            <div className="pnl-chart-legend" aria-label="Toggle chart lines">
              <button
                type="button"
                className={`pnl-legend-button realized-legend ${showRealized ? 'selected' : ''}`}
                aria-pressed={showRealized}
                onClick={() => {
                  if (!showRealized || showUnrealized) setShowRealized(!showRealized);
                }}
              >
                <span className="legend-swatch" aria-hidden="true" />
                Realized P&amp;L
              </button>
              <button
                type="button"
                className={`pnl-legend-button unrealized-legend ${showUnrealized ? 'selected' : ''}`}
                aria-pressed={showUnrealized}
                onClick={() => {
                  if (!showUnrealized || showRealized) setShowUnrealized(!showUnrealized);
                }}
              >
                <span className="legend-swatch" aria-hidden="true" />
                Unrealized P&amp;L
              </button>
              <button
                type="button"
                className={`pnl-legend-button points-legend ${showPnlPoints ? 'selected' : ''}`}
                aria-pressed={showPnlPoints}
                aria-label={`Turn historical point markers ${showPnlPoints ? 'off' : 'on'}`}
                onClick={() => setShowPnlPoints((visible) => !visible)}
              >
                <span className="legend-point-swatch" aria-hidden="true" />
                History points {showPnlPoints ? 'On' : 'Off'}
              </button>
            </div>
            <div className="pnl-sign-legend" aria-label="P&amp;L colors">
              <span><i className="profit-swatch" /> Profit</span>
              <span><i className="loss-swatch" /> Loss</span>
            </div>
            <div className="pnl-hover-summary" aria-live="polite">
              <span>{hoveredPnlPoint ? 'Selected point' : 'Latest update'}</span>
              {hoveredPnlPoint && (
                <time>
                  {new Date(hoveredPnlPoint.time).toLocaleString('en-IN', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </time>
              )}
              <strong className={getPnlValueClass(hoveredPnlPoint?.realized ?? chartHistory[chartHistory.length - 1]?.realized ?? realizedPnL)}>
                Realized ₹{(hoveredPnlPoint?.realized ?? chartHistory[chartHistory.length - 1]?.realized ?? realizedPnL).toFixed(0)}
              </strong>
              <strong className={getPnlValueClass(hoveredPnlPoint?.unrealized ?? chartHistory[chartHistory.length - 1]?.unrealized ?? unrealizedPnL)}>
                Unrealized ₹{(hoveredPnlPoint?.unrealized ?? chartHistory[chartHistory.length - 1]?.unrealized ?? unrealizedPnL).toFixed(0)}
              </strong>
            </div>
          </div>

          <div className="pnl-chart-viewport">
            <svg
              className="pnl-chart-axis"
              viewBox={`0 0 58 ${pnlChart.height}`}
              aria-hidden="true"
            >
              {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                const value = pnlAxisMax - ratio * pnlRange;
                const y = pnlChart.paddingY + ratio * pnlPlotHeight;
                return (
                  <text
                    className="pnl-axis-label"
                    key={ratio}
                    x="50"
                    y={y + 4}
                    textAnchor="end"
                  >
                    {formatPnlAxisValue(value)}
                  </text>
                );
              })}
            </svg>
            <div
              className="pnl-chart-wrap"
              ref={pnlChartScrollRef}
              onScroll={(event) => {
                const chart = event.currentTarget;
                pnlFollowLatestRef.current =
                  chart.scrollWidth - chart.clientWidth - chart.scrollLeft <= 40;
              }}
              onPointerMove={handlePnlPointerMove}
              onPointerLeave={() => setHoveredPnlIndex(null)}
            >
              <svg
                className="pnl-chart-svg"
                width={pnlChart.width}
                style={{ width: `${pnlChart.width}px` }}
                viewBox={`0 0 ${pnlChart.width} ${pnlChart.height}`}
                preserveAspectRatio="none"
                role="img"
                aria-label={`Interactive ${pnlChartRange} profit and loss chart`}
              >
                <defs>
                  <linearGradient id="pnl-profit-gradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#15ff91" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="#15ff91" stopOpacity="0.015" />
                  </linearGradient>
                  <linearGradient id="pnl-loss-gradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#ff365f" stopOpacity="0.015" />
                    <stop offset="100%" stopColor="#ff365f" stopOpacity="0.27" />
                  </linearGradient>
                  <clipPath id="pnl-profit-clip">
                    <rect
                      x="0"
                      y={pnlChart.paddingY}
                      width={pnlChart.width}
                      height={pnlZeroY - pnlChart.paddingY}
                    />
                  </clipPath>
                  <clipPath id="pnl-loss-clip">
                    <rect
                      x="0"
                      y={pnlZeroY}
                      width={pnlChart.width}
                      height={pnlChart.height - pnlChart.paddingY - pnlZeroY}
                    />
                  </clipPath>
                </defs>
                {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                  const y = pnlChart.paddingY + ratio * pnlPlotHeight;
                  const value = pnlAxisMax - ratio * pnlRange;
                  return (
                    <line
                      className={Math.abs(value) < pnlAxisMax * 0.001 ? 'pnl-zero-gridline' : 'pnl-gridline'}
                      key={ratio}
                      x1="0"
                      x2={pnlChart.width}
                      y1={y}
                      y2={y}
                    />
                  );
                })}
                <line
                  className="pnl-zero-gridline"
                  x1="0"
                  x2={pnlChart.width}
                  y1={pnlZeroY}
                  y2={pnlZeroY}
                />
                <g clipPath="url(#pnl-profit-clip)">
                  {showRealized && (
                    <path className="pnl-area" d={getPnlAreaPath('realized')} fill="url(#pnl-profit-gradient)" />
                  )}
                  {showUnrealized && (
                    <path className="pnl-area pnl-area-secondary" d={getPnlAreaPath('unrealized')} fill="url(#pnl-profit-gradient)" />
                  )}
                  {showRealized && <path className="pnl-line pnl-profit-line" d={getPnlPath('realized')} />}
                  {showUnrealized && <path className="pnl-line pnl-profit-line pnl-secondary-line" d={getPnlPath('unrealized')} />}
                </g>
                <g clipPath="url(#pnl-loss-clip)">
                  {showRealized && (
                    <path className="pnl-area" d={getPnlAreaPath('realized')} fill="url(#pnl-loss-gradient)" />
                  )}
                  {showUnrealized && (
                    <path className="pnl-area pnl-area-secondary" d={getPnlAreaPath('unrealized')} fill="url(#pnl-loss-gradient)" />
                  )}
                  {showRealized && <path className="pnl-line pnl-loss-line" d={getPnlPath('realized')} />}
                  {showUnrealized && <path className="pnl-line pnl-loss-line pnl-secondary-line" d={getPnlPath('unrealized')} />}
                </g>
                {hoveredPnlIndex !== null && (
                  <line
                    className="pnl-hover-line"
                    x1={getPnlX(hoveredPnlIndex)}
                    x2={getPnlX(hoveredPnlIndex)}
                    y1={pnlChart.paddingY}
                    y2={pnlChart.height - pnlChart.paddingY}
                  />
                )}
                {showPnlPoints && showRealized && chartHistory.map((point, index) => (
                  <circle
                    className={`pnl-point ${point.realized < 0 ? 'pnl-loss-point' : 'pnl-profit-point'}`}
                    key={`realized-${point.time}-${index}`}
                    cx={getPnlX(index)}
                    cy={getPnlY(point.realized)}
                    r={index === chartHistory.length - 1 ? '4.5' : '3.2'}
                  >
                    <title>
                      Realized P&amp;L · {new Date(point.time).toLocaleString()} · ₹{point.realized.toFixed(2)}
                    </title>
                  </circle>
                ))}
                {showPnlPoints && showUnrealized && chartHistory.map((point, index) => (
                  <circle
                    className={`pnl-point ${point.unrealized < 0 ? 'pnl-loss-point' : 'pnl-profit-point'}`}
                    key={`unrealized-${point.time}-${index}`}
                    cx={getPnlX(index)}
                    cy={getPnlY(point.unrealized)}
                    r={index === chartHistory.length - 1 ? '4.5' : '3.2'}
                  >
                    <title>
                      Unrealized P&amp;L · {new Date(point.time).toLocaleString()} · ₹{point.unrealized.toFixed(2)}
                    </title>
                  </circle>
                ))}
                {showPnlPoints && hoveredPnlIndex !== null && showRealized && (
                  <circle
                    className={`pnl-hover-point ${hoveredPnlPoint.realized < 0 ? 'pnl-loss-point' : 'pnl-profit-point'}`}
                    cx={getPnlX(hoveredPnlIndex)}
                    cy={getPnlY(hoveredPnlPoint.realized)}
                    r="8"
                  />
                )}
                {showPnlPoints && hoveredPnlIndex !== null && showUnrealized && (
                  <circle
                    className={`pnl-hover-point ${hoveredPnlPoint.unrealized < 0 ? 'pnl-loss-point' : 'pnl-profit-point'}`}
                    cx={getPnlX(hoveredPnlIndex)}
                    cy={getPnlY(hoveredPnlPoint.unrealized)}
                    r="8"
                  />
                )}
              </svg>
              {hoveredPnlPoint && (
                <div
                  className="pnl-chart-tooltip"
                  style={{
                    left: Math.max(12, Math.min(getPnlX(hoveredPnlIndex) - 86, pnlChart.width - 188)),
                    top: Math.max(4, Math.min(getPnlY(hoveredPnlPoint.realized) - 62, pnlChart.height - 120)),
                  }}
                  aria-live="polite"
                >
                  <time>
                    {new Date(hoveredPnlPoint.time).toLocaleString('en-IN', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </time>
                  <strong className={getPnlValueClass(hoveredPnlPoint.realized + hoveredPnlPoint.unrealized)}>
                    Total P&amp;L ₹{(hoveredPnlPoint.realized + hoveredPnlPoint.unrealized).toFixed(2)}
                  </strong>
                  <span className={getPnlValueClass(hoveredPnlPoint.realized)}>Realized ₹{hoveredPnlPoint.realized.toFixed(2)}</span>
                  <span className={getPnlValueClass(hoveredPnlPoint.unrealized)}>Unrealized ₹{hoveredPnlPoint.unrealized.toFixed(2)}</span>
                </div>
              )}
              <div className="pnl-time-labels" style={{ width: pnlChart.width }}>
                {pnlDateTicks.map((tick) => (
                  <span key={tick.index}>{tick.label}</span>
                ))}
              </div>
            </div>
          </div>
          <p className="pnl-chart-footnote">Live portfolio P&amp;L across the selected period. Hover over the chart to inspect dated values; gains glow green and losses glow red.</p>
        </section>
        )}

        {(activePage === 'trading' || activePage === 'watchlist') && (
          <>
        <label className="search-panel">
          <svg className="search-icon" viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-4-4" />
          </svg>
          <input
            className="search-input"
            type="search"
            aria-label="Search stocks"
            placeholder="Search any NSE/BSE share..."
            value={search}
            onChange={(event) => handleStockSearchChange(event.target.value)}
          />
          <span className="search-hint">NSE / BSE</span>
        </label>
        {watchlistMessage && <p className="watchlist-message" role="status">{watchlistMessage}</p>}

        {normalizedSearch.length > 0 && normalizedSearch.length < 2 && (
          <p className="lookup-message search-status-message">Enter at least 2 characters to search.</p>
        )}
        {normalizedSearch.length >= 2 && (
          <section className="market-search-results" aria-label="NSE and BSE search results">
            <div className="market-search-results-heading">
              <strong>NSE/BSE market matches</strong>
              {shareSearchStatus === 'loading' && <span>Searching…</span>}
            </div>
            {shareSearchStatus === 'empty' && (
              <p className="lookup-message">No NSE/BSE listings found for “{normalizedSearch}”.</p>
            )}
            {shareSearchStatus === 'error' && (
              <p className="lookup-message lookup-error">Could not load NSE/BSE results. Please try again.</p>
            )}
            {shareSearchResults.length > 0 && (
              <div className="lookup-results">
                {shareSearchResults.map((result) => (
                  <div className="lookup-result-row" key={result.symbol}>
                    <button
                      type="button"
                      className={`lookup-result ${selectedShare?.symbol === result.symbol ? 'selected' : ''}`}
                      onClick={() => {
                        setSelectedShare(result);
                        setShareChartRange('1d');
                        setShareChartHoverIndex(null);
                      }}
                    >
                      <span>
                        <strong>{result.symbol.replace(/\.(NS|BO)$/i, '')}</strong>
                        <small>{result.longname || result.shortname || result.symbol}</small>
                      </span>
                      <span className="lookup-result-exchange">{result.exchDisp || 'India'}</span>
                    </button>
                    <button
                      type="button"
                      className={`watchlist-star ${isWatchlisted(result.symbol) ? 'is-watched' : ''}`}
                      aria-label={`${isWatchlisted(result.symbol) ? 'Remove' : 'Add'} ${result.symbol.replace(/\.(NS|BO)$/i, '')} ${isWatchlisted(result.symbol) ? 'from' : 'to'} watchlist`}
                      aria-pressed={isWatchlisted(result.symbol)}
                      title={isWatchlisted(result.symbol) ? 'Remove from watchlist' : 'Add to watchlist'}
                      onClick={() => toggleWatchlist({
                        symbol: result.symbol,
                        company: result.longname || result.shortname || result.symbol,
                        price: result.regularMarketPrice,
                      })}
                    >
                      {isWatchlisted(result.symbol) ? '★' : '☆'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {selectedShare && (
        <section className="share-lookup-panel" aria-labelledby="share-lookup-title">
          <div className="share-lookup-heading">
            <div>
              <p className="eyebrow">SELECTED MARKET SHARE</p>
              <h2 id="share-lookup-title">Company details &amp; chart</h2>
              <p>Quote information, technical indicators and historical performance for the selected NSE/BSE listing.</p>
            </div>
            <span className="lookup-source-badge">Yahoo Finance data</span>
          </div>

          {selectedShare && (
            <div className="share-details-card">
              <div className="share-details-header">
                <div>
                  <span className="share-details-symbol">{selectedShare.symbol.replace(/\.(NS|BO)$/i, '')}</span>
                  <h3>{shareDetails?.meta.longName || selectedShare.longname || selectedShare.shortname}</h3>
                  <p>{shareDetails?.meta.fullExchangeName || selectedShare.exchDisp} · {selectedShare.quoteType || 'Equity'}</p>
                </div>
                <button
                  type="button"
                  className="lookup-close-button"
                  aria-label="Close share details"
                  onClick={() => {
                    setSelectedShare(null);
                    setShareChartHoverIndex(null);
                  }}
                >
                  ×
                </button>
              </div>

              {shareDetailsStatus === 'loading' && <p className="lookup-message">Loading company chart details…</p>}
              {shareDetailsStatus === 'error' && (
                <p className="lookup-message lookup-error">Could not load the company chart details. The trading panel remains available when a validated quote is available.</p>
              )}
              {shareDetailsStatus === 'ready' && shareDetails && (() => {
                const { meta } = shareDetails;
                const hoveredPoint = shareSeries[shareChartHoverIndex ?? shareSeries.length - 1];
                const quotePrice = Number.isFinite(meta.regularMarketPrice)
                  ? meta.regularMarketPrice
                  : shareSeries[shareSeries.length - 1]?.price;
                const priceChange = meta.fulldayChange ?? (quotePrice - meta.previousClose);
                const changePercent = meta.regularMarketChangePercent ?? meta.fulldayChangePercent;
                const positiveChange = priceChange >= 0;
                const currency = meta.currency || 'INR';
                const formatCurrency = (value) =>
                  Number.isFinite(value)
                    ? value.toLocaleString('en-IN', {
                        style: 'currency',
                        currency,
                        maximumFractionDigits: 2,
                      })
                    : '—';
                const formatNumber = (value) =>
                  Number.isFinite(value) ? value.toLocaleString('en-IN') : '—';
                const lineX = shareChart.paddingX +
                  ((shareChartHoverIndex ?? shareSeries.length - 1) / Math.max(shareSeries.length - 1, 1)) * shareChartWidth;
                const lineY = hoveredPoint
                  ? shareChart.paddingY + ((sharePriceMax - hoveredPoint.price) / sharePriceRange) * shareChartHeight
                  : 0;
                const hoveredRsi = rsiValues[shareChartHoverIndex ?? shareSeries.length - 1];
                const latestRsi = rsiValues[rsiValues.length - 1];
                const rsiChart = { width: 720, height: 120, paddingX: 8, paddingY: 10 };
                const rsiChartHeight = rsiChart.height - rsiChart.paddingY * 2;
                const rsiPoints = rsiValues
                  .map((value, index) => {
                    if (!Number.isFinite(value)) return null;
                    const x =
                      rsiChart.paddingX +
                      (index / Math.max(shareSeries.length - 1, 1)) *
                        (rsiChart.width - rsiChart.paddingX * 2);
                    const y =
                      rsiChart.paddingY + ((100 - value) / 100) * rsiChartHeight;
                    return `${x},${y}`;
                  })
                  .filter(Boolean)
                  .join(' ');
                const rsiY = (value) =>
                  rsiChart.paddingY + ((100 - value) / 100) * rsiChartHeight;

                return (
                  <>
                    <div className="share-quote-main">
                      <div>
                        <strong>{formatCurrency(quotePrice)}</strong>
                        <span className={`share-change ${positiveChange ? 'positive' : 'negative'}`}>
                          {positiveChange ? '▲' : '▼'} {formatCurrency(Math.abs(priceChange))} ({Number.isFinite(changePercent) ? `${changePercent > 0 ? '+' : ''}${changePercent.toFixed(2)}%` : '—'})
                        </span>
                      </div>
                      <span className="share-quote-time">
                        Quote time: {meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toLocaleString() : 'Not provided'}
                      </span>
                    </div>

                    <div className="share-data-grid">
                      <div><span>Previous close</span><strong>{formatCurrency(meta.previousClose)}</strong></div>
                      <div><span>Day range</span><strong>{formatCurrency(meta.regularMarketDayLow)} – {formatCurrency(meta.regularMarketDayHigh)}</strong></div>
                      <div><span>52-week range</span><strong>{formatCurrency(meta.fiftyTwoWeekLow)} – {formatCurrency(meta.fiftyTwoWeekHigh)}</strong></div>
                      <div><span>Volume</span><strong>{formatNumber(meta.regularMarketVolume)}</strong></div>
                      <div>
                        <span>Market capitalization{marketCap?.date ? ` · ${marketCap.date}` : ''}</span>
                        <strong>
                          {marketCap
                            ? `${marketCap.currency === 'INR' ? '₹' : ''}${marketCap.formatted}`
                            : marketCapStatus === 'loading'
                              ? 'Loading…'
                              : 'Not available'}
                        </strong>
                      </div>
                      <div><span>Sector</span><strong>{selectedShare.sectorDisp || selectedShare.sector || '—'}</strong></div>
                      <div><span>Industry</span><strong>{selectedShare.industryDisp || selectedShare.industry || '—'}</strong></div>
                    </div>

                    <div className="share-chart-heading">
                      <h4>Price history</h4>
                      <div className="share-range-buttons" aria-label="Price history range">
                        {[
                          ['1d', '1D'],
                          ['5d', '5D'],
                          ['1mo', '1M'],
                          ['1y', '1Y'],
                        ].map(([range, label]) => (
                          <button
                            type="button"
                            key={range}
                            className={shareChartRange === range ? 'active' : ''}
                            aria-pressed={shareChartRange === range}
                            onClick={() => {
                              setShareChartRange(range);
                              setShareChartHoverIndex(null);
                            }}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="share-indicator-controls" aria-label="Technical indicators">
                      <span>Indicators</span>
                      <button
                        type="button"
                        className={`indicator-toggle moving-average-toggle ${showMovingAverage ? 'active' : ''}`}
                        aria-pressed={showMovingAverage}
                        onClick={() => setShowMovingAverage((visible) => !visible)}
                      >
                        <span className="indicator-swatch sma-swatch" aria-hidden="true" />
                        SMA 20
                      </button>
                      <button
                        type="button"
                        className={`indicator-toggle rsi-toggle ${showRsi ? 'active' : ''}`}
                        aria-pressed={showRsi}
                        onClick={() => setShowRsi((visible) => !visible)}
                      >
                        <span className="indicator-swatch rsi-swatch" aria-hidden="true" />
                        RSI 14
                      </button>
                    </div>
                    <div
                      className="share-history-chart"
                      onPointerMove={handleShareChartPointerMove}
                      onPointerLeave={() => setShareChartHoverIndex(null)}
                    >
                      {shareSeries.length > 1 ? (
                        <svg
                          viewBox={`0 0 ${shareChart.width} ${shareChart.height}`}
                          preserveAspectRatio="none"
                          role="img"
                          aria-label={`${selectedShare.symbol} share price history`}
                        >
                          <line
                            className="share-chart-gridline"
                            x1="0"
                            x2={shareChart.width}
                            y1={shareChart.height / 2}
                            y2={shareChart.height / 2}
                          />
                          <polygon className="share-history-area" points={shareChartArea} />
                          <polyline className="share-history-line" points={shareChartPoints} />
                          {showMovingAverage && movingAverage.filter(Number.isFinite).length > 1 && (
                            <polyline className="share-moving-average-line" points={movingAveragePoints} />
                          )}
                          {shareChartHoverIndex !== null && hoveredPoint && (
                            <>
                              <line className="share-chart-crosshair" x1={lineX} x2={lineX} y1="0" y2={shareChart.height} />
                              <circle className="share-chart-dot" cx={lineX} cy={lineY} r="5" />
                            </>
                          )}
                        </svg>
                      ) : (
                        <p className="lookup-message">Price history is not available for this period.</p>
                      )}
                      {hoveredPoint && (
                        <div className="share-history-tooltip" aria-live="polite">
                          <strong>{formatCurrency(hoveredPoint.price)}</strong>
                          <span>{new Date(hoveredPoint.time * 1000).toLocaleString()}</span>
                          {showMovingAverage && Number.isFinite(movingAverage[shareChartHoverIndex ?? shareSeries.length - 1]) && (
                            <span className="tooltip-sma">SMA 20: {formatCurrency(movingAverage[shareChartHoverIndex ?? shareSeries.length - 1])}</span>
                          )}
                          {showRsi && Number.isFinite(hoveredRsi) && (
                            <span className="tooltip-rsi">RSI 14: {hoveredRsi.toFixed(1)}</span>
                          )}
                        </div>
                      )}
                    </div>

                    {showMovingAverage && movingAverage.filter(Number.isFinite).length < 2 && (
                      <p className="indicator-message">SMA 20 needs at least 20 price points. Select a longer chart range.</p>
                    )}
                    {showRsi && (
                      <div className="rsi-indicator-panel">
                        <div className="rsi-indicator-heading">
                          <div>
                            <h4>Relative Strength Index (14)</h4>
                            <span>Momentum indicator · scale 0–100</span>
                          </div>
                          {Number.isFinite(latestRsi) && (
                            <div className={`rsi-reading ${latestRsi >= 70 ? 'overbought' : latestRsi <= 30 ? 'oversold' : 'neutral'}`}>
                              <strong>{latestRsi.toFixed(1)}</strong>
                              <span>{latestRsi >= 70 ? 'Potentially overbought' : latestRsi <= 30 ? 'Potentially oversold' : 'Neutral range'}</span>
                            </div>
                          )}
                        </div>
                        {Number.isFinite(latestRsi) ? (
                          <svg
                            className="rsi-chart"
                            viewBox={`0 0 ${rsiChart.width} ${rsiChart.height}`}
                            preserveAspectRatio="none"
                            role="img"
                            aria-label={`RSI 14 chart, latest value ${latestRsi.toFixed(1)}`}
                          >
                            <line className="rsi-threshold-line" x1={rsiChart.paddingX} x2={rsiChart.width - rsiChart.paddingX} y1={rsiY(70)} y2={rsiY(70)} />
                            <line className="rsi-midline" x1={rsiChart.paddingX} x2={rsiChart.width - rsiChart.paddingX} y1={rsiY(50)} y2={rsiY(50)} />
                            <line className="rsi-threshold-line" x1={rsiChart.paddingX} x2={rsiChart.width - rsiChart.paddingX} y1={rsiY(30)} y2={rsiY(30)} />
                            <text className="rsi-axis-label" x={rsiChart.width - rsiChart.paddingX} y={rsiY(70) - 3} textAnchor="end">70</text>
                            <text className="rsi-axis-label" x={rsiChart.width - rsiChart.paddingX} y={rsiY(30) - 3} textAnchor="end">30</text>
                            <polyline className="rsi-line" points={rsiPoints} />
                            {Number.isFinite(hoveredRsi) && shareChartHoverIndex !== null && (
                              <circle
                                className="rsi-point"
                                cx={rsiChart.paddingX + (shareChartHoverIndex / Math.max(shareSeries.length - 1, 1)) * (rsiChart.width - rsiChart.paddingX * 2)}
                                cy={rsiY(hoveredRsi)}
                                r="4"
                              />
                            )}
                          </svg>
                        ) : (
                          <p className="indicator-message">RSI 14 needs at least 15 price points. Select a longer chart range.</p>
                        )}
                        <p className="rsi-disclaimer">RSI is a historical momentum measure, not a guarantee or a buy/sell recommendation.</p>
                      </div>
                    )}

                    {hoveredPoint && (
                      <div className="share-candle-details">
                        <span>Open <strong>{formatCurrency(hoveredPoint.open)}</strong></span>
                        <span>High <strong>{formatCurrency(hoveredPoint.high)}</strong></span>
                        <span>Low <strong>{formatCurrency(hoveredPoint.low)}</strong></span>
                        <span>Volume <strong>{formatNumber(hoveredPoint.volume)}</strong></span>
                      </div>
                    )}
                    <p className="share-data-disclaimer">Market information provided by Yahoo Finance; values may be delayed. Shown for information only, not as investment advice.</p>
                  </>
                );
              })()}
            </div>
          )}
        </section>
        )}
          </>
        )}

        {['trading', 'watchlist', 'portfolio', 'orders'].includes(activePage) && (
        <main className={`content-grid ${activePage === 'trading' || activePage === 'watchlist' ? 'market-page-grid' : 'single-panel-grid'}`}>
          {(activePage === 'trading' || activePage === 'watchlist') && (
          <section className="market-section" aria-label="Stocks">
            <div className="section-heading">
              <div>
                <p className="eyebrow">{activePage === 'watchlist' ? 'YOUR FAVORITES' : 'NSE/BSE MARKET'}</p>
                <h2>{activePage === 'watchlist' ? 'Watchlist' : 'Explore stocks'}</h2>
              </div>
              <span className="stock-count">
                {activePage === 'watchlist'
                  ? `${watchlist.length} watchlist ${watchlist.length === 1 ? 'symbol' : 'symbols'}`
                  : `${stocks.length} NSE/BSE ${stocks.length === 1 ? 'stock' : 'stocks'}`}
              </span>
            </div>
            {selectedShare && (() => {
              const quoteMatchesSelection =
                selectedShareQuote?.symbol === selectedShare.symbol &&
                selectedShareQuote?.providerSymbol === selectedShare.providerSymbol &&
                selectedShareQuote?.instrumentId === selectedShare.instrumentId;
              const quoteState = quoteMatchesSelection ? selectedShareQuote : null;
              const meta = quoteState?.meta || {};
              const quotePrice = quoteState?.price;
              const quoteReady = quoteState?.status === 'ready';
              const qty = quantities[selectedShare.symbol] ?? 1;
              const holdingQuantity = getAvailableSellQuantity(selectedShare.symbol);
              const company = meta.longName || selectedShare.longname || selectedShare.shortname;
              const stock = { ...selectedShare, company, price: quotePrice };
              const currency = meta.currency || 'INR';
              const priceChange = meta.regularMarketChange ?? meta.fulldayChange;
              const changePercent = meta.regularMarketChangePercent ?? meta.fulldayChangePercent;
              const formatMarketValue = (value) =>
                Number.isFinite(value)
                  ? value.toLocaleString('en-IN', {
                      style: 'currency',
                      currency,
                      maximumFractionDigits: 2,
                    })
                  : '—';

              return (
                <article className="stock-card market-search-stock-card">
                  <div className="stock-card-heading">
                    <div>
                      <div className="stock-symbol-row">
                        <span
                          className={`stock-brand-logo stock-brand-${getStockBrandMark(stock.symbol).tone}`}
                          aria-hidden="true"
                        >
                          {getStockBrandMark(stock.symbol).mark}
                        </span>
                        <div className="stock-symbol">{selectedShare.symbol.replace(/\.(NS|BO)$/i, '')}</div>
                        <button
                          type="button"
                          className={`watchlist-star ${isWatchlisted(stock.symbol) ? 'is-watched' : ''}`}
                          aria-label={`${isWatchlisted(stock.symbol) ? 'Remove' : 'Add'} ${selectedShare.symbol.replace(/\.(NS|BO)$/i, '')} ${isWatchlisted(stock.symbol) ? 'from' : 'to'} watchlist`}
                          aria-pressed={isWatchlisted(stock.symbol)}
                          onClick={() => toggleWatchlist(stock)}
                        >
                          {isWatchlisted(stock.symbol) ? '★' : '☆'}
                        </button>
                      </div>
                      <div className="stock-company">{company}</div>
                      <div className="market-search-exchange">
                        {selectedShare.exchange} · {selectedShare.symbol}
                        {selectedShare.isin ? ` · ISIN ${selectedShare.isin}` : ''}
                      </div>
                    </div>
                    <div>
                      <div className="stock-price">{formatMarketValue(quotePrice)}</div>
                      <div className={`share-change market-stock-change ${Number.isFinite(priceChange) ? (priceChange >= 0 ? 'positive' : 'negative') : ''}`}>
                        {Number.isFinite(priceChange) ? `${priceChange >= 0 ? '+' : '−'}${formatMarketValue(Math.abs(priceChange))}` : '—'}
                        {Number.isFinite(changePercent) ? ` (${changePercent > 0 ? '+' : ''}${changePercent.toFixed(2)}%)` : ''}
                      </div>
                    </div>
                  </div>

                  {(!quoteState || quoteState.status === 'loading') && (
                    <p className="lookup-message" role="status">Validating the current quote… trading is disabled until it is available.</p>
                  )}
                  {quoteState?.status === 'error' && (
                    <p className="lookup-message lookup-error" role="status">
                      Live quote unavailable. Buy and Sell are disabled until a current, validated quote is available.
                      {quoteState.error ? ` ${quoteState.error}` : ''}
                    </p>
                  )}
                  <div className="share-data-grid market-search-facts">
                    <div><span>Previous close</span><strong>{formatMarketValue(meta.previousClose)}</strong></div>
                    <div><span>Day range</span><strong>{formatMarketValue(meta.regularMarketDayLow)} – {formatMarketValue(meta.regularMarketDayHigh)}</strong></div>
                    <div><span>52-week range</span><strong>{formatMarketValue(meta.fiftyTwoWeekLow)} – {formatMarketValue(meta.fiftyTwoWeekHigh)}</strong></div>
                    <div><span>Volume</span><strong>{Number.isFinite(meta.regularMarketVolume) ? meta.regularMarketVolume.toLocaleString('en-IN') : '—'}</strong></div>
                    <div>
                      <span>Market capitalization</span>
                      <strong>
                        {marketCap
                          ? `${marketCap.currency === 'INR' ? '₹' : ''}${marketCap.formatted}`
                          : marketCapStatus === 'loading' ? 'Loading…' : 'Not available'}
                      </strong>
                    </div>
                    <div><span>Sector / Industry</span><strong>{selectedShare.sectorDisp || selectedShare.sector || '—'} / {selectedShare.industryDisp || selectedShare.industry || '—'}</strong></div>
                  </div>

                  {activePage === 'trading' && <div className="quantity-area">
                    <div className="quantity-control">
                      <button
                        type="button"
                        aria-label={`Decrease ${selectedShare.symbol} quantity`}
                        className="quantity-button quantity-decrease"
                        onClick={() => setQuantities((previous) => ({
                          ...previous,
                          [selectedShare.symbol]: Math.max(1, qty - 1),
                        }))}
                      >
                        −
                      </button>
                      <div className="quantity-box">
                        <span className="quantity-value">{qty}</span>
                        <span className="quantity-unit">shares</span>
                      </div>
                      <button
                        type="button"
                        aria-label={`Increase ${selectedShare.symbol} quantity`}
                        className="quantity-button quantity-increase"
                        onClick={() => setQuantities((previous) => ({
                          ...previous,
                          [selectedShare.symbol]: qty + 1,
                        }))}
                      >
                        +
                      </button>
                    </div>
                    <div className="estimated-total">
                      Estimated total
                      <strong>{formatMarketValue(quotePrice * qty)}</strong>
                    </div>
                    <div className="trade-actions">
                      <button
                        type="button"
                        className="trade-button buy-button"
                        disabled={!quoteReady || !Number.isFinite(quotePrice) || quotePrice <= 0}
                        onClick={() => openTradeOrder('BUY', stock, qty)}
                      >
                        ↗ Buy
                      </button>
                      <button
                        type="button"
                        className="trade-button sell-button"
                        disabled={!quoteReady || !Number.isFinite(quotePrice) || quotePrice <= 0 || holdingQuantity < qty}
                        onClick={() => openTradeOrder('SELL', stock, qty)}
                      >
                        ↘ Sell
                      </button>
                    </div>
                  </div>}
                  <p className="market-stock-quote-time">
                    Quote time: {quoteReady && quoteState?.quoteTimestamp
                      ? new Date(quoteState.quoteTimestamp * 1000).toLocaleString()
                      : 'Not available'}
                  </p>
                  <p className="share-data-disclaimer">
                    Price source: {quoteReady ? 'Yahoo Finance' : 'Unavailable'}. Orders are blocked when a current validated quote cannot be confirmed.
                  </p>
                </article>
              );
            })()}
            {selectedShare && shareDetailsStatus === 'loading' && (
              <p className="lookup-message">Loading market details for {selectedShare.symbol}…</p>
            )}
            {filteredStocks.map((stock) => {
              const currentPrice = marketPrices[stock.symbol] ?? stock.price;
              const tradeStock = { ...stock, price: currentPrice };
              const qty = quantities[stock.symbol] ?? 1;
              const holdingQuantity = getAvailableSellQuantity(stock.symbol);
              const history = marketHistory[stock.symbol];
              const historyPoints = history?.points || [];
              const firstPrice = historyPoints[0]?.price;
              const lastPrice = historyPoints[historyPoints.length - 1]?.price;
              const trendPercent =
                Number.isFinite(firstPrice) && firstPrice !== 0 && Number.isFinite(lastPrice)
                  ? ((lastPrice - firstPrice) / firstPrice) * 100
                  : 0;
              const trendUp = trendPercent >= 0;
              const chartHeight = 64;
              const chartInset = 8;
              const chartViewportWidth = marketChartWidths[stock.symbol] || 320;
              const pointSpacing = Math.max(
                12,
                (chartViewportWidth - chartInset * 2) / 5
              );
              const chartWidth = Math.max(
                chartViewportWidth,
                chartInset * 2 + Math.max(historyPoints.length - 1, 0) * pointSpacing
              );
              const getMarketHistoryX = (index) => chartInset + index * pointSpacing;
              const chartScrollLeft = marketChartScrollLeft[stock.symbol] || 0;
              const firstVisibleIndex = Math.min(
                historyPoints.length - 1,
                Math.max(0, Math.floor((chartScrollLeft - chartInset) / pointSpacing))
              );
              const lastVisibleIndex = Math.max(
                firstVisibleIndex + 1,
                Math.min(
                  historyPoints.length,
                  Math.ceil((chartScrollLeft + chartViewportWidth - chartInset) / pointSpacing) + 1
                )
              );
              const visiblePrices = historyPoints
                .slice(firstVisibleIndex, lastVisibleIndex)
                .map((point) => point.price);
              const visibleMin = Math.min(...visiblePrices);
              const visibleMax = Math.max(...visiblePrices);
              const visibleRange =
                visibleMax - visibleMin || Math.max(Math.abs(visibleMax) * 0.002, 0.01);
              const chartMin = visibleMin - visibleRange * 0.12;
              const chartMax = visibleMax + visibleRange * 0.12;
              const chartValueRange = chartMax - chartMin || 1;
              const getMarketHistoryY = (price) =>
                chartHeight - ((price - chartMin) / chartValueRange) * (chartHeight - 10) - 5;
              const chartPoints = historyPoints.map((point, index) => {
                const x = getMarketHistoryX(index);
                const y = getMarketHistoryY(point.price);
                return `${x},${y}`;
              });
              const chartLine = chartPoints.join(' ');
              const baselineY = Math.max(
                5,
                Math.min(chartHeight - 5, getMarketHistoryY(firstPrice ?? visibleMin))
              );
              const lastChartX = getMarketHistoryX(Math.max(historyPoints.length - 1, 0));
              const chartArea = `M ${chartInset},${baselineY} L ${chartLine} L ${lastChartX},${baselineY} Z`;
              const showPoints = showMarketPoints[stock.symbol] ?? true;
              const hoveredHistoryIndex = hoveredMarketHistory[stock.symbol] ?? null;
              const hoveredHistoryPoint =
                hoveredHistoryIndex === null ? null : historyPoints[hoveredHistoryIndex];
              const profitClipId = `market-history-profit-${stock.symbol}`;
              const lossClipId = `market-history-loss-${stock.symbol}`;
              const profitGradientId = `market-history-profit-gradient-${stock.symbol}`;
              const lossGradientId = `market-history-loss-gradient-${stock.symbol}`;
              const marketDateTicks = getDateTicks(
                historyPoints.map((point) => point.time * 1000)
              );

              return (
                <article key={stock.symbol} className="stock-card">
                  <div className="stock-card-heading">
                    <div>
                      <div className="stock-symbol-row">
                        <span
                          className={`stock-brand-logo stock-brand-${getStockBrandMark(stock.symbol).tone}`}
                          aria-hidden="true"
                        >
                          {getStockBrandMark(stock.symbol).mark}
                        </span>
                        <div className="stock-symbol">{stock.symbol.replace(/\.(NS|BO)$/i, '')}</div>
                        <button
                          type="button"
                          className={`watchlist-star ${isWatchlisted(stock.symbol) ? 'is-watched' : ''}`}
                          aria-label={`${isWatchlisted(stock.symbol) ? 'Remove' : 'Add'} ${stock.symbol.replace(/\.(NS|BO)$/i, '')} ${isWatchlisted(stock.symbol) ? 'from' : 'to'} watchlist`}
                          aria-pressed={isWatchlisted(stock.symbol)}
                          title={isWatchlisted(stock.symbol) ? 'Remove from watchlist' : 'Add to watchlist'}
                          onClick={() => toggleWatchlist(tradeStock)}
                        >
                          {isWatchlisted(stock.symbol) ? '★' : '☆'}
                        </button>
                      </div>
                      <div className="stock-company-row">
                        <div className="stock-company">{stock.company}</div>
                        <span className="stock-exchange-tag">NSE</span>
                      </div>
                    </div>

                    <div className="stock-price">₹{currentPrice.toFixed(2)}</div>
                  </div>

                  <div className={`price-chart ${trendUp ? 'trend-up' : 'trend-down'}`}>
                    <div className="chart-caption">
                      <span>
                        1-month market trend
                        {history?.source === 'simulated'
                          ? ' · simulated'
                          : history?.source === 'live-demo'
                            ? ' · live demo'
                            : ''}
                      </span>
                      <div className="trend-chart-controls">
                        {history?.status === 'ready' && (
                          <strong>
                            <span aria-hidden="true">{trendUp ? '↗' : '↘'}</span>
                            {trendUp ? '+' : ''}{trendPercent.toFixed(2)}%
                          </strong>
                        )}
                        <button
                          type="button"
                          className={`pnl-legend-button points-legend trend-points-toggle ${showPoints ? 'selected' : ''}`}
                          aria-pressed={showPoints}
                          aria-label={`${stock.symbol} historical points ${showPoints ? 'on' : 'off'}`}
                          onClick={() =>
                            setShowMarketPoints((previous) => ({
                              ...previous,
                              [stock.symbol]: !showPoints,
                            }))
                          }
                        >
                          <span className="legend-point-swatch" aria-hidden="true" />
                          Points {showPoints ? 'On' : 'Off'}
                        </button>
                      </div>
                    </div>
                    {history?.status === 'loading' && (
                      <p className="market-history-message" role="status">Loading market history…</p>
                    )}
                    {history?.status === 'error' && (
                      <p className="market-history-message lookup-error" role="alert">
                        Market history is unavailable. Try again later.
                      </p>
                    )}
                    {history?.status === 'ready' && (
                      <>
                        <div
                          className="trend-chart-frame"
                          data-market-symbol={stock.symbol}
                          ref={(element) => {
                            marketHistoryChartRefs.current[stock.symbol] = element;
                          }}
                          onScroll={(event) => {
                            const chart = event.currentTarget;
                            const scrollLeft = Math.round(chart.scrollLeft);
                            setMarketChartScrollLeft((previous) =>
                              previous[stock.symbol] === scrollLeft
                                ? previous
                                : { ...previous, [stock.symbol]: scrollLeft }
                            );
                            marketHistoryFollowLatest.current[stock.symbol] =
                              chart.scrollWidth - chart.clientWidth - chart.scrollLeft <= 24;
                          }}
                          onPointerMove={(event) => {
                            const bounds = event.currentTarget.getBoundingClientRect();
                            const pointerX = event.clientX - bounds.left + event.currentTarget.scrollLeft;
                            const index = Math.round(
                              (pointerX - chartInset) / pointSpacing
                            );
                            const nextIndex = Math.max(
                              0,
                              Math.min(historyPoints.length - 1, index)
                            );
                            setHoveredMarketHistory((previous) => ({
                              ...previous,
                              [stock.symbol]: nextIndex,
                            }));
                          }}
                          onPointerLeave={() => {
                            setHoveredMarketHistory((previous) => {
                              const next = { ...previous };
                              delete next[stock.symbol];
                              return next;
                            });
                          }}
                        >
                          <div className="trend-chart-content" style={{ width: chartWidth }}>
                          <svg
                            className="trend-chart"
                            width={chartWidth}
                            style={{ width: `${chartWidth}px` }}
                            viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                            preserveAspectRatio="none"
                            role="img"
                            aria-label={`${stock.symbol} one-month market price history, ${trendUp ? 'up' : 'down'} ${Math.abs(trendPercent).toFixed(2)} percent`}
                          >
                            <defs>
                              <linearGradient id={profitGradientId} x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="#15ff91" stopOpacity="0.28" />
                                <stop offset="100%" stopColor="#15ff91" stopOpacity="0.015" />
                              </linearGradient>
                              <linearGradient id={lossGradientId} x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="#ff365f" stopOpacity="0.015" />
                                <stop offset="100%" stopColor="#ff365f" stopOpacity="0.27" />
                              </linearGradient>
                              <clipPath id={profitClipId}>
                                <rect x="0" y="0" width={chartWidth} height={baselineY} />
                              </clipPath>
                              <clipPath id={lossClipId}>
                                <rect
                                  x="0"
                                  y={baselineY}
                                  width={chartWidth}
                                  height={chartHeight - baselineY}
                                />
                              </clipPath>
                            </defs>
                            {[0.25, 0.5, 0.75].map((ratio) => {
                              const y = ratio * chartHeight;
                              return (
                                <line
                                  className="pnl-gridline"
                                  key={ratio}
                                  x1="0"
                                  x2={chartWidth}
                                  y1={y}
                                  y2={y}
                                />
                              );
                            })}
                            <line
                              className="pnl-zero-gridline"
                              x1="0"
                              x2={chartWidth}
                              y1={baselineY}
                              y2={baselineY}
                            />
                            <g clipPath={`url(#${profitClipId})`}>
                              <path className="pnl-area" d={chartArea} fill={`url(#${profitGradientId})`} />
                              <polyline className="pnl-line pnl-profit-line" points={chartLine} />
                            </g>
                            <g clipPath={`url(#${lossClipId})`}>
                              <path className="pnl-area" d={chartArea} fill={`url(#${lossGradientId})`} />
                              <polyline className="pnl-line pnl-loss-line" points={chartLine} />
                            </g>
                            {showPoints && historyPoints.map((point, index) => (
                              <circle
                                className={`pnl-point ${point.price < firstPrice ? 'pnl-loss-point' : 'pnl-profit-point'}`}
                                key={`${point.time}-${index}`}
                                cx={getMarketHistoryX(index)}
                                cy={getMarketHistoryY(point.price)}
                                r={index === historyPoints.length - 1 ? '4.5' : '3.2'}
                              >
                                <title>
                                  {new Date(point.time * 1000).toLocaleString('en-IN')} · ₹{point.price.toFixed(2)}
                                </title>
                              </circle>
                            ))}
                            {hoveredHistoryPoint && (
                              <>
                                <line
                                  className="pnl-hover-line"
                                  x1={getMarketHistoryX(hoveredHistoryIndex)}
                                  x2={getMarketHistoryX(hoveredHistoryIndex)}
                                  y1="0"
                                  y2={chartHeight}
                                />
                                {showPoints && (
                                  <circle
                                    className={`pnl-hover-point ${hoveredHistoryPoint.price < firstPrice ? 'pnl-loss-point' : 'pnl-profit-point'}`}
                                    cx={getMarketHistoryX(hoveredHistoryIndex)}
                                    cy={getMarketHistoryY(hoveredHistoryPoint.price)}
                                    r="6"
                                  />
                                )}
                              </>
                            )}
                          </svg>
                          {hoveredHistoryPoint && (
                            <div
                              className="pnl-chart-tooltip market-history-tooltip"
                              style={{
                                left: Math.max(
                                  8,
                                  Math.min(getMarketHistoryX(hoveredHistoryIndex) - 80, chartWidth - 168)
                                ),
                              }}
                              aria-live="polite"
                            >
                              <time>
                                {new Date(hoveredHistoryPoint.time * 1000).toLocaleString('en-IN', {
                                  dateStyle: 'medium',
                                  timeStyle: 'short',
                                })}
                              </time>
                              <strong className={getPnlValueClass(hoveredHistoryPoint.price - firstPrice)}>
                                ₹{hoveredHistoryPoint.price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                              </strong>
                              <span>
                                {((hoveredHistoryPoint.price - firstPrice) / firstPrice * 100).toFixed(2)}% vs period open
                              </span>
                            </div>
                          )}
                            <div className="trend-chart-axis" style={{ width: chartWidth }}>
                            {marketDateTicks.map((tick) => (
                              <span
                                key={tick.index}
                                className={tick.index === 0 ? 'first-tick' : tick.index === historyPoints.length - 1 ? 'last-tick' : ''}
                                style={{ left: getMarketHistoryX(tick.index) }}
                              >
                                {tick.label}
                              </span>
                            ))}
                            </div>
                          </div>
                        </div>
                        {history?.error && (
                          <p className="market-history-refresh-error" role="status">
                            {history.source === 'simulated'
                              ? 'Market feed unavailable; showing a simulated trend.'
                              : 'Market refresh unavailable; showing previously loaded data.'}
                          </p>
                        )}
                      </>
                    )}
                  </div>

                  {activePage === 'trading' && <div className="quantity-area">
                    <div className="quantity-control">
                      <button
                        type="button"
                        aria-label={`Decrease ${stock.symbol} quantity`}
                        onClick={() =>
                          setQuantities({
                            ...quantities,
                            [stock.symbol]: Math.max(1, qty - 1),
                          })
                        }
                        className="quantity-button quantity-decrease"
                      >
                        −
                      </button>

                      <div className="quantity-box">
                        <span className="quantity-value">{qty}</span>
                        <span className="quantity-unit">shares</span>
                      </div>

                      <button
                        type="button"
                        aria-label={`Increase ${stock.symbol} quantity`}
                        onClick={() =>
                          setQuantities({
                            ...quantities,
                            [stock.symbol]: qty + 1,
                          })
                        }
                        className="quantity-button quantity-increase"
                      >
                        +
                      </button>
                    </div>

                    <div className="minimum-note">Minimum order: 1 share</div>
                    <div className="estimated-total">Estimated total <strong>₹{(currentPrice * qty).toFixed(2)}</strong></div>
                  </div>}

                  {activePage === 'trading' && <div className="trade-actions">
                    <button
                      type="button"
                      className="trade-button buy-button"
                      disabled={!Number.isFinite(currentPrice) || currentPrice <= 0}
                      onClick={() => openTradeOrder('BUY', tradeStock, qty)}
                    >
                      <span aria-hidden="true">↗</span>
                      Buy
                    </button>

                    <button
                      type="button"
                      className="trade-button sell-button"
                      disabled={!Number.isFinite(currentPrice) || currentPrice <= 0 || holdingQuantity < qty}
                      onClick={() => openTradeOrder('SELL', tradeStock, qty)}
                    >
                      <span aria-hidden="true">↘</span>
                      Sell
                    </button>
                  </div>}
                </article>
              );
            })}
            {filteredStocks.length === 0 && normalizedSearch.length === 1 && (
              <div className="empty-state">No watchlist shares match “{normalizedSearch}”. Enter at least 2 characters to search the full NSE/BSE market.</div>
            )}
            {filteredStocks.length === 0 && normalizedSearch.length === 0 && (
              <div className="empty-state">Your watchlist is empty. Search NSE/BSE shares above and tap the star to add one.</div>
            )}
          </section>
          )}

          {(activePage === 'portfolio' || activePage === 'orders') && (
          <aside className="portfolio-section">
            {activePage === 'portfolio' && (
            <section className="side-panel">
              <div className="section-heading compact-heading">
                <div>
                  <p className="eyebrow">YOUR POSITIONS</p>
                  <h2>Holdings</h2>
                </div>
                <span className="panel-icon holdings-icon" aria-hidden="true">▦</span>
              </div>

              {portfolioPositions.map((position) => {
                const holding = holdings[position.symbol];
                const currentPrice = position.currentValue / holding.qty;
                return (
                  <article key={position.symbol} className="portfolio-holding-card">
                    <div className="holding-row">
                      <span className="holding-symbol">{position.symbol.replace(/\.(NS|BO)$/i, '')}</span>
                      <strong>{holding.qty} shares</strong>
                    </div>
                    <div className="holding-details-grid">
                      <span>Avg. buy <strong>₹{holding.avgPrice.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong></span>
                      <span>Current <strong>₹{currentPrice.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong></span>
                    </div>
                    <div className={`holding-pnl analytics-${getPnlTone(position.pnl)}`}>
                      {position.pnl > 0 ? '+' : ''}₹{position.pnl.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </div>
                  </article>
                );
              })}
              {Object.keys(holdings).length === 0 && <p className="empty-panel">Your holdings will appear here.</p>}
            </section>
            )}

            {activePage === 'orders' && (
            <section className="side-panel">
              <div className="section-heading compact-heading">
                <div>
                  <p className="eyebrow">ORDER HISTORY</p>
                  <h2>Completed &amp; pending</h2>
                </div>
                <span className="panel-icon orders-icon" aria-hidden="true">↗</span>
              </div>

              <div className="order-status-filters" role="group" aria-label="Filter orders by status">
                {[
                  ['ALL', 'All'],
                  ['COMPLETED', 'Completed'],
                  ['PENDING', 'Pending'],
                ].map(([filter, label]) => (
                  <button
                    key={filter}
                    type="button"
                    className={orderFilter === filter ? 'active' : ''}
                    aria-pressed={orderFilter === filter}
                    onClick={() => setOrderFilter(filter)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {ordersError && <p className="order-error" role="alert">{ordersError}</p>}
              {localTradeStorage && (
                <p className="empty-panel" role="status">
                  Server trade storage is not configured. Trades are saved in this browser only and will not sync across devices.
                </p>
              )}
              {showPendingOrders && pendingOrders.length > 0 && (
                <div className="pending-orders">
                  <p className="pending-orders-title">Pending orders</p>
                  {pendingOrders.map((pendingOrder) => (
                    <div key={pendingOrder.id} className="pending-order-row">
                      <div>
                        <strong className={pendingOrder.side === 'BUY' ? 'order-buy' : 'order-sell'}>
                          {pendingOrder.side} {pendingOrder.stock.symbol.replace(/\.(NS|BO)$/i, '')}
                        </strong>
                        <span>{pendingOrder.qty} shares · {pendingOrder.orderType === 'SL' ? 'Stop-Loss' : 'Limit'} @ ₹{(pendingOrder.limitPrice || pendingOrder.triggerPrice).toFixed(2)}</span>
                        <small>{new Date(pendingOrder.createdAt).toLocaleString('en-IN')}</small>
                      </div>
                      <button
                        type="button"
                        aria-label={`Cancel pending ${pendingOrder.side} order for ${pendingOrder.stock.symbol}`}
                        onClick={() => setPendingOrders((previous) => {
                          const updated = previous.filter((item) => item.id !== pendingOrder.id);
                          localStorage.setItem(getLocalPendingOrdersKey(user), JSON.stringify(updated));
                          return updated;
                        })}
                      >
                        Cancel
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {visibleOrders.map((o) => (
                <div key={o.id} className="order-row">
                  <span className={`order-side ${o.side === 'BUY' ? 'order-buy' : 'order-sell'}`}>{o.side}</span>
                  <div className="order-history-details">
                    <strong>{o.symbol.replace(/\.(NS|BO)$/i, '')} · {o.qty} shares</strong>
                    <span>{o.orderType || 'Market'} · ₹{Number(o.price).toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                    <small>{o.time}</small>
                  </div>
                  <span className="order-total">₹{Number(o.total).toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                </div>
              ))}
              {orderFilter !== 'PENDING' && orders.length === 0 && <p className="empty-panel">Your completed orders will appear here.</p>}
              {orderFilter === 'PENDING' && pendingOrders.length === 0 && <p className="empty-panel">There are no pending orders.</p>}
            </section>
            )}
          </aside>
          )}
        </main>
        )}
        {activePage === 'settings' && (
          <section className="settings-grid">
            <article className="settings-card">
              <p className="eyebrow">PROFILE</p>
              <h3>Demo account</h3>
              <div className="settings-profile-row">
                <span className="settings-avatar">{String(user).slice(0, 1).toUpperCase()}</span>
                <div>
                  <strong>{user}</strong>
                  <span>Virtual paper-trading profile</span>
                </div>
              </div>
              <p className="settings-note">Your virtual wallet, trades, holdings, and watchlist are saved in this browser’s LocalStorage for this profile.</p>
            </article>
            <article className="settings-card settings-danger-zone">
              <p className="eyebrow">VIRTUAL PORTFOLIO</p>
              <h3>Reset demo data</h3>
              <p>Restore the wallet to ₹1,00,000 and clear holdings, orders, deposits, and pending orders. Your watchlist stays saved.</p>
              <button
                type="button"
                className="reset-portfolio-button"
                onClick={() => setResetConfirmOpen(true)}
              >
                Reset Virtual Portfolio
              </button>
            </article>
            <article className="settings-card settings-disclaimer-card">
              <p className="eyebrow">EDUCATIONAL USE ONLY</p>
              <h3>Important disclaimer</h3>
              <p>TradeNexus India is a simulated paper trading platform for educational purposes only. Prices, orders, and portfolio results are simulated and may not reflect real market execution.</p>
              <p>This app is not a SEBI-registered broker and does not provide investment advice or real trading services.</p>
            </article>
          </section>
        )}
        </PageComponent>

        <footer className="dashboard-footer">
          <span>Developed by</span>
          <strong>Himanshu kumar</strong>
        </footer>

        {apkModalOpen && (
          <div
            className="order-dialog-backdrop apk-modal-backdrop"
            onClick={(event) => {
              if (event.target === event.currentTarget) setApkModalOpen(false);
            }}
          >
            <section
              className="apk-download-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="apk-modal-title"
              aria-describedby="apk-modal-description"
            >
              <button
                className="apk-modal-close"
                type="button"
                aria-label="Close download dialog"
                onClick={() => setApkModalOpen(false)}
              >
                ×
              </button>
              <span className="apk-modal-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24">
                  <path d="M12 3v11m0 0 4-4m-4 4-4-4M5 16v3h14v-3" />
                </svg>
              </span>
              <p className="apk-modal-eyebrow">TRADE NEXUS • ANDROID</p>
              <h2 id="apk-modal-title">Take your trading dashboard with you</h2>
              <p id="apk-modal-description">
                Download the Android app to keep TradeNexus close wherever you go.
              </p>
              <a
                className="apk-download-button"
                href="/TradeNexus-India.apk"
                download="TradeNexus-India.apk"
              >
                Download Android app
              </a>
            </section>
          </div>
        )}

        {resetConfirmOpen && (
          <div className="order-dialog-backdrop">
            <section className="order-dialog reset-dialog" role="dialog" aria-modal="true" aria-labelledby="reset-dialog-title">
              <p className="eyebrow">PORTFOLIO RESET</p>
              <h2 id="reset-dialog-title">Reset your virtual portfolio?</h2>
              <p className="reset-dialog-copy">
                This will restore your wallet to ₹1,00,000 and clear all holdings, pending orders, deposits, and trade history.
              </p>
              <div className="dialog-actions">
                <button
                  type="button"
                  className="dialog-button cancel-order-button"
                  onClick={() => setResetConfirmOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="dialog-button reset-confirm-button"
                  onClick={resetVirtualPortfolio}
                >
                  Reset Portfolio
                </button>
              </div>
            </section>
          </div>
        )}

        {depositOpen && (
          <div className="order-dialog-backdrop">
            <section className="order-dialog funds-dialog" role="dialog" aria-modal="true" aria-labelledby="funds-dialog-title">
              <p className="eyebrow">WALLET</p>
              <h2 id="funds-dialog-title">Add funds</h2>
              <p className="funds-description">Add money to your paper-trading balance. This uses a simulated payment and does not charge you.</p>
              <form onSubmit={handleDeposit}>
                <label className="funds-amount-label" htmlFor="deposit-amount">Deposit amount (₹)</label>
                <input
                  id="deposit-amount"
                  className="funds-amount-input"
                  type="number"
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  placeholder="Enter amount"
                  value={depositAmount}
                  onChange={(event) => setDepositAmount(event.target.value)}
                  disabled={depositSubmitting}
                  required
                />
                {depositError && <p className="deposit-error" role="alert">{depositError}</p>}
                <div className="dialog-actions">
                  <button
                    type="button"
                    className="dialog-button cancel-order-button"
                    onClick={() => {
                      setDepositOpen(false);
                      setDepositAmount('');
                      setDepositError(null);
                    }}
                    disabled={depositSubmitting}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="dialog-button confirm-order-button"
                    disabled={depositSubmitting || !Number.isFinite(Number(depositAmount)) || Number(depositAmount) <= 0}
                  >
                    {depositSubmitting ? 'Processing…' : 'Proceed'}
                  </button>
                </div>
              </form>
            </section>
          </div>
        )}

        {modal && (
          <div className="order-dialog-backdrop">
            <div className="order-dialog" role="dialog" aria-modal="true" aria-labelledby="order-dialog-title">
              <p className="eyebrow">REVIEW TRADE</p>
              <h2 id="order-dialog-title">Confirm {modal.side === 'BUY' ? 'Buy' : 'Sell'} Order</h2>

              <div className="order-type-tabs" role="tablist" aria-label="Order type">
                {[
                  ['MARKET', 'Market'],
                  ['LIMIT', 'Limit'],
                  ['SL', 'Stop-Loss'],
                ].map(([orderType, label]) => (
                  <button
                    key={orderType}
                    type="button"
                    role="tab"
                    aria-selected={modal.orderType === orderType}
                    className={modal.orderType === orderType ? 'active' : ''}
                    onClick={() => setModal((previous) => ({ ...previous, orderType, limitPrice: previous.limitPrice || previous.stock.price.toFixed(2), triggerPrice: previous.triggerPrice || previous.stock.price.toFixed(2) }))}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {modal.orderType === 'LIMIT' && (
                <label className="order-price-field">
                  <span>Limit price</span>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={modal.limitPrice}
                    onChange={(event) => setModal((previous) => ({ ...previous, limitPrice: event.target.value }))}
                  />
                </label>
              )}

              {modal.orderType === 'SL' && (
                <label className="order-price-field">
                  <span>SL trigger price</span>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={modal.triggerPrice}
                    onChange={(event) => setModal((previous) => ({ ...previous, triggerPrice: event.target.value }))}
                  />
                </label>
              )}

              {(() => {
                const orderPrice = modal.orderType === 'LIMIT'
                  ? Number(modal.limitPrice)
                  : modal.orderType === 'SL'
                    ? Number(modal.triggerPrice)
                    : modal.stock.price;
                const tradeValue = (Number.isFinite(orderPrice) ? orderPrice : modal.stock.price) * modal.qty;
                const charges = calculateTradeCharges(modal.side, tradeValue);
                return (
              <div className="order-summary">
                <div><span>Side</span><strong className={modal.side === 'BUY' ? 'summary-buy' : 'summary-sell'}>{modal.side}</strong></div>
                <div><span>Stock</span><strong>{modal.stock.symbol}</strong></div>
                <div><span>Company</span><strong>{modal.stock.company}</strong></div>
                <div><span>Quantity</span><strong>{modal.qty} shares</strong></div>
                <div>
                  <span>{modal.side === 'BUY' ? 'Available wallet balance' : 'Available holdings'}</span>
                  <strong>
                    {modal.side === 'BUY'
                      ? `₹${cash.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
                      : `${getAvailableSellQuantity(modal.stock.symbol)} shares`}
                  </strong>
                </div>
                <div><span>Execution price</span><strong>₹{(Number.isFinite(orderPrice) ? orderPrice : modal.stock.price).toFixed(2)}</strong></div>
                <div><span>Brokerage</span><strong>₹{charges.brokerage.toFixed(2)}</strong></div>
                <div><span>STT</span><strong>₹{charges.stt.toFixed(2)}</strong></div>
                <div><span>GST</span><strong>₹{charges.gst.toFixed(2)}</strong></div>
                <div><span>Stamp Duty</span><strong>₹{charges.stampDuty.toFixed(2)}</strong></div>
                <div><span>Total charges</span><strong>₹{charges.totalCharges.toFixed(2)}</strong></div>
                <div className="summary-total">
                  <span>{modal.side === 'BUY' ? 'Total debit' : 'Net credit'}</span>
                  <strong>₹{(modal.side === 'BUY'
                    ? tradeValue + charges.totalCharges
                    : tradeValue - charges.totalCharges
                  ).toFixed(2)}</strong>
                </div>
              </div>
                );
              })()}

              {tradeError && <p className="order-error" role="alert">{tradeError}</p>}

              <div className="dialog-actions">
                <button className="dialog-button cancel-order-button" onClick={() => setModal(null)} disabled={tradeSubmitting}>
                  Cancel
                </button>

                <button className="dialog-button confirm-order-button" onClick={confirmOrder} disabled={tradeSubmitting}>
                  {tradeSubmitting ? 'Saving…' : `Confirm ${modal.side === 'BUY' ? 'Buy' : 'Sell'}`}
                </button>
              </div>
            </div>
          </div>
        )}

        {success && (
          <div className="order-dialog-backdrop">
            <div className="success-dialog" role="dialog" aria-modal="true" aria-labelledby="success-dialog-title">
              <div className="success-check" aria-hidden="true">✓</div>

              <p className="eyebrow success-eyebrow">{success.pending ? 'ORDER PLACED' : 'TRADE COMPLETE'}</p>
              <h2 id="success-dialog-title">{success.pending ? 'Pending Order Created' : 'Order Successful'}</h2>

              <p className="success-details">
                {success.side} {success.symbol || success.stock?.symbol} <span>·</span> {success.qty} shares
                {success.pending && <><span> · </span>{success.orderType === 'SL' ? 'Stop-Loss' : 'Limit'} trigger</>}
              </p>
              {success.pending
                ? <p className="success-total">Trigger ₹{(success.limitPrice || success.triggerPrice).toFixed(2)}</p>
                : <p className="success-total">₹{success.total.toFixed(2)}{Number.isFinite(success.charges) ? ` · Charges ₹${success.charges.toFixed(2)}` : ''}</p>}
              {success.simulated && (
                <p className="success-details">{success.priceSource || 'Simulated paper-trading price'}</p>
              )}

              <button className="success-done-button" onClick={() => setSuccess(null)}>
                Done
              </button>
            </div>
          </div>
        )}
      </div>
        <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
          {APP_PAGES.map((page) => (
            <NavLink
              key={page.id}
              to={page.path}
              className={({ isActive }) => `mobile-nav-link ${isActive ? 'active' : ''}`}
              aria-label={page.label}
            >
              <span aria-hidden="true">{page.icon}</span>
              <small>{page.label}</small>
            </NavLink>
          ))}
        </nav>
        </div>
      </div>
    </div>
  );
}
