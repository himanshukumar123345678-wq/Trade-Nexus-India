import React from 'react';
import PageFrame from '../components/PageFrame';

export default function SettingsPage({ children }) {
  return (
    <PageFrame
      eyebrow="PREFERENCES"
      title="Settings"
      description="Manage your demo profile and virtual portfolio."
    >
      {children}
    </PageFrame>
  );
}
