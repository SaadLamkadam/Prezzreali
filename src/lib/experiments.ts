export type ExperimentKey = 'search_cta_copy';
export type ExperimentVariant = 'control' | 'variant';

export interface ExperimentAssignment {
  experiment: ExperimentKey;
  variant: ExperimentVariant;
}

interface ExperimentConfig {
  key: ExperimentKey;
  variants: readonly ExperimentVariant[];
}

const VISITOR_STORAGE_KEY = 'pr_experiment_visitor_id';
const ASSIGNMENT_PREFIX = 'pr_experiment_assignment:';

const EXPERIMENTS: Record<ExperimentKey, ExperimentConfig> = {
  search_cta_copy: {
    key: 'search_cta_copy',
    variants: ['control', 'variant'],
  },
};

function randomId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return `visitor_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

function safeStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    const probe = '__pr_storage_probe__';
    window.localStorage.setItem(probe, probe);
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return null;
  }
}

export function getExperimentVisitorId(): string {
  const storage = safeStorage();
  if (!storage) return randomId();

  const existing = storage.getItem(VISITOR_STORAGE_KEY);
  if (existing) return existing;

  const id = randomId();
  storage.setItem(VISITOR_STORAGE_KEY, id);
  return id;
}

function hashToBucket(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 10000;
}

export function getExperimentAssignment(experiment: ExperimentKey): ExperimentAssignment {
  const config = EXPERIMENTS[experiment];
  const storage = safeStorage();
  const storageKey = `${ASSIGNMENT_PREFIX}${experiment}`;
  const stored = storage?.getItem(storageKey) as ExperimentVariant | null;

  if (stored && config.variants.includes(stored)) {
    return { experiment, variant: stored };
  }

  const visitorId = getExperimentVisitorId();
  const bucket = hashToBucket(`${visitorId}:${experiment}`);
  const variantIndex = Math.floor((bucket / 10000) * config.variants.length);
  const variant = config.variants[Math.min(variantIndex, config.variants.length - 1)];

  storage?.setItem(storageKey, variant);
  return { experiment, variant };
}

