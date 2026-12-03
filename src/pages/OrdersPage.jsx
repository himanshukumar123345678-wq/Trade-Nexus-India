import React from 'react';
import PageFrame from '../components/PageFrame';

export default function OrdersPage({ children }) {
  return (
    <PageFrame
      eyebrow="ACTIVITY"
      title="Orders & Trade History"
      description="Track completed trades and manage pending orders."
    >
      {children}
    </PageFrame>
  );
}
