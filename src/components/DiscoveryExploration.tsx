import { useState, useEffect } from 'react';
import { AlertCircle, Loader } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { discoverProducts, getUniqueProductModels, DiscoveryCandidate } from '@/lib/discoveryEngine';
import { resolveCandidatesForDisplay } from '@/lib/discoveryResolverGate';
import { getExplorationMessage } from '@/lib/genericQueryDetector';
import { trackExplorationView, trackDiscoveryError } from '@/lib/analyticsTracker';

interface DiscoveryExplorationProps {
  query: string;
  brand: string;
  onModelSelect: (model: DiscoveryCandidate) => void;
  isLoading?: boolean;
}

/**
 * ÉTAPE 1 — EXPLORATION
 *
 * Displays a non-committal browsing experience for generic queries
 * - No prices
 * - No alerts
 * - No delivery promises
 * - Simple card selection
 */
export function DiscoveryExploration({
  query,
  brand,
  onModelSelect,
  isLoading = false,
}: DiscoveryExplorationProps) {
  const [candidates, setCandidates] = useState<DiscoveryCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [message, subtext] = getExplorationMessage(brand);

  useEffect(() => {
    const loadCandidates = async () => {
      try {
        setLoading(true);
        setError(null);
        setCandidates([]);

        const result = await discoverProducts(query);

        if (result.candidates.length === 0) {
          setError('No models found for this search. Try a different query.');
          trackDiscoveryError(query, 'No candidates found');
        } else {
          // Get unique product models (one instance per ASIN) then verify via resolver.
          const unique = getUniqueProductModels(result.candidates);
          const resolverVerified = await resolveCandidatesForDisplay(unique);

          if (resolverVerified.length === 0) {
            setError('No resolver-verified candidates available yet for this search.');
            trackDiscoveryError(query, 'No resolver-verified candidates');
          } else {
            setCandidates(resolverVerified);
          }

          // Track successful exploration view
          trackExplorationView(query, resolverVerified.length);
        }
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : 'Discovery failed';
        setError(errorMsg);
        trackDiscoveryError(query, errorMsg);
      } finally {
        setLoading(false);
      }
    };

    loadCandidates();
  }, [query]);

  return (
    <div className="space-y-8">
      {/* Header Message */}
      <div className="space-y-2">
        <h2 className="text-2xl font-bold text-foreground">{message}</h2>
        <p className="text-muted-foreground">{subtext}</p>
      </div>

      {/* Error State */}
      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {/* Loading State */}
      {loading && (
        <div className="flex flex-col items-center justify-center py-16 space-y-4">
          <Loader className="h-8 w-8 animate-spin text-primary" />
          <p className="text-muted-foreground">Discovering {brand} models across marketplaces...</p>
        </div>
      )}

      {/* Models Grid */}
      {!loading && candidates.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {candidates.map((candidate) => (
            <ModelCard
              key={candidate.asin}
              candidate={candidate}
              onSelect={onModelSelect}
            />
          ))}
        </div>
      )}

      {/* Empty State */}
      {!loading && candidates.length === 0 && !error && (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            No results found. This brand might not be available on Amazon marketplaces we track.
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}

/**
 * Individual model card for selection
 */
interface ModelCardProps {
  candidate: DiscoveryCandidate;
  onSelect: (candidate: DiscoveryCandidate) => void;
}

function ModelCard({ candidate, onSelect }: ModelCardProps) {
  return (
    <button
      onClick={() => onSelect(candidate)}
      className="group relative overflow-hidden rounded-lg border border-border bg-card p-4 text-left transition-all hover:border-primary hover:shadow-lg"
    >
      {/* Image */}
      {candidate.image_url && (
        <div className="mb-4 aspect-square overflow-hidden rounded bg-secondary">
          <img
            src={candidate.image_url}
            alt={candidate.title}
            className="h-full w-full object-cover transition-transform group-hover:scale-105"
          />
        </div>
      )}

      {/* Model Name */}
      <div className="space-y-2">
        <h3 className="font-semibold text-foreground line-clamp-2">
          {candidate.detected_model || candidate.title}
        </h3>

        {/* Attributes Badge */}
        <div className="flex flex-wrap gap-1">
          {candidate.detected_generation && (
            <div className="inline-flex items-center rounded-full border border-transparent bg-secondary text-secondary-foreground px-2.5 py-0.5 text-xs font-semibold">
              Gen {candidate.detected_generation}
            </div>
          )}
          {candidate.detected_screen_size && (
            <div className="inline-flex items-center rounded-full border border-transparent bg-secondary text-secondary-foreground px-2.5 py-0.5 text-xs font-semibold">
              {candidate.detected_screen_size}&quot;
            </div>
          )}
        </div>

        {/* Marketplaces Available */}
        <p className="text-xs text-muted-foreground">
          Model overview • Availability checked after selection
        </p>
      </div>

      {/* CTA */}
      <Button
        variant="ghost"
        className="mt-4 w-full text-primary hover:bg-primary/10"
      >
        Compare Prices
      </Button>
    </button>
  );
}
