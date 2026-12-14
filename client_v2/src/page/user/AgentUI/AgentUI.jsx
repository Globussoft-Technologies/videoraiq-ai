import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CircleAlert, X } from 'lucide-react';
import { MessageSquare, Mic } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAgentConversations } from './useAgentConversations';
import { useAgentVoice } from './useAgentVoice';
import { useTheme } from '@/theme/ThemeContext';
import { useApi } from '@/hooks/useApi';
import { usePermissions } from '@/context/PermissionContext';
import { isLocalSetup } from '@/utils/jwt';
import { getNvrs } from '@/helpers/configure';
import AgentNvrForm from './AgentNvrForm';
import CommandPanel from './CommandPanel';
import { commandName, localCommands, visibleCommands } from './slashCommands';
import { hasRtspUrl } from './nvrIntent';
import { credentialKind } from './credentialGuard';
import { getChatImageLimits } from './chatImageFiles';
import { getRoles } from '@/helpers/administer';
import { getDepartments, getLocations } from '@/helpers/monitoring';
import { timings } from './data';
import ChatHistorySidebar from './ChatHistorySidebar';
import Header from './Header';
import Hero from './Hero';
import LiveStats from './LiveStats';
import ChatLog from './ChatLog';
import ApprovalDialog from './ApprovalDialog';
import ChatInput, { clearNewChatDraft, copyDraftToNewChat } from './ChatInput';
import VoicePanel from './VoicePanel';
import Toasts from './Toasts';
import { agentApi } from './agentApi';
import { saveBlob } from './downloadUtils.js';
import { useAgentDashboardMetrics } from './useAgentDashboardMetrics';
import CapabilitiesDrawer from './CapabilitiesDrawer';
import './AgentUI.css';

const MODE_KEY = 'videora_agent_sidebar_mode';
const NARROW_PX = 820;
const readMode = () => { try { const saved = localStorage.getItem(MODE_KEY); return ['collapsed', 'compact', 'full'].includes(saved) ? saved : 'full'; } catch { return 'full'; } };

export default function AgentUI(props) {
  return <LiveAgentUI {...props} />;
}

function LiveAgentUI({ mode = 'full', onClose, onExpand, panelPosition, onPanelPointerDown, initialChatId }) {
  const navigate = useNavigate();
  const location = useLocation();
  const compact = mode === 'compact';
  const expandedSelection = compact ? undefined : location.state?.agentExpandedChatId;
  const { conversations, activeId, messages, sending, lockReason, uncertain, retryUncertain, discardUncertain, imageNotice, dismissImageNotice, historyLoading, historyError: historyApiError, threadLoading, threadError, newChat, selectChat, refreshList, deleteChat, renameChat, send, approval, hasPendingApproval, decisionError, dismissApproval, reopenApproval, decide, recover, stop, closeNvrApproval, clearExpiredApproval } = useAgentConversations({ loadHistory: !compact, restoreChat: !compact && expandedSelection === undefined, initialChatId: compact ? initialChatId : expandedSelection });
  const { channels, refreshChannels, cameras, detections, incidents, cameraBars, detectionBars, analyticsReady } = useAgentDashboardMetrics();
  const { permissions } = usePermissions();
  const canAddNvr = permissions?.NVR?.create === true && !isLocalSetup() && import.meta.env.VITE_KHANBAS !== 'true';
  const [nvrSetup, setNvrSetup] = useState(null);
  const [commandResult, setCommandResult] = useState(null);
  const [remoteCommands, setRemoteCommands] = useState([]);
  const [imageLimits, setImageLimits] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    agentApi.capabilities(controller.signal).then((result) => {
      if (!controller.signal.aborted) setImageLimits(getChatImageLimits((result?.body || result)?.chat_images));
    }).catch(() => {});
    return () => controller.abort();
  }, []);
  useEffect(() => { if (imageNotice?.kind === 'disabled') setImageLimits(null); }, [imageNotice]);
  const commandPending = useRef(false);
  const retryCommand = useRef(null);
  const needsDeviceNames = hasPendingApproval || messages.some((message) => message.role === 'assistant' && (
    /\b[0-9a-f]{24}\b/i.test(message.text)
    || /\b(?:channel|camera|nvr|record|device)s?\s+ids?\b/i.test(message.text)
  ));
  const { data: nvrInventory, refetch: refreshNvrs } = useApi(() => getNvrs(0, 500), [], { enabled: needsDeviceNames });
  const needsAdminNames = Boolean(approval?.proposals?.some((proposal) => proposal.kind === 'admin'));
  const { data: adminNames } = useApi(async () => {
    const results = await Promise.allSettled([getRoles(0, 200), getDepartments({ limit: 200 }), getLocations(0, 200)]);
    return { roles: results[0].status === 'fulfilled' ? results[0].value.roles : [], departments: results[1].status === 'fulfilled' ? results[1].value : [], locations: results[2].status === 'fulfilled' ? results[2].value : [] };
  }, [], { enabled: needsAdminNames });
  const entityNames = useMemo(() => {
    const names = new Map();
    const idValue = (value) => {
      if (!value) return '';
      if (typeof value === 'object') return value._id || value.id || value.channelId || value.nvrId || '';
      return value;
    };
    const add = (id, name) => {
      const label = String(name || '').trim();
      const normalizedId = idValue(id);
      if (normalizedId && label && !/^[0-9a-f]{24}$/i.test(label)) names.set(String(normalizedId).toLowerCase(), label);
    };
    (nvrInventory?.nvrs || []).forEach((nvr) => add(nvr._id || nvr.id || nvr.nvrId, nvr.nvrName || nvr.name || nvr.label));
    channels.forEach((channel) => {
      add(channel._id || channel.id || channel.channelId || channel.cameraId || channel.localChannelId || channel.dbId, channel.customName || channel.name || channel.channelName || channel.aliasName || channel.label);
      const nvr = channel.nvrId || channel.nvr || channel.nvrData;
      if (nvr && typeof nvr === 'object') add(nvr._id || nvr.id || nvr.nvrId, nvr.nvrName || nvr.name || nvr.label);
    });
    (adminNames?.roles || []).forEach((role) => add(role._id || role.id, role.roleName || role.name));
    (adminNames?.departments || []).forEach((department) => add(department._id || department.id, department.departmentName || department.name));
    (adminNames?.locations || []).forEach((place) => add(place._id || place.id, place.locationName || place.name));
    return names;
  }, [nvrInventory, channels, adminNames]);
  const { theme } = useTheme();
  const rootRef = useRef(null);
  const [panelWidth, setPanelWidth] = useState(() => typeof window === 'undefined' ? 9999 : window.innerWidth);
  const isNarrow = compact || panelWidth < NARROW_PX;
  const [sidebarMode, setSidebarMode] = useState(readMode);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [popupHistoryLoading, setPopupHistoryLoading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [capabilitiesOpen, setCapabilitiesOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [voiceView, setVoiceView] = useState(false);
  const [composerVersion, setComposerVersion] = useState(0);
  const [showAnalyticsStatus, setShowAnalyticsStatus] = useState(false);
  const [activeCard, setActiveCard] = useState(-1);
  const [toasts, setToasts] = useState([]);
  const toastTimers = useRef(new Set());
  const [approvalNow, setApprovalNow] = useState(Date.now());
  useEffect(() => {
    if (!hasPendingApproval) return undefined;
    const timer = window.setInterval(() => setApprovalNow(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, [hasPendingApproval]);
  const latestAssistant = [...messages].reverse().find((message) => message.role === 'assistant' && (!message.error || message.runId));
  const proposalExpiry = Date.parse(latestAssistant?.proposal?.expiresAt);
  const expiredProposal = hasPendingApproval && latestAssistant?.status === 'approval_required'
    && Number.isFinite(proposalExpiry) && proposalExpiry <= approvalNow;
  const expiredActionId = expiredProposal ? latestAssistant.proposal?.actionId : undefined;
  const nvrApproval = approval?.proposals?.find((proposal) => proposal.kind === 'nvr' || proposal.proposal?.kind === 'nvr');
  const latestIsNvr = latestAssistant?.proposal?.kind === 'nvr';
  const chatImageNotice = imageNotice?.conversationId === activeId ? imageNotice : null;
  const imageNvrApproval = Boolean(chatImageNotice?.runId && chatImageNotice.runId === approval?.runId);
  const expiryRequest = useRef(null);
  const [expiryState, setExpiryState] = useState(null);
  const expiryStatus = expiryState?.actionId === expiredActionId ? expiryState : null;
  const continueExpiredChat = useCallback(async (actionId, isNvr = false) => {
    if (expiryRequest.current?.actionId === actionId) return expiryRequest.current.promise;
    setExpiryState({ actionId, busy: true });
    const promise = isNvr ? closeNvrApproval(actionId) : clearExpiredApproval(actionId);
    const request = { actionId, promise };
    expiryRequest.current = request;
    try { await promise; }
    catch (error) {
      if (expiryRequest.current === request) setExpiryState({ actionId, error: error.response ? 'Could not refresh the proposal status. Try again.' : error.message });
      throw error;
    } finally {
      if (expiryRequest.current === request) {
        expiryRequest.current = null;
        setExpiryState((state) => state?.actionId === actionId && state.busy ? null : state);
      }
    }
  }, [clearExpiredApproval, closeNvrApproval]);
  useEffect(() => {
    if (expiredActionId && !nvrApproval) void continueExpiredChat(expiredActionId, latestIsNvr).catch(() => {});
  }, [expiredActionId, nvrApproval, latestIsNvr, continueExpiredChat]);
  const showInputToast = (message) => {
    const id = crypto.randomUUID();
    setToasts((current) => [...current.slice(-1), { id, text: message, type: 'error' }]);
    const exit = window.setTimeout(() => setToasts((current) => current.map((toast) => toast.id === id ? { ...toast, exiting: true } : toast)), timings.toastVisible);
    const remove = window.setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), timings.toastVisible + timings.toastExit);
    toastTimers.current.add(exit);
    toastTimers.current.add(remove);
  };
  useEffect(() => { if (threadError) showInputToast(threadError); }, [threadError]);
  useEffect(() => { if (historyError || historyApiError) showInputToast(historyError || historyApiError); }, [historyError, historyApiError]);

  const composerLock = uncertain ? 'Retry or discard the pending message to continue.'
    : expiredProposal && expiryStatus?.busy ? 'Checking the expired proposal…' : expiredProposal ? 'Send is unavailable in this chat.' : lockReason;
  const routeNvrRequest = (text) => {
    const kind = credentialKind(text);
    if (kind === 'account') {
      showInputToast('Message withheld from chat. Keep account passwords, API keys, tokens, and verification codes out of chat.');
      return true;
    }
    if (kind !== 'nvr') return false;
    const setupMode = hasRtspUrl(text) ? 'direct' : 'discover';
    if (canAddNvr) setNvrSetup({ mode: setupMode, withheld: kind === 'nvr' });
    else showInputToast('Adding NVRs is unavailable for this account or setup.');
    return true;
  };
  const refreshNvrInventory = () => {
    if (needsDeviceNames) refreshNvrs();
    refreshChannels();
    window.dispatchEvent(new Event('nvr-cameras-changed'));
  };
  const voice = useAgentVoice({
    activeId, messages, sending, lockReason: composerLock, uncertain,
    blocked: threadLoading || hasPendingApproval || Boolean(nvrSetup), send,
    onNvrRequest: (text) => {
      if (routeNvrRequest(text)) return true;
      if (commandName(text) === null) return false;
      runCommand(text);
      return true;
    },
    onToast: showInputToast,
  });
  const endVoice = voice.end;
  const showChat = () => {
    endVoice();
    setVoiceView(false);
  };
  const openChat = (id) => {
    if (id !== activeId) endVoice();
    return selectChat(id);
  };

  const changeMode = (mode) => { setSidebarMode(mode); try { localStorage.setItem(MODE_KEY, mode); } catch { /* The layout still works without storage. */ } };
  const closeMobile = useCallback(() => setMobileOpen(false), []);
  const toggleSidebar = () => {
    if (!isNarrow) {
      changeMode(sidebarMode === 'collapsed' ? 'full' : 'collapsed');
      return;
    }
    setMobileOpen(!mobileOpen);
    if (compact && !mobileOpen && !popupHistoryLoading) {
      setPopupHistoryLoading(true);
      refreshList()
        .catch(() => showInputToast('Could not load conversations. Try again.'))
        .finally(() => setPopupHistoryLoading(false));
    }
  };
  const startNew = useCallback(async (keepDraft) => { try { endVoice(); if (keepDraft === true) copyDraftToNewChat(activeId); else clearNewChatDraft(); await newChat(); setComposerVersion((version) => version + 1); setHistoryError(''); } catch { setHistoryError('Could not create a conversation. Try again.'); } }, [activeId, endVoice, newChat]);
  useEffect(() => {
    const onShortcut = (event) => {
      if (event.ctrlKey && event.altKey && !event.shiftKey && !event.metaKey && !event.repeat && event.code === 'KeyN') {
        event.preventDefault();
        startNew();
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [startNew]);
  const confirmDelete = async () => { if (!deleteTarget) return; setDeleting(true); try { await deleteChat(deleteTarget.id); setDeleteTarget(null); setHistoryError(''); } catch (error) { setHistoryError(error?.response?.data?.body?.message || 'Could not delete the conversation. Try again.'); } finally { setDeleting(false); } };
  const rename = async (id, title) => { try { await renameChat(id, title); setHistoryError(''); } catch (error) { setHistoryError(error?.response?.data?.body?.message || 'Could not rename the conversation. Try again.'); throw error; } };
  const commands = visibleCommands(remoteCommands.length ? remoteCommands : localCommands)
    .filter((entry) => canAddNvr || entry.name !== 'add_nvr');
  useEffect(() => {
    let active = true;
    agentApi.commands().then((result) => {
      if (active && Array.isArray(result?.commands)) setRemoteCommands(result.commands.filter((entry) => typeof entry?.name === 'string'));
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  const runCommand = async (text) => {
    if (commandPending.current) {
      showInputToast('Wait for the current command to finish.');
      return true;
    }
    commandPending.current = true;
    const name = commandName(text);
    let id = activeId;
    try {
      if (name === 'status') {
        showInputToast('Use /help to see available commands.');
        return true;
      }
      if (name === 'export') {
        if (id) setCommandResult({ command: 'export', conversationId: id });
        else showInputToast('Open a conversation before exporting.');
        return true;
      }
      if (name === 'compact' && !id) {
        showInputToast('Open a conversation before summarizing earlier messages.');
        return true;
      }
      if (name === 'new' || name === 'clear') {
        await startNew();
        setCommandResult(null);
        return true;
      }
      if (name === 'delete') {
        if (id) setDeleteTarget({ id });
        else showInputToast('Open a chat before using /delete.');
        return true;
      }
      if (name === 'stop') {
        const running = [...messages].reverse().find((message) => message.role === 'assistant'
          && message.runId && ['queued', 'running', 'verification_pending'].includes(message.status));
        if (running) await stop(running.runId);
        else showInputToast('There is no active run to stop.');
        return true;
      }
      if (!id && (['add_nvr', 'add-nvr', 'addnvr', 'cameras', 'license', 'licence'].includes(name) || (name === 'report' && /\s+\S/.test(text.trim())))) {
        const created = await agentApi.create();
        id = created.conversation_id || created.id;
        if (!id) throw new Error('Could not start a conversation for this command.');
        await selectChat(id);
        refreshList().catch(() => {});
      }
      const command = text.trim();
      const previous = retryCommand.current;
      const requestId = previous && previous.id === id && previous.command === command
        ? previous.requestId : crypto.randomUUID().replaceAll('-', '');
      retryCommand.current = { id, command, requestId };
      const result = await agentApi.command(id, command, requestId);
      retryCommand.current = null;
      if (result.withheld) {
        showInputToast('Command withheld from chat. Enter recorder credentials only in the NVR form.');
      } else if (result.ok && (result.run_id || result.conversation_id || name === 'rename' || name === 'compact')) {
        setCommandResult(name === 'compact' ? { ...result, command: 'compact' } : null);
        await selectChat(result.conversation_id || id);
        refreshList().catch(() => {});
      } else {
        setCommandResult({ ...result, command: result.command || name, conversationId: id,
          ...(name === 'help' && !result.commands?.length ? { commands } : {}) });
      }
    } catch (failure) {
      if (failure?.response?.status < 500) retryCommand.current = null;
      if (name === 'help' && [404, 405, 501].includes(failure?.response?.status)) {
        setCommandResult({ command: 'help', commands });
      } else {
        showInputToast(failure?.response?.data?.message || failure.message || 'Could not run the command.');
      }
    } finally {
      commandPending.current = false;
    }
    return true;
  };
  const ask = (question, options) => {
    endVoice();
    return routeNvrRequest(question) || (commandName(question) !== null ? runCommand(question) : send(question, options).catch((error) => {
      if (error.code === 'EXPIRED_PROPOSAL_BLOCKED' && expiredActionId) setExpiryState({ actionId: expiredActionId, error: error.message });
      throw error;
    }));
  };
  const imageNoticeText = chatImageNotice && ({
    nvr: 'The image contains recorder login details. Use the secure Add NVR form to review and enter them.',
    account: 'The image appears to contain an account password, token, or verification code. The agent held it back.',
    identity: 'The image appears to show an identity document or bank card. The agent held it back.',
    'addresses-covered': 'The agent covered network addresses before processing the image.',
    disabled: 'Image uploads are currently unavailable.',
  }[chatImageNotice.kind] || 'The agent held back the image.');
  const downloadCommandExport = async (format) => {
    if (!commandResult?.conversationId) return;
    try {
      if (format === 'md') {
        const blob = await agentApi.exportConversation(commandResult.conversationId, 'md');
        saveBlob(blob, 'chat.md');
        return;
      }
      const chat = await agentApi.get(commandResult.conversationId);
      const { downloadConversationPdf } = await import('./conversationExport');
      await downloadConversationPdf(chat);
    } catch {
      showInputToast('Could not download this chat.');
    }
  };
  const closeAgent = () => { endVoice(); if (onClose) onClose(); else navigate(location.state?.agentReturnTo || '/dashboard', { state: { agentOpenCompact: false } }); };
  const toggleExpand = () => {
    endVoice();
    if (compact) { onExpand?.(activeId); return; }
    navigate(location.state?.agentReturnTo || '/dashboard', { state: { agentOpenCompact: true, agentCompactChatId: activeId } });
  };

  useEffect(() => {
    const element = rootRef.current;
    if (!element) return undefined;
    const updateWidth = () => setPanelWidth(element.getBoundingClientRect().width);
    updateWidth();
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', updateWidth); return () => window.removeEventListener('resize', updateWidth); }
    const observer = new ResizeObserver(updateWidth);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { if (!isNarrow) setMobileOpen(false); }, [isNarrow]);
  useEffect(() => { if (isNarrow || compact) setCapabilitiesOpen(false); }, [isNarrow, compact]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      if (capabilitiesOpen) setCapabilitiesOpen(false);
      else if (deleteTarget && !deleting) setDeleteTarget(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [capabilitiesOpen, deleteTarget, deleting]);

  useEffect(() => { if (!analyticsReady) return undefined; const id = window.setInterval(() => setShowAnalyticsStatus((current) => !current), timings.ticker); return () => window.clearInterval(id); }, [analyticsReady]);
  useEffect(() => { const id = window.setInterval(() => setActiveCard((current) => (current + 1) % 4), timings.card); return () => window.clearInterval(id); }, []);
  useEffect(() => () => { toastTimers.current.forEach(window.clearTimeout); }, []);

  const switchInSidebar = !compact && (isNarrow ? mobileOpen : sidebarMode !== 'collapsed');
  const conversationSwitch = null;
  /* Temporarily hide the Text chat / Voice switcher in every layout.
  const conversationSwitch = (
    <div className="agent-conversation-switch" role="group" aria-label="Conversation mode">
      <button type="button" title="Text chat" aria-pressed={!voiceView} onClick={() => { showChat(); closeMobile(); }}><MessageSquare size={15} aria-hidden="true" /><span className={compact ? 'sr-only' : undefined}>Text chat</span></button>
      <button type="button" title="Voice" aria-pressed={voiceView} onClick={() => { setVoiceView(true); closeMobile(); }}><Mic size={15} aria-hidden="true" /><span className={compact ? 'sr-only' : undefined}>Voice</span></button>
    </div>
  );
*/

  return <div ref={rootRef} className={`agent-ui agent-workspace ${messages.length ? 'agent-has-thread' : ''} ${compact ? 'agent-compact' : ''} ${isNarrow ? 'agent-narrow' : ''}`} data-agent-theme={theme} style={compact ? panelPosition : undefined}>
    <div className="agent-glow agent-g1" /><div className="agent-glow agent-g2" />
    <svg className="agent-watermark" viewBox="0 0 100 100" aria-hidden="true"><path d="M10 15 50 85 90 15" fill="none" stroke="var(--ac, #6a2fe0)" strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" /></svg>
    {(!compact || mobileOpen) && <ChatHistorySidebar conversationSwitch={switchInSidebar ? conversationSwitch : null} mode={compact ? 'full' : sidebarMode} mobileOpen={mobileOpen} isNarrow={isNarrow} onModeChange={changeMode} onToggle={toggleSidebar} onMobileClose={closeMobile} conversations={conversations} activeId={activeId} onSelect={openChat} onNew={startNew} onRename={rename} onDelete={setDeleteTarget} loading={compact ? popupHistoryLoading : historyLoading} onError={showInputToast} getConversation={agentApi.get} />}
    <main className="agent-main">
      <div className="agent-main-content">
        <div className="agent-page-header"><Header compact={compact} conversationSwitch={compact ? conversationSwitch : null} sidebarCollapsed={sidebarMode === 'collapsed' && !isNarrow && !mobileOpen} historyOpen={mobileOpen} onToggleSidebar={toggleSidebar} onToggleExpand={toggleExpand} onNew={startNew} onClose={closeAgent} onPanelPointerDown={onPanelPointerDown} /></div>
        <div className={`agent-app ${voiceView ? 'agent-voice-app' : ''} ${capabilitiesOpen ? 'show-capabilities' : ''}`}>{capabilitiesOpen && !isNarrow && !compact && <CapabilitiesDrawer onClose={() => setCapabilitiesOpen(false)} theme={theme} />}
          {!compact && !switchInSidebar && conversationSwitch}
          {voiceView ? <VoicePanel voice={voice} onShowChat={showChat} busy={sending || threadLoading || hasPendingApproval} lockReason={composerLock} />
            : threadLoading ? <div className="agent-thread-state" role="status">Loading conversation…</div> : messages.length ? <ChatLog messages={messages} sending={sending} onSend={ask} onRecover={(id) => recover(id).catch((error) => showInputToast(error.message))} onStop={(id) => stop(id).catch((error) => showInputToast(error.message))} onReview={reopenApproval} entityNames={entityNames} theme={theme} /> : <div className="agent-home-content"><Hero ticker={analyticsReady && showAnalyticsStatus ? 'Analytics report refreshed' : cameras === null ? 'Checking camera status…' : `Monitoring ${cameras} cameras live`} activeCard={activeCard} onAsk={ask} /><LiveStats cameras={cameras} detections={detections} incidents={incidents} cameraBars={cameraBars} detectionBars={detectionBars} /></div>}
          {uncertain && <div className="agent-pending-notice agent-delivery-notice" role="alert"><span className="agent-pending-icon"><CircleAlert size={17} /></span><span className="agent-pending-copy"><strong>{uncertain.problem === 'refused' ? 'Images waiting to send' : 'Message delivery uncertain'}</strong><small>{uncertain.error || 'Retry uses the same message ID.'}</small></span><span className="agent-delivery-actions"><button type="button" disabled={sending} onClick={() => retryUncertain().catch((error) => showInputToast(error.message))}>{sending ? 'Retrying…' : 'Retry'}</button><button type="button" disabled={sending} onClick={discardUncertain}>Discard</button></span></div>}
          {chatImageNotice && !voiceView && <div className="agent-pending-notice" role="status">
            <span className="agent-pending-icon"><CircleAlert size={16} /></span>
            <span className="agent-pending-copy">{imageNoticeText}</span>
            <button type="button" aria-label="Dismiss image notice" onClick={dismissImageNotice}><X size={16} /></button>
          </div>}
          {hasPendingApproval && !approval && <div className="agent-pending-notice" role="status"><span className="agent-pending-icon"><CircleAlert size={16} /></span><span className="agent-pending-copy"><strong>{expiredProposal ? 'Proposal expired' : 'Change awaiting review'}</strong><small>{expiredProposal ? (expiryStatus?.error ? 'This chat is still locked. Start a new chat to keep your message and attachments.' : 'Check whether this chat can accept new messages.') : 'Nothing has changed yet.'}</small></span>{expiryStatus?.error ? <button type="button" onClick={() => startNew(true)}>New chat</button> : <button type="button" disabled={Boolean(expiryStatus?.busy)} onClick={expiredProposal ? () => continueExpiredChat(expiredActionId, latestIsNvr).catch(() => {}) : reopenApproval}>{expiredProposal ? (expiryStatus?.busy ? 'Checking…' : 'Check chat status') : 'Review'} <ArrowRight size={14} /></button>}</div>}{!voiceView && (!activeId || !threadLoading) && <ChatInput key={`${activeId || 'new'}-${composerVersion}`} onSend={ask} sending={sending} lockReason={composerLock} submissionLocked={expiredProposal} conversationId={activeId} commands={commands} imageLimits={imageLimits} onToast={showInputToast} />}</div>
      </div>
    </main>
    <Toasts items={toasts} />
    {commandResult && <CommandPanel key={commandResult.command} result={commandResult} onClose={() => setCommandResult(null)}
      onOpenChat={(id) => { setCommandResult(null); openChat(id); }}
      onDownload={downloadCommandExport} onReport={(command) => { setCommandResult(null); runCommand(command); }} />}
    {nvrSetup && canAddNvr && <AgentNvrForm initialMode={nvrSetup.mode} withheld={nvrSetup.withheld} onClose={() => setNvrSetup(null)} onChanged={refreshNvrInventory} />}
    {nvrApproval ? <AgentNvrForm key={nvrApproval.actionId}
      actionId={nvrApproval.actionId} withheld={imageNvrApproval} prefill={imageNvrApproval ? chatImageNotice.prefill : undefined}
      onDismiss={() => { if (imageNvrApproval) dismissImageNotice(); dismissApproval(nvrApproval.actionId); }}
      onClose={async (completed) => { await closeNvrApproval(nvrApproval.actionId, completed); if (imageNvrApproval) dismissImageNotice(); }}
      onChanged={refreshNvrInventory} /> : <ApprovalDialog approval={approval} error={decisionError} entityNames={entityNames} onDecide={decide} onClose={dismissApproval} onEndVoice={voice.status ? endVoice : undefined} onContinueExpired={continueExpiredChat} theme={theme} />}
    {deleteTarget && <div className="agent-confirm-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setDeleteTarget(null); }}><div className="agent-confirm" role="alertdialog" aria-modal="true" aria-labelledby="agent-delete-title" aria-describedby="agent-delete-desc"><button className="agent-confirm-close" type="button" aria-label="Cancel delete" onClick={() => setDeleteTarget(null)}><X size={17} /></button><h2 id="agent-delete-title">Delete conversation?</h2><p id="agent-delete-desc">This chat will be removed from your history, and you won’t be able to open it again here.</p><div><button type="button" onClick={() => setDeleteTarget(null)} disabled={deleting}>Cancel</button><button type="button" onClick={confirmDelete} disabled={deleting}>{deleting ? 'Deleting…' : 'Delete'}</button></div></div></div>}
  </div>;
}
