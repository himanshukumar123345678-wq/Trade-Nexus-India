import React from 'react';

export default function PageFrame({ eyebrow, title, description, children }) {
  return (
    <section className="route-page">
      <header className="route-page-heading">
        <div>
          <p className="eyebrow">{eyebrow}</p>
          <h2>{title}</h2>
          {description && <p>{description}</p>}
        </div>
      </header>
      {children}
    </section>
  );
}
