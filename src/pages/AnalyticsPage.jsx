import React from 'react';
import PageFrame from '../components/PageFrame';

export default function AnalyticsPage({ children }) {
  return (
    <PageFrame
      eyebrow="PERFORMANCE"
      title="Analytics"
      description="Explore portfolio returns, win rate, and allocation."
    >
      {children}
    </PageFrame>
  );
}
