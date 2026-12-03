import React from 'react';
import PageFrame from '../components/PageFrame';

export default function PortfolioPage({ children }) {
  return (
    <PageFrame
      eyebrow="YOUR POSITIONS"
      title="Portfolio"
      description="Review holdings, performance, and allocation."
    >
      {children}
    </PageFrame>
  );
}
