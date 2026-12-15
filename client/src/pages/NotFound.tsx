import { Link } from 'react-router-dom';

import { Card } from '../components/ui';

export function NotFoundPage() {
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <Card className="w-full max-w-md">
        <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-sunken text-ink-subtle" aria-hidden="true">
            <svg className="h-5 w-5" viewBox="0 0 20 20" fill="none">
              <circle cx="9" cy="9" r="5.5" stroke="currentColor" strokeWidth="1.5" />
              <path d="m13.5 13.5 3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </div>
          <div className="max-w-md space-y-1">
            <h1 className="text-lg">Page not found</h1>
            <p className="text-sm text-ink-muted">
              That address does not match anything in SiteSentinel. Check the link, or go back to the dashboard.
            </p>
          </div>
          <Link to="/" className="btn btn-primary">
            Go to SiteSentinel
          </Link>
        </div>
      </Card>
    </div>
  );
}
