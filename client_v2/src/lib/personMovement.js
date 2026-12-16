export const FACE_TRACKING = 'personMovementSettings';
export const ANONYMOUS_TRACKING = 'personTrackingNoFaceAuthSettings';
export const PERSON_INTELLIGENCE = 'personTrackingIntelligenceSettings';
export const DEFAULT_PERSON_CONFIDENCE = 0.5;
export const TRACKING_MODES = [
  { value: FACE_TRACKING, label: 'Face Auth' },
  { value: ANONYMOUS_TRACKING, label: 'Without Face Auth' },
];

export const CONFIG_TRACKING_MODES = [...TRACKING_MODES, { value: PERSON_INTELLIGENCE, label: 'Person Intelligence' }];
export const isPersonMovement = type => CONFIG_TRACKING_MODES.some(mode => mode.value === type);
