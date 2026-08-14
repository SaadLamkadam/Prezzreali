import { useEffect } from 'react';
import { Loader } from 'lucide-react';
import { getTransitionMessage } from '@/lib/genericQueryDetector';

interface DiscoveryTransitionProps {
  model: string;
  onComplete?: () => void;
  duration?: number;
}

/**
 * ÉTAPE 2 — SÉLECTION / TRANSITION
 *
 * Brief loading state when user selects a model
 * Transitions from exploration → resolver
 */
export function DiscoveryTransition({
  model,
  onComplete,
  duration = 1500,
}: DiscoveryTransitionProps) {
  const message = getTransitionMessage(model);

  useEffect(() => {
    if (onComplete) {
      const timer = setTimeout(onComplete, duration);
      return () => clearTimeout(timer);
    }
  }, [onComplete, duration]);

  return (
    <div className="min-h-screen flex flex-col items-center justify-center space-y-6 bg-gradient-to-b from-background to-secondary/20 px-4">
      {/* Spinner */}
      <Loader className="h-12 w-12 animate-spin text-primary" />

      {/* Message */}
      <div className="max-w-md space-y-4 text-center">
        <h2 className="text-2xl font-bold text-foreground">
          {message.split('\n')[0]}
        </h2>
        <p className="text-muted-foreground whitespace-pre-line">
          {message.split('\n')[1]}
        </p>
      </div>
    </div>
  );
}
