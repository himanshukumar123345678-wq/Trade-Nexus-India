import React from 'react';
import PageFrame from '../components/PageFrame';

export default function DashboardPage({ children }) {
  return (
    <PageFrame
      eyebrow="MARKET OVERVIEW"
      title="Dashboard"
      description="Your virtual portfolio and the market at a glance."
    >
      {children}
    </PageFrame>
  );
}
