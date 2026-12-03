import React from 'react';
import PageFrame from '../components/PageFrame';

export default function WatchlistPage({ children }) {
  return (
    <PageFrame
      eyebrow="MARKET MONITOR"
      title="Watchlist"
      description="Keep an eye on your favorite NSE/BSE shares."
    >
      {children}
    </PageFrame>
  );
}
