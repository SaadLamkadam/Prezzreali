import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getExperimentAssignment, getExperimentVisitorId } from './experiments';

describe('experiments', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('crypto', { randomUUID: () => 'visitor-fixed' });
  });

  it('creates and reuses a stable visitor id', () => {
    expect(getExperimentVisitorId()).toBe('visitor-fixed');
    expect(getExperimentVisitorId()).toBe('visitor-fixed');
  });

  it('persists the assignment for the same experiment', () => {
    const first = getExperimentAssignment('search_cta_copy');
    const second = getExperimentAssignment('search_cta_copy');

    expect(second).toEqual(first);
    expect(localStorage.getItem('pr_experiment_assignment:search_cta_copy')).toBe(first.variant);
  });

  it('honours an existing valid assignment', () => {
    localStorage.setItem('pr_experiment_assignment:search_cta_copy', 'variant');

    expect(getExperimentAssignment('search_cta_copy')).toEqual({
      experiment: 'search_cta_copy',
      variant: 'variant',
    });
  });
});

