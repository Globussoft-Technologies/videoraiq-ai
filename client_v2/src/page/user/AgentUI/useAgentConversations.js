import { useCallback, useEffect, useRef, useState } from 'react';
import { agentApi } from './agentApi';
import { runChatImages } from './chatImageFiles';

export const AGENT_WORKING_LOCK = 'The agent is working…';

const ACTIVE_KEY = 'vq_detection_agent_active_id';
let activeChatPreference;
export function readActiveAgentChat() {
  if (activeChatPreference !== undefined) return activeChatPreference;
  try { return localStorage.getItem(ACTIVE_KEY); } catch { return null; }
}
function rememberAgentChat(id) {
  activeChatPreference = id;
  try {
    if (id) localStorage.setItem(ACTIVE_KEY, id);
    else localStorage.removeItem(ACTIVE_KEY);
  } catch { /* Storage is optional. */ }
}
const running = (status) => status === 'queued' || status === 'running';
const VERIFICATION_WAIT_MS = 30_000;
const locks = new Set(['queued', 'running', 'approval_required', 'verification_pending', 'recoverable']);
const timestamp = (value) => value == null ? new Date().toISOString()
  : typeof value === 'number' ? new Date(value * 1000).toISOString() : value;
const requestId = () => crypto.randomUUID().replace(/-/g, '');
const allProposalsExpired = (approval, latestRun, now = Date.now()) => Boolean(approval?.proposals.length && approval.proposals.every((proposal) => {
  const latest = latestRun?.result?.proposal;
  const expiry = Date.parse((latest?.actionId === proposal.actionId ? latest.expiresAt : undefined) ?? proposal.expiresAt);
  return Number.isFinite(expiry) && expiry <= now;
}));

function publicError(error) {
  const code = error?.response?.data?.errorCode;
  const status = error?.response?.status;
  if (code === 'RUN_PENDING') return 'Another request is still in progress.';
  if (code === 'IDEMPOTENCY_CONFLICT') return 'That message ID was already used for different content.';
  if (code === 'IMAGES_DISABLED') return 'Image uploads are currently unavailable.';
  if (code === 'INVALID_IMAGES' || code?.startsWith('IMAGE_') || status === 413) return error.response.data?.message || 'The agent could not accept these images.';
  if (code === 'CONSENT_REQUIRED') return 'Review the pending proposal to continue.';
  if (status === 409) return 'The conversation changed on the agent. Refresh its status and try again.';
  if (code === 'AGENT_PROXY_KEY_REQUIRED') return 'VideoraAI service authentication needs to be configured. Contact your administrator.';
  if (code === 'AGENT_PROXY_KEY_REJECTED') return 'VideoraAI service gateway rejected its key. Contact your administrator.';
  if (code === 'AGENT_NOT_ENABLED_FOR_USER' || status === 403) return "The assistant isn't enabled for your account.";
  if (code === 'AGENT_TLS_UNTRUSTED') return 'The backend could not verify the agent gateway certificate.';
  if (code === 'AGENT_DISABLED' || status === 503) return 'The assistant is not enabled.';
  if (code === 'RATE_LIMITED' || status === 429) return 'Message limit reached. Try again later.';
  if (status === 401) return 'Session ended. Please sign in again.';
  if (status === 404) return 'Conversation unavailable. It may have been deleted.';
  if (code === 'INVALID_MESSAGE' || code === 'INVALID_REQUEST' || status === 422) return 'The request was not valid.';
  if (status === 504 || code === 'AGENT_TIMEOUT') return 'The agent did not answer in time.';
  if (!error?.response) return 'The service is not reachable.';
  return 'The agent is unavailable. Try again later.';
}

function backendFailureMessage(request) {
  return /\bdisable\b/i.test(request || '') ? 'Could not disable detection. Try again.' : 'Could not complete the request. Try again.';
}

function runMessages(run, autoDownloadRunId = null, conversationId = run.conversation_id) {
  const id = run.id || run.run_id;
  // Match the optimistic message keys so refreshing the result preserves both bubbles.
  const messageKey = run.request_id || run.requestId || id;
  const at = timestamp(run.created_at || run.createdAt);
  const images = runChatImages(run.images);
  const imageOnly = /^\[image\]$/i.test(run.message?.trim() || '');
  const user = { id: `${messageKey}-user`, role: 'user', text: imageOnly ? '' : run.message || '', at, images, imageUnavailable: imageOnly && !images.length, conversationId };
  if (run.status === 'cancelled') {
    return [
      user,
      { id: `${messageKey}-agent`, role: 'assistant', at, runId: id, status: 'cancelled', text: 'Request stopped.' },
    ];
  }
  const report = run.result?.report;
  const answer = report?.answer || run.result?.message || '';
  const missingProposal = run.status === 'completed'
    && /\b(?:prepared a proposal|initiated the request to create)\b/i.test(answer)
    && !run.result?.proposal
    && !(run.actions || []).some((action) => action.status === 'prepared' || action.status === 'completed')
    && !run.result?.action_result;
  const statusText = {

    recoverable: 'The request was interrupted. You can recover it from the saved progress.',
    failed: 'Could not complete this request.',
  }[run.status];
  const actionResult = run.result?.action_result;
  const exportUi = run.result?.ui || run.result?.data?.ui || run.result?.result?.ui;
  const ui = exportUi && ['export', 'multi_export'].includes(exportUi.type)
    ? { ...exportUi, autoDownload: autoDownloadRunId === id }
    : exportUi;
  const zoneAction = run.actions?.find((action) => action.kind === 'zone' && action.status !== 'cancelled');
  const zonePreviewActionId = zoneAction?.actionId || zoneAction?.action_id
    || (actionResult?.kind === 'zone' ? actionResult.actionId || actionResult.action_id : null)
    || (run.result?.proposal?.kind === 'zone' ? run.result.proposal.actionId : null);
  const errorCode = run.result?.errorCode;
  const errorText = /^BACKEND_HTTP_\d+$/i.test(errorCode || '') ? backendFailureMessage(run.message) : errorCode ? ({ MODEL_UNCONFIGURED: "The agent's AI model is not configured on the server.", RUN_TIMEOUT: 'The request took longer than its time budget. Progress was saved, so it can be recovered.', RUN_FAILED: 'The request failed unexpectedly. Progress was saved, so it can be recovered.', CANCELLED: 'The request was cancelled.' })[errorCode] || 'Could not complete the request. Try again.' : '';
  const results = actionResult?.normalized_target_results || actionResult?.targets || [];
  const failures = results.filter((target) => target.status === 'failed' || target.result?.status === 'failed')
    .map((target) => {
      const code = target.errorCode || target.result?.errorCode;
      const detail = /^BACKEND_HTTP_\d+$/i.test(code || '') ? backendFailureMessage(run.message)
        : target.message || target.result?.message || 'The change could not be applied.';
      return [target.label || target.cameraName || target.channelId, detail].filter(Boolean).join(': ');
    });
  const text = [answer, statusText, ...failures].filter(Boolean).join('\n\n');
  return [
    user,
...(text || report || actionResult || ui || locks.has(run.status) || run.result?.errorCode ? [{ id: `${messageKey}-agent`, role: 'assistant', text: errorText ? '' : text, at, report, sources: run.result?.sources || [], proposal: run.result?.proposal, actionResult, ui, zonePreviewActionId, status: run.status, missingProposal, runId: id, errorCode: run.result?.errorCode, errorMessage: errorText, error: run.status === 'failed', recoverableRunId: run.status === 'recoverable' ? id : null }] : []),
  ];
}

const toMessages = (conversation, autoDownloadRunId = null) => (conversation?.runs || []).flatMap((run) => runMessages(run, autoDownloadRunId, run.conversation_id || conversation.id || conversation.conversation_id));
const firstMessageTitle = (run) => run?.message?.trim().replace(/\s+/g, ' ').slice(0, 80) || (runChatImages(run?.images).length ? 'Image question' : '');

function keepImagePreview(message, previous) {
  if (message.role !== 'user' || message.images?.length || !previous?.imageCount) return message;
  return { ...message, images: previous.images, attachments: previous.attachments, imageCount: previous.imageCount };
}

function submitMessage({ conversationId, message, requestId, attachments, voiceTurn }) {
  if (attachments?.length) return agentApi.sendImageMessage(conversationId, message, attachments.map(({ url }) => url), requestId);
  return agentApi.send(conversationId, message, requestId, voiceTurn ? { timeout: 60_000 } : undefined);
}

function deliveryProblem(error, hasImages) {
  const { status, data } = error.response || {};
  if (hasImages && (status === 409 || status === 429 || data?.errorCode?.startsWith('IMAGE_CHECK_'))) return 'refused';
  if (!status || status >= 500 && data?.errorCode !== 'IMAGES_DISABLED') return 'uncertain';
  return null;
}
const toConversation = (item) => ({
  id: item.id || item.conversation_id,
  title: item.title || firstMessageTitle(item.runs?.[0]) || item.first_message?.slice?.(0, 50) || 'New chat',
  preview: item.runs?.at(-1)?.message || '',
  messageCount: Array.isArray(item.runs) ? toMessages(item).length : item.messageCount ?? null,
  createdAt: timestamp(item.created_at || item.createdAt),
  updatedAt: timestamp(item.updated_at || item.updatedAt || item.created_at),
  lastActivityAt: timestamp(item.updated_at || item.updatedAt || item.created_at),
});

export function useAgentConversations({ restoreChat = true, initialChatId, loadHistory = true } = {}) {
  const [conversations, setConversations] = useState([]);
  const [activeId, setActiveId] = useState(() => initialChatId !== undefined ? initialChatId : restoreChat ? readActiveAgentChat() : null);
  const [messages, setMessages] = useState([]);
  const [sending, setSending] = useState(false);
  const [lockReason, setLockReason] = useState('');
  const [deliveries, setDeliveries] = useState(new Map());
  const [imageNotice, setImageNotice] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState('');
  const [threadLoading, setThreadLoading] = useState(() => Boolean(activeId));
  const [threadError, setThreadError] = useState('');
  const [approval, setApproval] = useState(null);
  const [hasPendingApproval, setHasPendingApproval] = useState(false);
  const [decisionError, setDecisionError] = useState('');
  const selected = useRef(activeId);
  const watch = useRef(0);
  const pendingRuns = useRef(new Map());
  const pausedVerifications = useRef(new Set());
  const sendingChats = useRef(new Set());
  const messageCache = useRef(new Map());
  const mountedRef = useRef(true);
  const detailCache = useRef(new Map());
  const listRevision = useRef(0);
  const approvals = useRef(new Map());
  const dismissed = useRef(new Set());

  const syncApproval = (conversationId, run, timezone, autoOpen = true) => {
    const proposal = run?.result?.proposal;
    const nvrProposal = run?.status === 'approval_required' && proposal?.kind === 'nvr' ? proposal : null;
    const prepared = run?.status === 'approval_required'
      ? (run.actions || []).filter((action) => action.status === 'prepared').map((action) => (
        nvrProposal && action.actionId === nvrProposal.actionId ? { ...action, ...nvrProposal } : action
      ))
      : [];
    if (nvrProposal?.actionId && !(run.actions || []).some((action) => action.actionId === nvrProposal.actionId)) {
      prepared.push(nvrProposal);
    }
    if (prepared.length) approvals.current.set(conversationId, { runId: run.id || run.run_id, proposals: prepared, timezone });
    else approvals.current.delete(conversationId);
    if (selected.current === conversationId && mountedRef.current) {
      const next = approvals.current.get(conversationId);
      setHasPendingApproval(Boolean(next));
      setApproval((current) => {
        if (!next) return null;
        if (next.proposals.some((item) => item.kind === 'nvr' || item.proposal?.kind === 'nvr')) {
          const visible = next.proposals.some((item) => !dismissed.current.has(item.actionId));
          return autoOpen && visible ? next : current?.runId === next.runId ? current : null;
        }
        return autoOpen && next.proposals.some((item) => !dismissed.current.has(item.actionId)) ? next : null;
      });
    }
  };

  const showMessages = (id, next) => {
    messageCache.current.set(id, next);
    if (selected.current === id && mountedRef.current) setMessages(next);
  };

  const showSending = (id) => {
    if (selected.current === id && mountedRef.current) setSending(sendingChats.current.has(id || 'new') || pendingRuns.current.has(id));
  };
  const pendingDelivery = useRef(new Map());
  const updateDelivery = (id, pending) => {
    if (pending) pendingDelivery.current.set(id, pending);
    else pendingDelivery.current.delete(id);
    if (mountedRef.current) setDeliveries(new Map(pendingDelivery.current));
  };

  const refreshList = useCallback(async () => {
    const revision = ++listRevision.current;
    const result = await agentApi.list();
    const items = (result.items || []).map((item) => {
      const id = item.id || item.conversation_id;
      const detail = detailCache.current.get(id);
      const cachedTitle = (() => { try { return localStorage.getItem(`vq_agent_title_${id}`); } catch { return null; } })();
      const editedTitle = (() => { try { return localStorage.getItem(`vq_agent_edited_title_${id}`); } catch { return null; } })();
      return { ...toConversation({ ...item, runs: detail?.runs || item.runs }), title: item.title || editedTitle || firstMessageTitle((detail?.runs || item.runs)?.[0]) || cachedTitle || 'New chat', activeRun: item.active_run, createdAt: timestamp(item.created_at) };
    });
    if (revision !== listRevision.current) return items;
    setConversations((current) => {
      const listed = new Set(items.map((item) => item.id));
      const local = current.filter((item) => !listed.has(item.id) && (sendingChats.current.has(item.id) || pendingRuns.current.has(item.id)));
      return [...local, ...items.map((item) => {
        const prior = current.find((entry) => entry.id === item.id);
        return prior && (sendingChats.current.has(item.id) || pendingRuns.current.has(item.id))
          ? { ...item, title: item.title === 'New chat' ? prior.title : item.title, messageCount: Math.max(item.messageCount || 0, prior.messageCount || 0) }
          : item;
      })];
    });
    const missing = (result.items || []).filter((item) => {
      const id = item.id || item.conversation_id;
      return id !== selected.current && !detailCache.current.has(id) && !Array.isArray(item.runs);
    });
    void (async () => {
      for (let offset = 0; offset < missing.length && revision === listRevision.current; offset += 5) {
        const batch = await Promise.all(missing.slice(offset, offset + 5).map(async (item) => {
          const id = item.id || item.conversation_id;
          try {
            const detail = await agentApi.get(id);
            detailCache.current.set(id, detail);
            const title = firstMessageTitle(detail.runs?.[0]) || 'New chat';
            try { localStorage.setItem(`vq_agent_title_${id}`, title); } catch { /* Cache is optional. */ }
            const editedTitle = (() => { try { return localStorage.getItem(`vq_agent_edited_title_${id}`); } catch { return null; } })();
            return { ...toConversation({ ...item, runs: detail.runs }), title: detail.title || item.title || editedTitle || title };
          } catch { return null; }
        }));
        if (revision !== listRevision.current) return;
        const updates = new Map(batch.filter(Boolean).map((item) => [item.id, item]));
        if (updates.size) setConversations((current) => current.map((item) => {
          const update = updates.get(item.id);
          const original = items.find((entry) => entry.id === item.id);
          return update && item.updatedAt === original?.updatedAt ? { ...item, ...update } : item;
        }));
      }
    })();
    return items;
  }, []);

  const endFollowing = (conversationId) => {
    const follower = pendingRuns.current.get(conversationId);
    pendingRuns.current.delete(conversationId);
    if (follower) {
      clearTimeout(follower.verificationTimer);
      follower.controller.abort();
    }
  };

  const pauseVerification = (conversationId, runId) => {
    const follower = pendingRuns.current.get(conversationId);
    if (follower && follower.runId !== runId) return;
    pausedVerifications.current.add(runId);
    endFollowing(conversationId);
    const messages = messageCache.current.get(conversationId) || [];
    showMessages(conversationId, messages.map((entry) => entry.runId === runId ? { ...entry, verificationPaused: true, reconnecting: false } : entry));
    if (selected.current === conversationId) setLockReason('');
    showSending(conversationId);
  };

  const selectChat = useCallback(async (id, resolvedRun) => {
    if (!id) return;
    if (selected.current !== id) setImageNotice(null);
    selected.current = id;
    const revision = ++watch.current;
    rememberAgentChat(id);
    setActiveId(id);
    const cached = detailCache.current.get(id);
    setThreadLoading(!cached);
    setMessages(messageCache.current.get(id) || (cached ? toMessages(cached) : []));
    setSending(sendingChats.current.has(id) || pendingRuns.current.has(id));
    setThreadError('');
    setDecisionError('');
    const known = approvals.current.get(id);
    setHasPendingApproval(Boolean(known));
    setApproval(null);
    try {
      const cachedRun = cached?.runs?.at(-1);
      const resolvedId = resolvedRun?.id || resolvedRun?.run_id;
      const detail = resolvedId && resolvedId === (cachedRun?.id || cachedRun?.run_id)
        ? { ...cached } : await agentApi.get(id);
      if (selected.current !== id || watch.current !== revision) return;
      const latest = detail.runs?.at(-1);
      const latestId = latest?.id || latest?.run_id;
      const expiry = Date.parse(latest?.result?.proposal?.expiresAt);
      const inactiveExpired = detail.active_run === null && latest?.status === 'approval_required' && Number.isFinite(expiry) && expiry <= Date.now();
      const fresh = latestId && latestId === (resolvedRun?.id || resolvedRun?.run_id) ? resolvedRun
        : inactiveExpired ? { ...latest, status: 'expired', result: { message: 'The proposal expired before it was approved.' } }
        : latest?.status === 'approval_required' ? await agentApi.run(latestId) : latest;
      if (selected.current !== id || watch.current !== revision) return;
      if (fresh && fresh !== latest) detail.runs = [...detail.runs.slice(0, -1), { ...latest, ...fresh }];
      detailCache.current.set(id, detail);
      if (!sendingChats.current.has(id) && !pendingRuns.current.has(id)) {
        const previous = new Map((messageCache.current.get(id) || []).map((entry) => [entry.id, entry]));
        const next = toMessages(detail).map((entry) => entry.status === 'verification_pending' && pausedVerifications.current.has(entry.runId)
          ? { ...entry, verificationPaused: true } : keepImagePreview(entry, previous.get(entry.id)));
        const pending = pendingDelivery.current.get(id);
        if (pending) {
          const userKey = `${pending.requestId}-user`;
          if (next.some((entry) => entry.id === userKey)) updateDelivery(id, null);
          else {
            const optimistic = messageCache.current.get(id)?.find((entry) => entry.id === userKey);
            if (optimistic) next.push(optimistic);
          }
        }
        showMessages(id, next);
      }
      const title = firstMessageTitle(detail.runs?.[0]) || 'New chat';
      try { localStorage.setItem(`vq_agent_title_${id}`, title); } catch { /* Cache is optional. */ }
      const editedTitle = (() => { try { return localStorage.getItem(`vq_agent_edited_title_${id}`); } catch { return null; } })();
      setConversations((current) => current.map((item) => item.id === id ? { ...item, title: detail.title || editedTitle || item.title || title, messageCount: toMessages(detail).length } : item));
      const currentRun = detail.runs?.at(-1);
      const reason = { queued: AGENT_WORKING_LOCK, running: AGENT_WORKING_LOCK, approval_required: 'Approve or cancel the pending proposal to continue', verification_pending: 'Verifying the last change…', recoverable: 'Recover or cancel the interrupted request to continue' }[currentRun?.status] || '';
      const waitingPaused = currentRun?.status === 'verification_pending' && pausedVerifications.current.has(latestId);
      setLockReason(waitingPaused ? '' : reason);
      if (reason && !waitingPaused) setSending(true);
      syncApproval(id, currentRun, detail.timezone, false);
      if (running(currentRun?.status) || (currentRun?.status === 'verification_pending' && !waitingPaused)) follow(latestId, id, false, undefined, currentRun);
      else showSending(id);
    } catch (error) {
      if (selected.current === id && watch.current === revision) setThreadError(publicError(error));
    } finally { if (selected.current === id && watch.current === revision) setThreadLoading(false); }
  }, []);

  async function follow(runId, conversationId, voiceTurn = false, requestId, initialRun, checkingVerification = false) {
    const startedAt = Date.now();
    if (pendingRuns.current.has(conversationId)) return;
    const follower = { runId, controller: new AbortController(), verificationTimer: undefined };
    pendingRuns.current.set(conversationId, follower);
    const isFollowing = () => mountedRef.current && pendingRuns.current.get(conversationId) === follower;
    const startVerificationTimer = () => {
      if (follower.verificationTimer !== undefined) return;
      follower.verificationTimer = setTimeout(() => {
        if (isFollowing()) pauseVerification(conversationId, runId);
      }, VERIFICATION_WAIT_MS);
    };
    if (checkingVerification || initialRun?.status === 'verification_pending') startVerificationTimer();
    showSending(conversationId);
    let consecutiveFailures = 0;
    const reconnecting = (value) => {
      const messages = messageCache.current.get(conversationId) || [];
      if (!messages.some((entry) => entry.runId === runId && Boolean(entry.reconnecting) !== value)) return;
      showMessages(conversationId, messages.map((entry) => entry.runId === runId ? { ...entry, reconnecting: value } : entry));
    };
    while (isFollowing()) {
      if (document.hidden) { await new Promise((resolve) => setTimeout(resolve, 5000)); continue; }
      try {
        // Retry a stalled status read without resubmitting the message.
        const timeout = consecutiveFailures === 0 ? 5_000 : consecutiveFailures === 1 ? 10_000 : 35_000;
        let run = initialRun || await agentApi.run(runId, follower.controller.signal, timeout);
        initialRun = undefined;
        if (!isFollowing()) return;
        const user = messageCache.current.get(conversationId)?.find((entry) => entry.id === `${requestId}-user`);
        if (!runChatImages(run.images).length && !running(run.status) && run.status !== 'verification_pending' && user?.imageCount) {
          let images = user.images;
          if (!images?.length) {
            const detail = await agentApi.get(conversationId).catch(() => null);
            if (!isFollowing()) return;
            images = detail?.runs?.find((entry) => (entry.id || entry.run_id) === runId)?.images;
          }
          run = { ...run, images };
        }
        const savedImages = runChatImages(run.images);
        if (user?.imageCount && savedImages.length && (user.attachments?.length || !user.images?.length)) {
          const current = messageCache.current.get(conversationId) || [];
          showMessages(conversationId, current.map((entry) => entry.id === user.id
            ? { ...entry, images: savedImages, attachments: undefined } : entry));
        }
        if (run.status === 'cancelled') {
          const cached = detailCache.current.get(conversationId);
          if (cached?.runs) {
            detailCache.current.set(conversationId, {
              ...cached,
              runs: cached.runs.map((entry) => (entry.id || entry.run_id) === runId ? { ...entry, ...run } : entry),
            });
          }
          const messages = messageCache.current.get(conversationId) || [];
          showMessages(conversationId, messages.map((entry) => {
            if (entry.runId === runId) return { id: entry.id, role: 'assistant', at: entry.at, runId, status: 'cancelled', text: 'Request stopped.' };
            return entry;
          }));
          syncApproval(conversationId, run, cached?.timezone);
          endFollowing(conversationId);
          pausedVerifications.current.delete(runId);
          if (selected.current === conversationId) setLockReason('');
          showSending(conversationId);
          return;
        }
        if (running(run.status) || run.status === 'verification_pending') {
          reconnecting(false);
          if (run.status === 'verification_pending') startVerificationTimer();
          else {
            clearTimeout(follower.verificationTimer);
            follower.verificationTimer = undefined;
          }
          showMessages(conversationId, (messageCache.current.get(conversationId) || []).map((entry) => entry.runId === runId ? { ...entry, status: run.status, recovering: false, verificationPaused: false, errorCode: undefined, errorMessage: undefined, proposal: run.result?.proposal || entry.proposal, actionResult: run.result?.action_result || entry.actionResult } : entry));
          if (selected.current === conversationId) setLockReason(run.status === 'verification_pending' ? 'Verifying the last change…' : AGENT_WORKING_LOCK);
        }
        if (!running(run.status) && run.status !== 'verification_pending') {
          // Use the final run even when conversation history is stale or unavailable.
          const cached = detailCache.current.get(conversationId);
          const current = messageCache.current.get(conversationId) || [];
          const runs = cached?.runs || [];
          const previous = runs.find((entry) => (entry.id || entry.run_id) === runId);
          const messageKey = requestId || run.request_id || run.requestId || previous?.request_id || previous?.requestId || runId;
          const userKey = messageKey + '-user';
          const agentKey = messageKey + '-agent';
          const finalRun = {
            ...previous, ...run, id: runId, request_id: messageKey,
            message: run.message || current.find((entry) => entry.id === userKey)?.text || previous?.message || '',
          };
          if (cached) {
            detailCache.current.set(conversationId, {
              ...cached,
              runs: previous ? runs.map((entry) => entry === previous ? finalRun : entry) : [...runs, finalRun],
            });
          }
          const resultMessages = runMessages(finalRun, runId, conversationId).map((entry) => keepImagePreview(entry, user));
          const matchesRun = (entry) => entry.id === userKey || entry.id === agentKey || entry.runId === runId;
          const index = current.findIndex(matchesRun);
          const next = index < 0 ? [...current, ...resultMessages]
            : [...current.slice(0, index), ...resultMessages, ...current.slice(index).filter((entry) => !matchesRun(entry))];
          showMessages(conversationId, next);
          syncApproval(conversationId, finalRun, cached?.timezone || run.result?.report?.timezone);
          setConversations((items) => items.map((item) => item.id === conversationId ? { ...item, messageCount: next.length } : item));
          endFollowing(conversationId);
          pausedVerifications.current.delete(runId);
          showSending(conversationId);
          if (selected.current === conversationId) setLockReason({
            approval_required: 'Approve or cancel the pending proposal to continue',
            recoverable: 'Recover or cancel the interrupted request to continue',
          }[run.status] || '');
          refreshList().catch(() => {});
          return;
        }
        consecutiveFailures = 0;
      } catch {
        if (!isFollowing()) return;
        consecutiveFailures += 1;
        reconnecting(true);
      }
      const quickVoicePoll = voiceTurn && consecutiveFailures === 0 && Date.now() - startedAt < 25000;
      const shortVoiceRetry = voiceTurn && consecutiveFailures > 0 && consecutiveFailures <= 2;
      const pollDelay = consecutiveFailures === 1 && !voiceTurn ? 500
        : shortVoiceRetry ? consecutiveFailures * 1000
        : quickVoicePoll ? (Date.now() - startedAt < 8000 ? 500 : 750)
          : 2000 * 2 ** Math.min(consecutiveFailures, 3);
      await new Promise((resolve) => setTimeout(resolve, pollDelay));
    }
  }

  useEffect(() => {
    let mounted = true;
    mountedRef.current = true;
    if (selected.current) selectChat(selected.current);
    const loadingRevision = watch.current;
    if (!loadHistory) setHistoryLoading(false);
    else refreshList().then((items) => {
      if (!mounted || watch.current !== loadingRevision) return;
      if (selected.current && !items.some((item) => item.id === selected.current)) {
        selected.current = null;
        rememberAgentChat(null);
        setActiveId(null);
        setMessages([]);
      }
      if (restoreChat && !selected.current && items[0]) selectChat(items[0].id);
    }).catch((error) => { if (mounted) setHistoryError(publicError(error)); })
      .finally(() => { if (mounted) setHistoryLoading(false); });
    return () => { mounted = false; mountedRef.current = false; pendingRuns.current.forEach((_follower, id) => endFollowing(id)); ++watch.current; ++listRevision.current; };
  }, [loadHistory, refreshList, restoreChat, selectChat]);

  const newChat = useCallback(async () => {
    selected.current = null;
    ++watch.current;
    rememberAgentChat(null);
    setActiveId(null);
    setMessages([]);
    setThreadLoading(false);
    setSending(false);
    setLockReason('');
    setThreadError('');
    setApproval(null);
    setHasPendingApproval(false);
    setImageNotice(null);
    return null;
  }, []);

  const deleteChat = useCallback(async (id) => {
    await agentApi.remove(id);
    try { localStorage.removeItem(`vq_agent_title_${id}`); } catch { /* Cache is optional. */ }
    try { localStorage.removeItem(`vq_agent_edited_title_${id}`); } catch { /* Cache is optional. */ }
    detailCache.current.delete(id);
    messageCache.current.delete(id);
    updateDelivery(id, null);
    setImageNotice((notice) => notice?.conversationId === id ? null : notice);
    endFollowing(id);
    approvals.current.delete(id);
    const items = await refreshList();
    if (selected.current === id) {
      selected.current = null;
      ++watch.current;
      rememberAgentChat(null);
      setActiveId(null);
      setMessages([]);
      setSending(false);
      if (items[0]) selectChat(items[0].id);
    }
  }, [refreshList, selectChat]);

  const renameChat = useCallback(async (id, title) => {
    const nextTitle = String(title || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    if (!nextTitle) throw new Error('Enter a conversation title.');
    try { localStorage.setItem(`vq_agent_edited_title_${id}`, nextTitle); } catch { throw new Error('Could not save the title in this browser.'); }
    setConversations((current) => current.map((item) => item.id === id ? { ...item, title: nextTitle } : item));
  }, []);

  const dismissApproval = useCallback((actionId) => {
    dismissed.current.add(actionId);
    const current = approvals.current.get(selected.current);
    setHasPendingApproval(Boolean(current));
    setApproval(current && current.proposals.some((proposal) => !dismissed.current.has(proposal.actionId)) ? current : null);
  }, []);

  const reopenApproval = useCallback(() => {
    const current = approvals.current.get(selected.current);
    if (current) {
      current.proposals.forEach((proposal) => dismissed.current.delete(proposal.actionId));
      setApproval({ ...current });
    }
  }, []);

  const decide = useCallback(async (proposal, decision) => {
    const conversationId = selected.current;
    const current = approvals.current.get(conversationId);
    if (!current?.proposals.some((item) => item.actionId === proposal.actionId && item.proposalVersion === proposal.proposalVersion && item.digest === proposal.digest)) throw new Error('This proposal changed. Review the latest version.');
    setDecisionError('');
    try {
      const result = await agentApi.decision(proposal.actionId, { decision, proposalVersion: proposal.proposalVersion, digest: proposal.digest });
      dismissed.current.add(proposal.actionId);
      const remaining = current.proposals.filter((item) => item.actionId !== proposal.actionId);
      if (remaining.length) approvals.current.set(conversationId, { ...current, proposals: remaining });
      else approvals.current.delete(conversationId);
      if (selected.current === conversationId) setApproval(remaining.length ? { ...current, proposals: remaining } : null);
      if (selected.current === conversationId) setHasPendingApproval(Boolean(remaining.length));
      follow(result.run_id || current.runId, conversationId);
      return result;
    } catch (error) {
      const code = error?.response?.data?.errorCode;
      if (['ACTION_NOT_DECISIONABLE', 'PROPOSAL_CHANGED', 'PROPOSAL_MISMATCH', 'ACTION_EXPIRED', 'EXPIRED'].includes(code)) {
        try {
          const run = await agentApi.run(current.runId);
          if (['ACTION_EXPIRED', 'EXPIRED'].includes(code)) {
            approvals.current.delete(conversationId);
            if (selected.current === conversationId) { setApproval(null); setHasPendingApproval(false); }
          } else syncApproval(conversationId, run, current.timezone);
          if (run.status !== 'approval_required' && selected.current === conversationId) selectChat(conversationId);
        } catch { /* Keep the original decision error visible. */ }
      }
      const message = ['ACTION_EXPIRED', 'EXPIRED'].includes(code) ? 'This proposal expired; nothing was changed. Ask again to prepare a new one.'
        : ['PROPOSAL_CHANGED', 'PROPOSAL_MISMATCH'].includes(code) ? 'The proposal changed. Review the updated version before deciding.'
        : code === 'ACTION_NOT_DECISIONABLE' ? 'This proposal was already decided. Its status has been refreshed.'
        : code === 'CONSENT_REQUIRED' ? 'Please approve again using this dialog.'
        : error?.response?.status === 403 ? "You don't have permission to approve this change."
        : error?.response?.status === 401 ? 'Your session expired. Please log in again.'
        : "Couldn't send the decision. Check its status and try again.";
      setDecisionError(message);
      throw new Error(message);
    }
  }, []);

  const recover = useCallback(async (runId) => {
    const id = selected.current;
    const entry = messageCache.current.get(id)?.find((message) => message.runId === runId);
    if (!entry || entry.stopping || entry.recovering || pendingRuns.current.has(id)) return;
    if (entry.status === 'verification_pending') {
      pausedVerifications.current.delete(runId);
      showMessages(id, (messageCache.current.get(id) || []).map((message) => message.runId === runId ? { ...message, verificationPaused: false } : message));
      setLockReason('Verifying the last change…');
      follow(runId, id, false, undefined, undefined, true);
      return;
    }
    const markRecovering = (recovering) => {
      const messages = messageCache.current.get(id) || [];
      showMessages(id, messages.map((message) => message.runId === runId ? { ...message, recovering } : message));
    };
    markRecovering(true);
    try {
      await agentApi.recover(runId);
      if (mountedRef.current) follow(runId, id);
    } catch {
      const run = await agentApi.run(runId).catch(() => null);
      if (run && run.status !== 'recoverable' && mountedRef.current) {
        follow(runId, id, false, undefined, run);
        return;
      }
      if (mountedRef.current) markRecovering(false);
      throw new Error('Could not recover this request. Try again.');
    }
  }, []);
  const stop = useCallback(async (runId) => {
    const id = selected.current;
    const entry = messageCache.current.get(id)?.find((message) => message.runId === runId);
    if (!entry || entry.stopping || entry.recovering) return;
    if (entry.status === 'verification_pending') {
      pauseVerification(id, runId);
      return;
    }
    const markStopping = (stopping) => {
      const messages = messageCache.current.get(id) || [];
      showMessages(id, messages.map((message) => message.runId === runId ? { ...message, stopping } : message));
    };
    markStopping(true);
    try {
      await agentApi.cancel(runId);
      if (mountedRef.current) follow(runId, id);
    } catch {
      const run = await agentApi.run(runId).catch(() => null);
      if (mountedRef.current) markStopping(false);
      if (run && run.status !== entry.status && mountedRef.current) {
        follow(runId, id, false, undefined, run);
        return;
      }
      throw new Error('Could not stop this request. Try again.');
    }
  }, []);

  const closeNvrApproval = useCallback(async (actionId, completed = false) => {
    const id = selected.current;
    const current = approvals.current.get(id);
    if (!current?.proposals.some((proposal) => proposal.actionId === actionId)) return;
    let cancelError;
    if (!completed) {
      try { await agentApi.nvrStep(actionId, 'cancel'); }
      catch (error) { cancelError = error; }
    }
    let run = await agentApi.run(current.runId).catch((error) => { throw new Error(publicError(error)); });
    const otherApproval = run.actions?.some((action) => action.actionId !== actionId && action.status === 'prepared');
    if (!completed && run.status === 'approval_required' && current.proposals.length === 1 && !otherApproval) {
      await agentApi.cancel(current.runId).catch((error) => { if (error.response?.status !== 409) throw new Error(publicError(error)); });
      run = await agentApi.run(current.runId);
    }
    const stillPrepared = run.actions?.some((action) => action.actionId === actionId && action.status === 'prepared')
      || (!run.actions?.some((action) => action.actionId === actionId) && run.result?.proposal?.actionId === actionId);
    if (run.status === 'approval_required' && stillPrepared) {
      throw new Error(cancelError ? publicError(cancelError) : 'The recorder form is still pending. Try closing it again.');
    }
    if (selected.current !== id) return;
    dismissApproval(actionId);
    await selectChat(id, run);
  }, [dismissApproval, selectChat]);

  const clearExpiredApproval = useCallback(async (actionId) => {
    const id = selected.current;
    const current = approvals.current.get(id);
    if (!current?.proposals.some((proposal) => proposal.actionId === actionId)) return;
    let run = await agentApi.run(current.runId).catch((error) => { throw new Error(publicError(error)); });
    if (run.status === 'approval_required') {
      const prepared = (run.actions || []).filter((action) => action.status === 'prepared');
      const proposals = prepared.length ? prepared : current.proposals;
      const expired = proposals.every((proposal) => {
        const latest = run.result?.proposal;
        const known = current.proposals.find((item) => item.actionId === proposal.actionId);
        const expiry = Date.parse((latest?.actionId === proposal.actionId ? latest.expiresAt : undefined) ?? proposal.expiresAt ?? known?.expiresAt);
        return Number.isFinite(expiry) && expiry <= Date.now();
      });
      if (!expired) throw new Error('A change is still awaiting review. Review or cancel it to continue.');
      try {
        await agentApi.cancel(current.runId);
      } catch (error) {
        if (error.response?.status !== 409) throw new Error(publicError(error));
      }
      const detail = await agentApi.get(id).catch((error) => { throw new Error(publicError(error)); });
      const latest = detail.runs?.at(-1);
      if ((latest?.id || latest?.run_id) !== current.runId && latest) {
        if (selected.current === id) await selectChat(id);
        return;
      }
      if (latest && latest.status !== 'approval_required') run = latest;
      else if (detail.active_run === null) {
        run = { ...run, status: 'expired', result: { message: 'The proposal expired before it was approved.' } };
      } else {
        run = await agentApi.run(current.runId).catch((error) => { throw new Error(publicError(error)); });
      }
      if (run.status === 'approval_required') throw new Error('The agent still has this proposal open. Retry or start a new chat.');
    }
    if (selected.current === id) await selectChat(id, run);
  }, [selectChat]);

  function removeOptimistic(id, key) {
    const next = (messageCache.current.get(id) || []).filter((entry) => entry.id !== `${key}-user` && entry.id !== `${key}-agent`);
    showMessages(id, next);
    return next;
  }

  async function deliver(pending) {
    const { conversationId: id, message, requestId: key, attachments, voiceTurn } = pending;
    const imageCount = attachments.length;
    let accepted;
    try {
      accepted = await submitMessage(pending);
      if (!accepted?.withheld && (typeof accepted?.run_id !== 'string' || !accepted.run_id)) throw new Error('Missing run ID.');
    } catch (error) {
      const problem = deliveryProblem(error, imageCount > 0);
      if (!problem) {
        if (error.response?.data?.errorCode === 'IMAGES_DISABLED') setImageNotice({ conversationId: id, kind: 'disabled' });
        updateDelivery(id, null);
        throw error;
      }
      showMessages(id, (messageCache.current.get(id) || []).filter((entry) => entry.id !== `${key}-agent`));
      updateDelivery(id, { ...pending, problem, error: problem === 'refused' ? publicError(error) : '' });
      return { uncertain: true, conversationId: id, requestId: key };
    }
    updateDelivery(id, null);
    const at = new Date().toISOString();
    if (accepted.withheld) {
      const next = removeOptimistic(id, key);
      const nvrRun = accepted.kind === 'nvr' && accepted.run_id;
      if (imageCount) {
        if (selected.current === id) setImageNotice({ conversationId: id, kind: accepted.kind || 'withheld', runId: nvrRun || null, prefill: nvrRun ? accepted.prefill : null });
      }
      if (nvrRun) {
        showMessages(id, [...next,
          { id: `${key}-user`, role: 'user', text: '[message withheld: contained NVR login details]', at },
          { id: `${key}-agent`, role: 'assistant', text: '', status: 'queued', at, runId: nvrRun },
        ]);
        follow(nvrRun, id, false, key);
      }
      refreshList().catch(() => {});
      return { withheld: true, conversationId: id, requestId: key };
    }
    if (imageCount && accepted.addresses_covered && selected.current === id) setImageNotice({ conversationId: id, kind: 'addresses-covered' });
    const images = runChatImages(accepted.images);
    const preview = imageCount && !images.length && !accepted.addresses_covered ? attachments : undefined;
    const next = (messageCache.current.get(id) || []).filter((entry) => entry.id !== `${key}-user` && entry.id !== `${key}-agent`);
    showMessages(id, [...next,
      { id: `${key}-user`, role: 'user', text: message, at, images, attachments: preview, imageCount, conversationId: id },
      { id: `${key}-agent`, role: 'assistant', text: '', status: 'queued', at, runId: accepted.run_id },
    ]);
    setConversations((current) => {
      const existing = current.find((item) => item.id === id);
      return [{ ...existing, id, title: existing?.title && existing.title !== 'New chat' ? existing.title : message.slice(0, 50) || 'Image question', preview: message, messageCount: (existing?.messageCount ?? 0) + 1, createdAt: existing?.createdAt || at, updatedAt: at, lastActivityAt: at }, ...current.filter((item) => item.id !== id)];
    });
    follow(accepted.run_id, id, voiceTurn, key);
    return { ...accepted, conversationId: id, requestId: key };
  }

  const retryUncertain = useCallback(async () => {
    const id = selected.current;
    const pending = pendingDelivery.current.get(id);
    if (!pending || sendingChats.current.has(id) || pendingRuns.current.has(id)) return;
    sendingChats.current.add(id);
    showSending(id);
    try {
      await deliver(pending);
    } catch (error) {
      removeOptimistic(id, pending.requestId);
      throw new Error(publicError(error));
    } finally {
      sendingChats.current.delete(id);
      showSending(id);
    }
  }, []);
  const discardUncertain = useCallback(() => {
    const id = selected.current;
    const pending = pendingDelivery.current.get(id);
    if (!pending || sendingChats.current.has(id)) return;
    updateDelivery(id, null);
    removeOptimistic(id, pending.requestId);
    showSending(id);
  }, []);

  const send = useCallback(async (raw, { attachments = [], voiceTurn = false, voiceRequestId, canSubmit } = {}) => {
    const message = String(raw || '').trim();
    const origin = selected.current;
    const chatKey = origin || 'new';
    const latestRun = detailCache.current.get(origin)?.runs?.at(-1);
    const pendingApproval = approvals.current.get(origin);
    const expiredApproval = allProposalsExpired(pendingApproval, latestRun);
    if (pendingApproval && !expiredApproval) { reopenApproval(); return false; }
    const waitingPaused = pausedVerifications.current.has(latestRun?.id || latestRun?.run_id);
    const blocked = origin && (pendingRuns.current.has(origin) || (!waitingPaused && locks.has(latestRun?.status)
      && !(latestRun.status === 'approval_required' && expiredApproval)));
    if ((!message && !attachments.length) || pendingDelivery.current.has(origin) || sendingChats.current.has(chatKey) || blocked) return false;
    if (message.length > 16000) throw new Error('Messages must be 16,000 characters or fewer.');
    setImageNotice((notice) => notice?.conversationId === origin ? null : notice);
    sendingChats.current.add(chatKey);
    showSending(origin);
    let id = origin;
    const key = voiceTurn && /^[a-f0-9]{32}$/i.test(voiceRequestId) ? voiceRequestId : requestId();
    try {
      if (!id) {
        const created = await agentApi.create(voiceTurn ? { timeout: 60_000 } : undefined);
        if (canSubmit && !canSubmit()) return false;
        id = created.conversation_id;
        if (!id) throw new Error('Missing conversation ID.');
        if (selected.current === origin) {
          selected.current = id;
          rememberAgentChat(id);
          setActiveId(id);
        }
      }
      if (canSubmit && !canSubmit()) return false;
      if (!origin) sendingChats.current.delete(chatKey);
      sendingChats.current.add(id);
      showSending(id);
      const at = new Date().toISOString();
      showMessages(id, [
        ...(messageCache.current.get(id) || toMessages(detailCache.current.get(id))),
        { id: `${key}-user`, role: 'user', text: message, at, attachments, conversationId: id },
        { id: `${key}-agent`, role: 'assistant', text: '', status: 'queued', at },
      ]);
      return await deliver({ conversationId: id, message, requestId: key, attachments, voiceTurn });
    } catch (error) {
      const code = error?.response?.data?.errorCode;
      if (expiredApproval && error.response?.status === 409) {
        if (id) removeOptimistic(id, key);
        throw Object.assign(new Error('The agent still has this expired proposal open. Continue in a new chat with your draft.'), { code: 'EXPIRED_PROPOSAL_BLOCKED' });
      }
      const message = waitingPaused && ['RUN_PENDING', 'CONSENT_REQUIRED'].includes(code)
        ? 'The previous change is still awaiting confirmation. Check its status before sending another message in this chat.'
        : publicError(error);
      if (id) showMessages(id, [...(messageCache.current.get(id) || []).filter((entry) => entry.id !== `${key}-user` && entry.id !== `${key}-agent`), { id: `${key}-error`, role: 'assistant', text: message, at: new Date().toISOString(), error: true }]);
      throw new Error(message);
    } finally {
      sendingChats.current.delete(id || chatKey);
      showSending(id || origin);
    }
  }, [reopenApproval]);

  return { conversations, activeId, messages, sending, lockReason, uncertain: deliveries.get(activeId), retryUncertain, discardUncertain,
    imageNotice, dismissImageNotice: () => setImageNotice(null), historyLoading, historyError, threadLoading, threadError,
    newChat, selectChat, refreshList, deleteChat, renameChat, send, approval, hasPendingApproval, decisionError, dismissApproval, reopenApproval, decide, recover, stop, closeNvrApproval, clearExpiredApproval };
}
