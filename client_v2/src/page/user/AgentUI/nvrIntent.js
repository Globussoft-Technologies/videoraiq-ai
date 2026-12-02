const recorder = /\b(?:nvrs?|network(?: video)? recorders?)\b/i;
const addRecorder = /\b(?:add|register|onboard|set up)\s+(?:(?:a|an|the|my|our|this|these|new|another|one|two|more)\s+)*(?:nvrs?|network(?: video)? recorders?)\b/i;
const addWithDetails = /\b(?:add|register|onboard|set up)\s+(?:it|them|this|these)\b/i;
const addRtsp = /\b(?:add|register|set up)\s+(?:(?:a|an|the|my|our|these|new|direct)\s+)*rtsp(?:\s+(?:urls?|streams?|cameras?))?\b/i;
const addCommand = /^\/(?:add_nvr|add-nvr|addnvr)(?:\s|$)/i;
const guidanceOrNegation = /\b(?:how (?:(?:do|can|should|could) (?:i|we)|to)|don['’]t|do not|never)\s+(?:please\s+)?(?:add|register|onboard|set up)\b/i;

export const hasRtspUrl = (text) => /\brtsps?:\/\//i.test(text);

export function nvrSetupMode(text) {
  const request = text.trim().replace(/\s+/g, ' ');
  const command = addCommand.test(request);
  if (!command && guidanceOrNegation.test(request)) return null;
  if (addRtsp.test(request)) return 'direct';
  if (command || addRecorder.test(request)
    || (addWithDetails.test(request) && (recorder.test(request) || hasRtspUrl(request)))) {
    return hasRtspUrl(request) ? 'direct' : 'discover';
  }
  return null;
}
