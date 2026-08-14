function emptyVariant() {
  return {
    exposures: 0,
    conversions: 0,
    conversionRate: 0,
  };
}

/**
 * Aggregate analytics_events into per-experiment conversion metrics.
 *
 * Expected event shapes:
 *   experiment_exposure   data: { experiment, variant }
 *   experiment_conversion data: { experiment, variant, goal }
 */
export function computeExperimentMetrics(events = []) {
  const byExperiment = new Map();

  for (const event of events) {
    if (event?.type !== 'experiment_exposure' && event?.type !== 'experiment_conversion') {
      continue;
    }
    const data = event?.data || {};
    const experiment = typeof data.experiment === 'string' ? data.experiment : null;
    const variant = typeof data.variant === 'string' ? data.variant : null;
    if (!experiment || !variant) continue;

    if (!byExperiment.has(experiment)) {
      byExperiment.set(experiment, new Map());
    }
    const variants = byExperiment.get(experiment);
    if (!variants.has(variant)) variants.set(variant, emptyVariant());
    const row = variants.get(variant);

    if (event.type === 'experiment_exposure') {
      row.exposures += 1;
    } else if (event.type === 'experiment_conversion') {
      row.conversions += 1;
    }
  }

  return Array.from(byExperiment.entries()).map(([experiment, variants]) => {
    const variantRows = Array.from(variants.entries()).map(([variant, row]) => ({
      variant,
      exposures: row.exposures,
      conversions: row.conversions,
      conversionRate: row.exposures > 0 ? row.conversions / row.exposures : 0,
    }));

    const winner = variantRows
      .filter((row) => row.exposures > 0)
      .sort((a, b) => b.conversionRate - a.conversionRate)[0]?.variant || null;

    return {
      experiment,
      variants: variantRows.sort((a, b) => a.variant.localeCompare(b.variant)),
      winner,
    };
  }).sort((a, b) => a.experiment.localeCompare(b.experiment));
}
