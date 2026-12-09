import { ArrowLeft, Compass } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/PageHeader';

export default function NotFoundPage() {
  return (
    <div className="page page-not-found">
      <PageHeader
        eyebrow="SIGNAL LOST"
        title="This route is off the map"
        description="The page you requested does not exist in the NEXORA foundation workspace."
        marker="04"
        actions={
          <Link className="button button-primary" to="/">
            <ArrowLeft size={16} aria-hidden="true" /> Return to overview
          </Link>
        }
      />
      <div className="not-found-visual" aria-hidden="true">
        <Compass size={72} strokeWidth={1} />
        <span>404</span>
      </div>
    </div>
  );
}
