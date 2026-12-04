import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import handleAuthRequest from './server/auth.mjs';

function yahooPathRewrite(upstreamPath) {
  return (path) => {
    const requestUrl = new URL(path, 'http://localhost');
    const symbol = requestUrl.searchParams.get('symbol');
    if (symbol) {
      requestUrl.pathname = `${upstreamPath}/${encodeURIComponent(symbol)}`;
      requestUrl.searchParams.delete('symbol');
      return `${requestUrl.pathname}${requestUrl.search}`;
    }
    return requestUrl.pathname.replace(
      /^\/api\/yahoo\/(?:chart|fundamentals)/,
      upstreamPath
    ) + requestUrl.search;
  };
}

const yahooFinanceProxy = {
  '/api/yahoo/search': {
    target: 'https://query1.finance.yahoo.com',
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/api\/yahoo\/search/, '/v1/finance/search'),
  },
  '/api/yahoo/chart': {
    target: 'https://query1.finance.yahoo.com',
    changeOrigin: true,
    rewrite: yahooPathRewrite('/v8/finance/chart'),
  },
  '/api/yahoo/fundamentals': {
    target: 'https://query1.finance.yahoo.com',
    changeOrigin: true,
    rewrite: yahooPathRewrite('/ws/fundamentals-timeseries/v1/finance/timeseries'),
  },
};

function localAuthApi() {
  const respond = (request, response, next) => {
    const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
    if (url.pathname !== '/api/auth') {
      next();
      return;
    }

    const run = async () => {
      const headers = new Headers();
      Object.entries(request.headers).forEach(([name, value]) => {
        if (value !== undefined) {
          headers.set(name, Array.isArray(value) ? value.join(', ') : value);
        }
      });

      const bodyChunks = [];
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        for await (const chunk of request) bodyChunks.push(chunk);
      }

      const webRequest = new Request(url, {
        method: request.method,
        headers,
        body: bodyChunks.length ? Buffer.concat(bodyChunks) : undefined,
      });
      const result = await handleAuthRequest(webRequest);
      response.statusCode = result.status;
      result.headers.forEach((value, name) => response.setHeader(name, value));
      response.end(await result.text());
    };

    run().catch(next);
  };

  return {
    name: 'local-auth-api',
    configureServer(server) {
      server.middlewares.use(respond);
    },
    configurePreviewServer(server) {
      server.middlewares.use(respond);
    },
  };
}

function localTradeStorageFallback() {
  const respond = (request, response, next) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (pathname !== '/api/trade' && pathname !== '/api/trades') {
      next();
      return;
    }

    if (
      (pathname === '/api/trade' && request.method !== 'POST') ||
      (pathname === '/api/trades' && request.method !== 'GET')
    ) {
      response.statusCode = 405;
      response.setHeader('content-type', 'application/json; charset=utf-8');
      response.end(JSON.stringify({ error: 'Method not allowed.' }));
      return;
    }

    response.statusCode = 503;
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.end(JSON.stringify({ error: 'Trade storage is not configured.' }));
  };

  return {
    name: 'local-trade-storage-fallback',
    configureServer(server) {
      server.middlewares.use(respond);
    },
    configurePreviewServer(server) {
      server.middlewares.use(respond);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  for (const name of [
    'MYSQL_HOST',
    'MYSQL_PORT',
    'MYSQL_USER',
    'MYSQL_PASSWORD',
    'MYSQL_DATABASE',
    'MARKETSTACK_API_KEY',
  ]) {
    if (!process.env[name] && env[name]) {
      process.env[name] = env[name];
    }
  }

  return {
    plugins: [react(), localAuthApi(), localTradeStorageFallback()],
    server: {
      host: '0.0.0.0',
      port: 5173,
      strictPort: true,
      allowedHosts: ['localhost', '127.0.0.1', '0.0.0.0', '.loca.lt'],
      watch: {
        ignored: ['**/public/TradeNexus-India.apk'],
      },
      proxy: yahooFinanceProxy,
    },
    preview: {
      host: '0.0.0.0',
      port: 4173,
      strictPort: true,
      allowedHosts: ['localhost', '127.0.0.1', '0.0.0.0', '.loca.lt'],
      proxy: yahooFinanceProxy,
    },
  };
});
