import React, { useEffect, useRef, useState } from 'react';
import { Bot, CalendarDays, MessageCircle, Minus, Send, Sparkles, Store, Trash2, X } from 'lucide-react';
import apiClient from './api/axios.js';
import { useLanguage } from './language.js';
import './aiChatWidget.css';

const copy = {
  en: {
    open: 'Chat with EventHub AI',
    title: 'EventHub AI',
    subtitle: 'Event planning assistant',
    welcomeTitle: 'How can I help?',
    checking: 'Checking service',
    configured: 'Configured',
    online: 'Online',
    offline: 'Offline',
    placeholder: 'Ask about events, vendors, or planning…',
    send: 'Send message',
    sending: 'Sending message',
    close: 'Close chat',
    minimize: 'Minimize chat',
    clear: 'Clear conversation',
    you: 'You',
    assistant: 'EventHub AI',
    welcome: 'Hi! I can help you explore real EventHub events, verified vendors, services, and event-planning steps.',
    empty: 'No messages yet. Choose a question or tell me what you are planning.',
    suggestions: ['Find events near me', 'Find a vendor or service', 'How do bookings work?', 'Help me plan an event'],
    events: 'Browse events',
    vendors: 'Find vendors',
    services: 'Browse services',
    failed: 'I could not get a response right now. Please try again shortly.',
    noProvider: 'AI chat is temporarily unavailable. Please try again later.',
    unconfigured: 'EventHub AI is not available right now. Please try again later.',
    placeholderKey: 'The EventHub AI service is not fully configured on the server. Please try again later or contact support.',
    retry: 'Retry',
    rateLimited: 'Too many chat requests. Please wait a minute and try again.',
    timedOut: 'The chat took too long to respond. Please try again.',
    networkError: 'Could not reach EventHub AI. Check your connection and try again.',
    links: 'Explore on EventHub',
  },
  am: {
    open: 'ከEventHub AI ጋር ይወያዩ',
    title: 'EventHub AI',
    subtitle: 'የዝግጅት እቅድ ረዳት',
    welcomeTitle: 'እንዴት ልርዳዎት?',
    checking: 'አገልግሎቱን በመፈተሽ ላይ',
    configured: 'ተዘጋጅቷል',
    online: 'የበራ',
    offline: 'ከመስመር ውጭ',
    placeholder: 'ስለ ዝግጅቶች፣ አቅራቢዎች ወይም ዕቅድ ይጠይቁ…',
    send: 'መልዕክት ይላኩ',
    sending: 'በመላክ ላይ',
    close: 'ውይይቱን ዝጋ',
    minimize: 'ውይይቱን አሳንስ',
    clear: 'ውይይቱን አጽዳ',
    you: 'እርስዎ',
    assistant: 'EventHub AI',
    welcome: 'ሰላም! በEventHub ያሉ ዝግጅቶችን፣ የተረጋገጡ አቅራቢዎችን፣ አገልግሎቶችን እና የዝግጅት እቅድ ሂደቶችን እንዲያገኙ እረዳዎታለሁ።',
    empty: 'ገና መልዕክቶች የሉም። ጥያቄ ይምረጡ ወይም ምን እንደሚያዘጋጁ ይንገሩኝ።',
    suggestions: ['በአቅራቢያዬ ያሉ ዝግጅቶችን ፈልግ', 'አቅራቢ ወይም አገልግሎት ፈልግ', 'የቦታ ማስያዣ ሂደቱ እንዴት ነው?', 'ዝግጅት እንዳዘጋጅ እርዳኝ'],
    events: 'ዝግጅቶችን ይመልከቱ',
    vendors: 'አቅራቢዎችን ያግኙ',
    services: 'አገልግሎቶችን ይመልከቱ',
    failed: 'አሁን ምላሽ ማግኘት አልቻልኩም። እባክዎ ቆይተው ይሞክሩ።',
    noProvider: 'የAI ውይይት ለጊዜው አይገኝም። እባክዎ ቆይተው ይሞክሩ።',
    unconfigured: 'EventHub AI በዚህ ጊዜ አይገኝም። እባክዎ ቆይተው እንደገና ይሞክሩ።',
    placeholderKey: 'የEventHub AI አገልግሎት በአገልጋዩ ላይ ሙሉ በሙሉ አልተዋቀረም። እባክዎ ቆይተው ይሞክሩ ወይም ድጋፍን ያነጋግሩ።',
    retry: 'እንደገና ይሞክሩ',
    rateLimited: 'ብዙ የውይይት ጥያቄዎች ተልከዋል። እባክዎ አንድ ደቂቃ ጠብቀው ይሞክሩ።',
    timedOut: 'ውይይቱ ምላሽ ለመስጠት ብዙ ጊዜ ወስዷል። እባክዎ እንደገና ይሞክሩ።',
    networkError: 'ከEventHub AI ጋር መገናኘት አልተቻለም። ግንኙነትዎን ያረጋግጡ እና እንደገና ይሞክሩ።',
    links: 'በEventHub ይመልከቱ',
  },
};

function readMessages(key) {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(key) || '[]');
    return Array.isArray(stored) ? stored.slice(-40).filter((item) => (
      item && ['user', 'assistant'].includes(item.role) && typeof item.content === 'string'
    )) : [];
  } catch {
    return [];
  }
}

function createMessage(role, content, references = []) {
  return { id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, role, content, references, createdAt: new Date().toISOString() };
}

function formatTime(date, language) {
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return '';
  return new Intl.DateTimeFormat(language === 'am' ? 'am-ET' : 'en-US', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(parsed);
}

export default function AIChatWidget({ user, onNavigate }) {
  const language = useLanguage();
  const text = copy[language === 'am' ? 'am' : 'en'];
  const storageKey = `eventhub-ai-widget:${user?.id || 'visitor'}`;
  const [messages, setMessages] = useState([]);
  const [hydratedKey, setHydratedKey] = useState('');
  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState('checking');
  const [providerConfigured, setProviderConfigured] = useState(null);
  const [placeholderKeyDetected, setPlaceholderKeyDetected] = useState(false);
  const [error, setError] = useState('');
  const [retryPrompt, setRetryPrompt] = useState('');
  const inputRef = useRef(null);
  const scrollRef = useRef(null);
  const requestController = useRef(null);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  async function refreshStatus() {
    setStatus('checking');
    try {
      const response = await apiClient.get('/ai/health', { timeout: 7000 });
      setProviderConfigured(response.data?.configured === true);
      setPlaceholderKeyDetected(response.data?.placeholderKeyDetected === true);
      setStatus(response.data?.online === true ? 'online' : 'offline');
    } catch {
      setProviderConfigured(null);
      setPlaceholderKeyDetected(false);
      setStatus('offline');
    }
  }

  useEffect(() => {
    setHydratedKey('');
    setMessages(readMessages(storageKey));
    setHydratedKey(storageKey);
  }, [storageKey]);

  useEffect(() => {
    if (hydratedKey !== storageKey) return;
    try {
      window.sessionStorage.setItem(storageKey, JSON.stringify(messages.slice(-40)));
    } catch (issue) {
      console.error('AI chat session could not be saved:', issue);
    }
  }, [messages, hydratedKey, storageKey]);

  useEffect(() => {
    if (open) void refreshStatus();
  }, [open]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, sending, open, minimized]);

  async function sendMessage(event, selectedText = draft, { retry = false } = {}) {
    event?.preventDefault();
    const message = selectedText.trim();
    if (!message || message.length > 1000 || sending || status === 'checking' || providerConfigured === false) return;
    const previousMessages = messagesRef.current;
    if (!retry) setMessages((current) => [...current, createMessage('user', message)]);
    setDraft('');
    setError('');
    setSending(true);
    const controller = new AbortController();
    requestController.current = controller;
    try {
      const priorMessages = retry
        && previousMessages.at(-1)?.role === 'user'
        && previousMessages.at(-1)?.content === message
        ? previousMessages.slice(0, -1)
        : previousMessages;
      const history = priorMessages.slice(-(9));
      const response = await apiClient.post('/ai/chat', {
        messages: [...history.map(({ role, content }) => ({ role, content: content.slice(0, 1000) })), { role: 'user', content: message }],
        language,
      }, { timeout: 35000, signal: controller.signal });
      const reply = response.data?.reply;
      if (typeof reply !== 'string' || !reply.trim()) {
        throw new Error('The AI response was empty.');
      }
      setMessages((current) => [...current, createMessage('assistant', reply)]);
      setStatus('online');
      setRetryPrompt('');
    } catch (issue) {
      if (issue.code !== 'ERR_CANCELED') {
        setRetryPrompt(message);
        const timedOut = issue.status === 504 || issue.code === 'ECONNABORTED' || issue.code === 'ETIMEDOUT';
        setError(issue.status === 429
          ? text.rateLimited
          : timedOut
            ? text.timedOut
            : issue.status === 503
              ? issue.message || text.noProvider
              : !issue.status
                ? text.networkError
                : issue.message || text.failed);
        void refreshStatus();
      }
    } finally {
      if (requestController.current === controller) {
        requestController.current = null;
        setSending(false);
        inputRef.current?.focus();
      }
    }
  }

  function clearConversation() {
    requestController.current?.abort();
    requestController.current = null;
    messagesRef.current = [];
    setMessages([]);
    setError('');
    setRetryPrompt('');
    setSending(false);
    try {
      window.sessionStorage.removeItem(storageKey);
    } catch (issue) {
      console.error('AI chat session could not be cleared:', issue);
    }
  }

  const statusText = status === 'checking' ? text.checking : status === 'online' ? text.online : text.offline;

  return <div className="ai-chat-widget fixed bottom-6 right-6 z-50">
    {open && <section id="ai-widget-panel" className={`ai-widget-panel ${minimized ? 'is-minimized' : ''}`} role="dialog" aria-modal="false" aria-label={text.title}>
      <header className="ai-widget-header">
        <div className="ai-widget-brand">
          <span className="ai-widget-logo"><Sparkles size={18}/></span>
          <span className="ai-widget-brand-copy">
            <strong>{text.title}</strong>
            <small className="ai-widget-subtitle">{text.subtitle}</small>
            <small className="ai-widget-status-line"><i className={`ai-widget-status is-${status}`}/>{statusText}</small>
          </span>
        </div>
        <div className="ai-widget-controls">
          <button className="ai-widget-clear" type="button" aria-label={text.clear} title={text.clear} onClick={clearConversation}><Trash2 size={16}/></button>
          <button type="button" aria-label={text.minimize} title={text.minimize} onClick={() => setMinimized((value) => !value)}><Minus size={17}/></button>
          <button type="button" aria-label={text.close} title={text.close} onClick={() => { setOpen(false); setMinimized(false); }}><X size={17}/></button>
        </div>
      </header>
      {!minimized && <>
        <div className="ai-widget-messages" ref={scrollRef} aria-live="polite" aria-relevant="additions">
          {messages.length === 0 && <div className="ai-widget-welcome">
            <span className="ai-widget-welcome-icon"><Bot size={23}/></span>
            <h2>{text.welcomeTitle}</h2>
            <p>{text.welcome}</p>
            <div className="ai-widget-suggestions">
              {text.suggestions.map((suggestion) => <button key={suggestion} type="button" onClick={() => void sendMessage(undefined, suggestion)} disabled={sending || status === 'checking' || providerConfigured === false}><span>{suggestion}</span><span className="ai-widget-suggestion-arrow" aria-hidden="true">→</span></button>)}
            </div>
          </div>}
          {messages.map((message) => <article className={`ai-widget-message ${message.role}`} key={message.id}>
            <div className="ai-widget-message-meta"><strong>{message.role === 'user' ? text.you : text.assistant}</strong><time dateTime={message.createdAt}>{formatTime(message.createdAt, language)}</time></div>
            <p>{message.content}</p>
            {message.role === 'assistant' && message.references?.length > 0 && <div className="ai-widget-references">
              <span>{text.links}</span>
              {message.references.slice(0, 6).map((reference) => <button type="button" key={`${reference.href}-${reference.id}`} onClick={() => onNavigate(reference.href)}>
                {reference.title || reference.name}
              </button>)}
            </div>}
          </article>)}
          {sending && <div className="ai-widget-typing" role="status" aria-label={text.assistant}><i/><i/><i/></div>}
        </div>
        {providerConfigured === false && <p className="ai-widget-config-notice" role="status">
          {placeholderKeyDetected ? text.placeholderKey : text.unconfigured}
        </p>}
        {error && <div className="ai-widget-error" role="alert">{error}{retryPrompt && <button className="ai-widget-retry" type="button" onClick={() => void sendMessage(undefined, retryPrompt, { retry: true })} disabled={sending || status === 'checking' || providerConfigured === false}>{text.retry}</button>}<button type="button" aria-label={text.close} onClick={() => setError('')}><X size={14}/></button></div>}
        <div className="ai-widget-quick-actions">
          <button type="button" onClick={() => onNavigate('/events')}><CalendarDays size={14}/>{text.events}</button>
          <button type="button" onClick={() => onNavigate('/vendors')}><Store size={14}/>{text.vendors}</button>
          <button type="button" onClick={() => onNavigate('/services')}><MessageCircle size={14}/>{text.services}</button>
        </div>
        <form className="ai-widget-composer" onSubmit={(event) => void sendMessage(event)}>
          <textarea
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                void sendMessage(event);
              }
            }}
            placeholder={text.placeholder}
            aria-label={text.placeholder}
            maxLength={1000}
            rows={1}
            disabled={sending || status === 'checking' || providerConfigured === false}
          />
          <button type="submit" aria-label={sending ? text.sending : text.send} aria-busy={sending} disabled={!draft.trim() || sending || status === 'checking' || providerConfigured === false}>{sending ? <span className="ai-widget-send-spinner" aria-hidden="true"/> : <Send size={17}/>}</button>
        </form>
      </>}
    </section>}
    <button className={`ai-widget-launcher ${open ? 'is-open' : ''}`} type="button" aria-label={text.open} title={text.open} aria-controls="ai-widget-panel" aria-expanded={open} onClick={() => {
      setOpen((value) => !value);
      setMinimized(false);
    }}>
      {open ? <X size={22}/> : <MessageCircle size={23}/>}
    </button>
  </div>;
}
