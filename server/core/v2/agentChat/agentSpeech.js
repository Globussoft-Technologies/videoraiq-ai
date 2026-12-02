import { GoogleGenAI } from '@google/genai';

export async function transcribeAgentAudio({ audio, apiKey, baseUrl, model, timeout, signal }) {
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      timeout,
      ...(baseUrl ? { baseUrl, headers: { Authorization: `Bearer ${apiKey}` } } : {}),
    },
  });

  const request = {
    model,
    contents: [{
      role: 'user',
      parts: [
        { text: 'Transcribe this recording into one concise English transcript for a video-analytics assistant. The speaker is asking about cameras, detections, incidents, PPE, NVRs, or related dashboard data. Preserve the words and intent; do not translate clear English into another language. If pronunciation is ambiguous, prefer the likely English wording and these domain terms (detection, camera, incident, offline, NVR, PPE). Do not answer the question or add commentary. If there is no intelligible speech, return an empty text string.' },
        { inlineData: { mimeType: audio.mimetype.split(';', 1)[0], data: audio.buffer.toString('base64') } },
      ],
    }],
    config: {
      abortSignal: signal,
      temperature: 0,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: { text: { type: 'STRING' } },
        required: ['text'],
      },
    },
  };
  const useLowThinking = !baseUrl && /^gemini-3\.(?:7|8)-flash(?:-|$)/i.test(model);
  const response = await (useLowThinking
    ? ai.models.generateContent({
      ...request,
      config: { ...request.config, thinkingConfig: { thinkingLevel: 'LOW' } },
    }).catch((error) => {
      if (Number(error?.status) !== 400) throw error;
      return ai.models.generateContent(request);
    })
    : ai.models.generateContent(request));

  const output = response.text?.trim();
  if (!output) throw new Error('Transcription provider returned no text.');
  const result = JSON.parse(output.replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, '$1'));
  if (typeof result?.text !== 'string') throw new Error('Transcription provider returned an invalid transcript.');
  return result.text.trim();
}
