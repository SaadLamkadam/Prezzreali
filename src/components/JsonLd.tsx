import { useEffect } from 'react';

interface JsonLdProps {
  data: Record<string, unknown> | Array<Record<string, unknown>>;
  id?: string;
}

/**
 * Injects a JSON-LD <script> into <head>. Cleans up on unmount so
 * page-specific schemas don't leak into the next page.
 */
export function JsonLd({ data, id = 'jsonld' }: JsonLdProps) {
  useEffect(() => {
    document.getElementById(id)?.remove();
    const script = document.createElement('script');
    script.type = 'application/ld+json';
    script.id = id;
    script.text = JSON.stringify(data);
    document.head.appendChild(script);
    return () => {
      script.remove();
    };
  }, [data, id]);

  return null;
}
