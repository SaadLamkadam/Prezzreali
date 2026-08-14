import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeExperimentMetrics } from './experimentMetrics.js';

describe('computeExperimentMetrics', () => {
  it('groups exposure and conversion rates by experiment variant', () => {
    const result = computeExperimentMetrics([
      { type: 'experiment_exposure', data: { experiment: 'search_cta_copy', variant: 'control' } },
      { type: 'experiment_exposure', data: { experiment: 'search_cta_copy', variant: 'control' } },
      { type: 'experiment_conversion', data: { experiment: 'search_cta_copy', variant: 'control' } },
      { type: 'experiment_exposure', data: { experiment: 'search_cta_copy', variant: 'variant' } },
      { type: 'experiment_conversion', data: { experiment: 'search_cta_copy', variant: 'variant' } },
    ]);

    assert.deepEqual(result, [
      {
        experiment: 'search_cta_copy',
        winner: 'variant',
        variants: [
          { variant: 'control', exposures: 2, conversions: 1, conversionRate: 0.5 },
          { variant: 'variant', exposures: 1, conversions: 1, conversionRate: 1 },
        ],
      },
    ]);
  });

  it('ignores malformed experiment events', () => {
    const result = computeExperimentMetrics([
      { type: 'experiment_exposure', data: { experiment: 'search_cta_copy' } },
      { type: 'experiment_conversion', data: { variant: 'control' } },
      { type: 'discovery_search', data: { experiment: 'search_cta_copy', variant: 'control' } },
    ]);

    assert.deepEqual(result, []);
  });
});
