export const AGENT_TRIAL_DURATION_DAYS = 15;

export enum AgentTrialStatus {
  ACTIVE = 'ACTIVE',
  EXPIRED = 'EXPIRED',
}

export enum AgentFeatureKey {
  PROPERTY_CREATE = 'PROPERTY_CREATE',
  PROPERTY_UPDATE = 'PROPERTY_UPDATE',
  PROPERTY_BOOST = 'PROPERTY_BOOST',
  PROPERTY_TOP_LISTING = 'PROPERTY_TOP_LISTING',
  AD_CREATE = 'AD_CREATE',
  AD_UPDATE = 'AD_UPDATE',
  AD_BOOST = 'AD_BOOST',
  AD_TOP_LISTING = 'AD_TOP_LISTING',
  AD_AI_IMAGE_GENERATION = 'AD_AI_IMAGE_GENERATION',
  AGENT_COMPANY_PROFILE = 'AGENT_COMPANY_PROFILE',
  AGENT_ENQUIRIES = 'AGENT_ENQUIRIES',
  AGENT_DASHBOARD = 'AGENT_DASHBOARD',
}

export interface AgentFeatureConfigItem {
  key: AgentFeatureKey;
  label: string;
  restrictedAfterTrial: boolean;
}

export const AGENT_FEATURE_ACCESS_CONFIG: Record<
  AgentFeatureKey,
  AgentFeatureConfigItem
> = {
  [AgentFeatureKey.PROPERTY_CREATE]: {
    key: AgentFeatureKey.PROPERTY_CREATE,
    label: 'Create Property Listing',
    restrictedAfterTrial: false,
  },
  [AgentFeatureKey.PROPERTY_UPDATE]: {
    key: AgentFeatureKey.PROPERTY_UPDATE,
    label: 'Update Property Listing',
    restrictedAfterTrial: false,
  },
  [AgentFeatureKey.PROPERTY_BOOST]: {
    key: AgentFeatureKey.PROPERTY_BOOST,
    label: 'Boost Property Listing',
    restrictedAfterTrial: true,
  },
  [AgentFeatureKey.PROPERTY_TOP_LISTING]: {
    key: AgentFeatureKey.PROPERTY_TOP_LISTING,
    label: 'Top Property Listing',
    restrictedAfterTrial: true,
  },
  [AgentFeatureKey.AD_CREATE]: {
    key: AgentFeatureKey.AD_CREATE,
    label: 'Create Advertisement',
    restrictedAfterTrial: false,
  },
  [AgentFeatureKey.AD_UPDATE]: {
    key: AgentFeatureKey.AD_UPDATE,
    label: 'Update Advertisement',
    restrictedAfterTrial: false,
  },
  [AgentFeatureKey.AD_BOOST]: {
    key: AgentFeatureKey.AD_BOOST,
    label: 'Boost Advertisement',
    restrictedAfterTrial: true,
  },
  [AgentFeatureKey.AD_TOP_LISTING]: {
    key: AgentFeatureKey.AD_TOP_LISTING,
    label: 'Top Advertisement Listing',
    restrictedAfterTrial: true,
  },
  [AgentFeatureKey.AD_AI_IMAGE_GENERATION]: {
    key: AgentFeatureKey.AD_AI_IMAGE_GENERATION,
    label: 'AI Advertisement Image Generation',
    restrictedAfterTrial: true,
  },
  [AgentFeatureKey.AGENT_COMPANY_PROFILE]: {
    key: AgentFeatureKey.AGENT_COMPANY_PROFILE,
    label: 'Agent Company Profile',
    restrictedAfterTrial: false,
  },
  [AgentFeatureKey.AGENT_ENQUIRIES]: {
    key: AgentFeatureKey.AGENT_ENQUIRIES,
    label: 'Agent Enquiries',
    restrictedAfterTrial: false,
  },
  [AgentFeatureKey.AGENT_DASHBOARD]: {
    key: AgentFeatureKey.AGENT_DASHBOARD,
    label: 'Agent Dashboard',
    restrictedAfterTrial: false,
  },
};

export function getRestrictedAgentFeatureKeys(
  envOverride = process.env.AGENT_RESTRICTED_FEATURES,
): AgentFeatureKey[] {
  if (envOverride && envOverride.trim().length > 0) {
    const validKeys = new Set(Object.values(AgentFeatureKey));
    return envOverride
      .split(',')
      .map((k) => k.trim() as AgentFeatureKey)
      .filter((k) => validKeys.has(k));
  }

  return Object.values(AGENT_FEATURE_ACCESS_CONFIG)
    .filter((item) => item.restrictedAfterTrial)
    .map((item) => item.key);
}

export function isAgentFeatureRestrictedAfterTrial(
  feature: AgentFeatureKey,
  envOverride = process.env.AGENT_RESTRICTED_FEATURES,
): boolean {
  return getRestrictedAgentFeatureKeys(envOverride).includes(feature);
}
