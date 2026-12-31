import { SetMetadata } from '@nestjs/common';
import { AgentFeatureKey } from '../config/agent-trial-features.config';

export const AGENT_FEATURE_METADATA_KEY = 'agent_required_feature';

export const RequireAgentFeature = (feature: AgentFeatureKey) =>
  SetMetadata(AGENT_FEATURE_METADATA_KEY, feature);
