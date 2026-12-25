// Kırıntı yolu: sayfanın üstünde görünür ve schema.org Microdata taşır (satır içi betik gerektirmez, CSP'ye izin eklenmez).
import type { ReactNode } from 'react';

export function Crumbs({ trail }: { trail: readonly { name: string; href?: string }[] }): ReactNode {
  return (
    <nav aria-label="Konum" className="st-small">
      <ol className="st-crumbs" itemScope itemType="https://schema.org/BreadcrumbList">
        {trail.map((c, i) => (
          <li key={c.name} itemProp="itemListElement" itemScope itemType="https://schema.org/ListItem">
            {c.href ? <a href={c.href} itemProp="item"><span itemProp="name">{c.name}</span></a> : <span itemProp="name" aria-current="page">{c.name}</span>}
            <meta itemProp="position" content={String(i + 1)} />
          </li>
        ))}
      </ol>
    </nav>
  );
}
