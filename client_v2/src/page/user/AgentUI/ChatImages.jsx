import { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { agentApi } from './agentApi';
import AgentImagePreview from './AgentImagePreview';
import { chatImageTypes } from './chatImageFiles';

function StoredImage({ conversationId, id, label }) {
  const [url, setUrl] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl;
    agentApi.chatImage(conversationId, id, controller.signal).then((blob) => {
      if (controller.signal.aborted) return;
      if (!blob?.size || !chatImageTypes.includes(blob.type)) throw new Error('Invalid chat image');
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [conversationId, id, attempt]);

  if (failed) return <span className="agent-chat-image-state"><ImageOff size={16} /> Image unavailable <button type="button" onClick={() => {
    setOpen(false);
    setUrl(null);
    setFailed(false);
    setAttempt((current) => current + 1);
  }}>Retry</button></span>;
  if (!url) return <span className="agent-chat-image-state" role="status">Loading image…</span>;
  return <>
    <button className="agent-chat-image-button" type="button" onClick={() => setOpen(true)} aria-label={`Open ${label.toLowerCase()}`}>
      <img src={url} alt={label} onError={() => setFailed(true)} />
    </button>
    {open && <AgentImagePreview image={url} title={label} onClose={() => setOpen(false)} onImageError={() => setFailed(true)} />}
  </>;
}

export default function ChatImages({ message }) {
  const { attachments, images, imageCount, imageUnavailable, conversationId } = message;
  if (!attachments?.length && !images?.length && !imageCount && !imageUnavailable) return null;
  const count = attachments?.length || images?.length || imageCount || 0;
  return <div className={`agent-chat-images${count > 1 ? ' agent-chat-images-grid' : ''}`} aria-label={count > 1 ? `${count} message images` : 'Message image'}>
    {attachments?.map(({ id, url }, index) => <img key={id} src={url} alt={`Image ${index + 1}`} />)}
    {images?.map(({ id }, index) => <StoredImage key={`${conversationId}/${id}`} conversationId={conversationId} id={id} label={`Image ${index + 1}`} />)}
    {!attachments?.length && !images?.length && <span className="agent-chat-image-state">{imageUnavailable ? 'Image unavailable' : imageCount === 1 ? 'Image attached' : `${imageCount} images attached`}</span>}
  </div>;
}
