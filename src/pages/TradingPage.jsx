import React from 'react';
import PageFrame from '../components/PageFrame';

export default function TradingPage({ children }) {
  return (
    <PageFrame
      eyebrow="PAPER TRADING"
      title="Trading"
      description="Search NSE/BSE shares and place simulated market, limit, or stop-loss orders."
    >
      {children}
    </PageFrame>
  );
}
