import { APP_NAME } from '@/lib/config';

export default function SiteFooter() {
  const year = new Date().getFullYear();
  return (
    <footer className="site-footer">
      <div className="container footer-inner">
        <p>© {year} {APP_NAME} · Skincare discovery, powered by customer reviews</p>
        <p>Product information is provided for discovery purposes only.</p>
      </div>
    </footer>
  );
}
