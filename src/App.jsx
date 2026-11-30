import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp, Check, CircleHelp, Copy, Ellipsis, FileText, LoaderCircle, LogOut,
  Menu, MessageSquare, Moon, Paperclip, Search, Settings2, ShieldCheck, Sparkles,
  Square, SquarePen, Trash2, Volume2, X,
} from "lucide-react";
import {
  extractFileContext,
  MAX_DOCUMENT_COUNT,
  MAX_DOCUMENT_SIZE,
  MAX_DOCUMENT_TEXT_LENGTH,
} from "./documents.js";

const SUGGESTIONS = [
  { title: "Start a learning path", detail: "Build an ethical hacking roadmap" },
  { title: "Explore a lab concept", detail: "Learn in an intentionally vulnerable environment" },
  { title: "Plan an authorized review", detail: "Scope a security check for a system you own" },
  { title: "Fix a vulnerability", detail: "Understand mitigations and verify the repair" },
];

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");
const ORION_TTS_URL = "https://tts.ehijieagbonhese25.workers.dev/tts";
const CACHED_ACCOUNT_KEY = "doomgpt.cachedAccount";

async function api(path, options = {}) {
  const response = await fetch(`${API_BASE_URL}/api${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || "Something went wrong.");
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

function BrandMark({ className }) {
  return <img className={className} src="/doomgpt-logo.svg" alt="" aria-hidden="true" />;
}

function App() {
  const [user, setUser] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [authMode, setAuthMode] = useState("login");
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [chats, setChats] = useState([]);
  const [activeChatId, setActiveChatId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState("");
  const [search, setSearch] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [billing, setBilling] = useState(null);
  const [billingLoading, setBillingLoading] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [billingError, setBillingError] = useState("");
  const [billingNotice, setBillingNotice] = useState("");
  const [documents, setDocuments] = useState([]);
  const [documentProcessing, setDocumentProcessing] = useState(false);
  const [copiedId, setCopiedId] = useState("");
  const [speechLoadingId, setSpeechLoadingId] = useState("");
  const [speechPlayingId, setSpeechPlayingId] = useState("");
  const [speechError, setSpeechError] = useState(null);
  const [offlineMode, setOfflineMode] = useState(!navigator.onLine);
  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  const documentInputRef = useRef(null);
  const speechAudioRef = useRef(null);
  const speechObjectUrlRef = useRef("");
  const speechAbortRef = useRef(null);
  const speechRequestIdRef = useRef(0);

  useEffect(() => {
    const cachedEmail = localStorage.getItem(CACHED_ACCOUNT_KEY);
    if (!navigator.onLine) {
      if (cachedEmail) setUser({ email: cachedEmail, offline: true });
      setCheckingSession(false);
      return;
    }

    api("/auth/me").then(({ user: currentUser }) => {
      if (currentUser) {
        setUser(currentUser);
        localStorage.setItem(CACHED_ACCOUNT_KEY, currentUser.email);
      } else {
        localStorage.removeItem(CACHED_ACCOUNT_KEY);
      }
    }).catch((error) => {
      if (cachedEmail && (!navigator.onLine || error instanceof TypeError)) {
        setUser({ email: cachedEmail, offline: true });
        setOfflineMode(true);
      }
    }).finally(() => setCheckingSession(false));
  }, []);

  useEffect(() => {
    function handleOffline() {
      setOfflineMode(true);
    }

    function handleOnline() {
      if (!user?.offline) {
        setOfflineMode(false);
        return;
      }

      api("/auth/me").then(({ user: currentUser }) => {
        if (currentUser) {
          setUser(currentUser);
          localStorage.setItem(CACHED_ACCOUNT_KEY, currentUser.email);
        } else {
          setUser(null);
          localStorage.removeItem(CACHED_ACCOUNT_KEY);
        }
        setOfflineMode(false);
      }).catch(() => setOfflineMode(true));
    }

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, [user]);

  useEffect(() => {
    if (!user || user.offline) return;
    api("/chats").then(({ chats: savedChats }) => setChats(savedChats)).catch((error) => setChatError(error.message));
  }, [user]);

  useEffect(() => {
    if (!user || user.offline) return;
    let active = true;
    api("/billing/status").then(({ billing: status }) => {
      if (active) setBilling(status);
    }).catch((error) => {
      if (active) setBillingError(error.message);
    });

    const reference = new URLSearchParams(window.location.search).get("reference");
    if (reference) {
      setBillingLoading(true);
      api("/billing/verify", {
        method: "POST",
        body: JSON.stringify({ reference }),
      }).then(({ billing: status }) => {
        if (!active) return;
        setBilling(status);
        setBillingNotice("Payment confirmed. Your DoomGPT access is upgraded.");
        setBillingError("");
        setUpgradeOpen(true);
      }).catch((error) => {
        if (active) setBillingError(error.message);
      }).finally(() => {
        if (!active) return;
        setBillingLoading(false);
        window.history.replaceState({}, "", window.location.pathname);
      });
    }
    return () => { active = false; };
  }, [user]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, sending]);

  useEffect(() => () => {
    speechRequestIdRef.current += 1;
    speechAbortRef.current?.abort();
    if (speechAudioRef.current) {
      speechAudioRef.current.onended = null;
      speechAudioRef.current.onerror = null;
      speechAudioRef.current.pause();
      speechAudioRef.current.removeAttribute("src");
      speechAudioRef.current.load();
    }
    if (speechObjectUrlRef.current) URL.revokeObjectURL(speechObjectUrlRef.current);
  }, []);

  async function submitAuth(event) {
    event.preventDefault();
    setAuthError("");
    setAuthLoading(true);
    try {
      const endpoint = authMode === "signup" ? "/auth/signup" : "/auth/login";
      const { user: authenticatedUser } = await api(endpoint, {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      setUser(authenticatedUser);
      localStorage.setItem(CACHED_ACCOUNT_KEY, authenticatedUser.email);
      setOfflineMode(false);
      setPassword("");
    } catch (error) {
      setAuthError(error.message);
    } finally {
      setAuthLoading(false);
    }
  }

  function startNewChat() {
    stopSpeech();
    setActiveChatId(null);
    setMessages([]);
    setChatError("");
    setDocuments([]);
    setInput("");
    setSidebarOpen(false);
    inputRef.current?.focus();
  }

  async function openChat(chatId) {
    stopSpeech();
    setActiveChatId(chatId);
    setMessages([]);
    setChatError("");
    setDocuments([]);
    setSidebarOpen(false);
    try {
      const data = await api(`/chats/${chatId}`);
      setMessages(data.messages);
    } catch (error) {
      setChatError(error.message);
    }
  }

  async function sendMessage(event) {
    event?.preventDefault();
    const text = input.trim();
    if ((!text && !documents.length) || sending || documentProcessing) return;
    stopSpeech();
    const prompt = text || `Please summarize the attached file${documents.length === 1 ? "" : "s"}.`;
    const documentNames = documents.map(({ name }) => name.replace(/[\r\n]/g, " ").slice(0, 255));
    const messageContent = documents.length
      ? `${prompt}\n\n[Attached files: ${documentNames.join(", ")}]`
      : prompt;
    const attachedDocuments = documents.map(({ name, text: documentText }) => ({
      name,
      text: documentText,
    }));
    const previousMessages = messages;
    setMessages((current) => [...current, {
      id: `pending-${Date.now()}`,
      role: "user",
      content: messageContent,
    }]);
    setInput("");
    setSending(true);
    setChatError("");
    try {
      const result = await api("/chat", {
        method: "POST",
        body: JSON.stringify({
          chatId: activeChatId,
          message: prompt,
          documents: attachedDocuments,
        }),
      });
      setActiveChatId(result.chat.id);
      setMessages([...previousMessages, result.userMessage, result.assistantMessage]);
      setBilling(result.billing);
      setDocuments([]);
      setChats((current) => [
        result.chat,
        ...current.filter((chat) => chat.id !== result.chat.id),
      ]);
    } catch (error) {
      setMessages(previousMessages);
      setInput(text);
      if (error.status === 402) {
        setBilling(error.data?.billing || billing);
        setBillingError("");
        setUpgradeOpen(true);
      } else {
        setChatError(error.message);
      }
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  }

  async function addFiles(event) {
    const files = Array.from(event.currentTarget.files || []);
    event.currentTarget.value = "";
    if (!files.length || sending || documentProcessing) return;

    const remainingSlots = MAX_DOCUMENT_COUNT - documents.length;
    if (remainingSlots <= 0) {
      setChatError(`You can attach up to ${MAX_DOCUMENT_COUNT} files per message.`);
      return;
    }

    setDocumentProcessing(true);
    setChatError("");
    const addedDocuments = [];
    const errors = [];
    let remainingTextLength = MAX_DOCUMENT_TEXT_LENGTH
      - documents.reduce((total, document) => total + document.text.length, 0);

    if (files.length > remainingSlots) {
      errors.push(`Only ${remainingSlots} more file${remainingSlots === 1 ? "" : "s"} can be attached.`);
    }

    try {
      for (const file of files.slice(0, remainingSlots)) {
        if (file.size > MAX_DOCUMENT_SIZE) {
          errors.push(`${file.name}: files must be 10 MB or smaller.`);
          continue;
        }
        if (remainingTextLength <= 0) {
          errors.push("The file context limit for this message has been reached.");
          break;
        }
        try {
          const extracted = await extractFileContext(file);
          const truncated = extracted.text.length > remainingTextLength;
          const text = extracted.text.slice(0, remainingTextLength);
          addedDocuments.push({
            id: crypto.randomUUID(),
            name: file.name,
            text,
            binary: extracted.binary,
            truncated,
          });
          remainingTextLength -= text.length;
          if (truncated) {
            errors.push(`${file.name}: content was shortened to fit the message limit.`);
          }
        } catch (error) {
          console.error(`Could not read ${file.name}.`, error);
          errors.push(`${file.name}: ${error.message || "could not be read."}`);
        }
      }
      setDocuments((current) => [...current, ...addedDocuments]);
      if (errors.length) setChatError(errors.join(" "));
    } finally {
      setDocumentProcessing(false);
    }
  }

  function removeFile(documentId) {
    setDocuments((current) => current.filter((document) => document.id !== documentId));
    setChatError("");
  }

  async function deleteChat(chatId) {
    try {
      await api(`/chats/${chatId}`, { method: "DELETE" });
      setChats((current) => current.filter((chat) => chat.id !== chatId));
      if (activeChatId === chatId) startNewChat();
    } catch (error) {
      setChatError(error.message);
    }
  }

  async function signOut() {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    localStorage.removeItem(CACHED_ACCOUNT_KEY);
    setUser(null);
    setChats([]);
    setBilling(null);
    setUpgradeOpen(false);
    startNewChat();
  }

  async function startCheckout() {
    setCheckoutLoading(true);
    setBillingError("");
    try {
      const { authorizationUrl } = await api("/billing/checkout", { method: "POST" });
      window.location.assign(authorizationUrl);
    } catch (error) {
      setBillingError(error.message);
    } finally {
      setCheckoutLoading(false);
    }
  }

  async function copyMessage(message) {
    await navigator.clipboard.writeText(message.content);
    setCopiedId(message.id);
    window.setTimeout(() => setCopiedId(""), 1500);
  }

  function releaseSpeechAudio() {
    if (speechAudioRef.current) {
      speechAudioRef.current.onended = null;
      speechAudioRef.current.onerror = null;
      speechAudioRef.current.pause();
      speechAudioRef.current.removeAttribute("src");
      speechAudioRef.current.load();
      speechAudioRef.current = null;
    }
    if (speechObjectUrlRef.current) {
      URL.revokeObjectURL(speechObjectUrlRef.current);
      speechObjectUrlRef.current = "";
    }
  }

  function stopSpeech() {
    speechRequestIdRef.current += 1;
    speechAbortRef.current?.abort();
    speechAbortRef.current = null;
    releaseSpeechAudio();
    setSpeechLoadingId("");
    setSpeechPlayingId("");
    setSpeechError(null);
  }

  function finishSpeech(requestId, messageId, errorMessage = "") {
    if (speechRequestIdRef.current !== requestId) return;
    speechAbortRef.current = null;
    releaseSpeechAudio();
    setSpeechLoadingId("");
    setSpeechPlayingId("");
    setSpeechError(errorMessage ? { messageId, message: errorMessage } : null);
  }

  async function toggleSpeech(message) {
    if (speechPlayingId === message.id || speechLoadingId === message.id) {
      stopSpeech();
      return;
    }

    stopSpeech();
    const requestId = speechRequestIdRef.current;
    const controller = new AbortController();
    speechAbortRef.current = controller;
    setSpeechLoadingId(message.id);

    try {
      const response = await fetch(ORION_TTS_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: message.content, voice: "orion" }),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`Orion voice request failed (${response.status}).`);
      }

      const contentType = response.headers.get("Content-Type") || "";
      if (!contentType.toLowerCase().startsWith("audio/")) {
        throw new Error("Orion returned an unsupported audio format.");
      }
      const audioBlob = await response.blob();
      if (!audioBlob.size) throw new Error("Orion returned empty audio.");
      if (requestId !== speechRequestIdRef.current) return;

      const audioUrl = URL.createObjectURL(audioBlob);
      speechObjectUrlRef.current = audioUrl;
      const audio = new Audio(audioUrl);
      audio.onended = () => finishSpeech(requestId, message.id);
      audio.onerror = () => finishSpeech(requestId, message.id, "Orion audio could not be played.");
      speechAudioRef.current = audio;
      speechAbortRef.current = null;
      setSpeechLoadingId("");
      setSpeechPlayingId(message.id);
      await audio.play();
    } catch (error) {
      if (controller.signal.aborted || requestId !== speechRequestIdRef.current) return;
      finishSpeech(requestId, message.id, error.message || "Orion voice playback failed.");
    } finally {
      if (speechAbortRef.current === controller) speechAbortRef.current = null;
      if (speechRequestIdRef.current === requestId) setSpeechLoadingId("");
    }
  }

  const filteredChats = chats.filter((chat) => chat.title.toLowerCase().includes(search.toLowerCase()));
  if (checkingSession) return <div className="boot-screen"><BrandMark className="brand-mark" /></div>;

  if (!user) {
    return (
      <main className="auth-screen">
        <div className="auth-grain" />
        <header className="auth-brand"><BrandMark className="brand-mark" /><span>doom<span>gpt</span></span></header>
        <div className="auth-layout">
          <section className="auth-story">
            <div className="eyebrow"><span /> AUTHORIZED SECURITY LEARNING</div>
            <h1>Learn to test<br />with <em>permission.</em></h1>
            <p>Build practical security skills in safe labs, then turn what you learn into stronger defenses.</p>
            <div className="story-foot"><span className="story-line" /><span>PRACTICE WITH AUTHORIZATION</span></div>
          </section>
          <section className="auth-panel">
            <div className="auth-panel-top"><span className="auth-kicker">{authMode === "login" ? "WELCOME BACK" : "START LEARNING"}</span><span className="auth-status"><span /> SECURE ACCESS</span></div>
            <h2>{authMode === "login" ? "Sign in" : "Create your account"}</h2>
            <p className="auth-subtitle">{authMode === "login" ? "Continue your cybersecurity learning." : "Create your ethical security learning space."}</p>
            <form className="auth-form" onSubmit={submitAuth}>
              <label htmlFor="email">EMAIL ADDRESS</label>
              <input id="email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(event) => setEmail(event.target.value)} required />
              <label htmlFor="password">PASSWORD</label>
              <input id="password" type="password" autoComplete={authMode === "login" ? "current-password" : "new-password"} placeholder="At least 8 characters" value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} required />
              {authError && <p className="form-error">{authError}</p>}
              <button className="auth-submit" type="submit" disabled={authLoading}>{authLoading ? "Please wait..." : authMode === "login" ? "Sign in" : "Create account"}<ArrowUp size={16} /></button>
            </form>
            <p className="auth-switch">{authMode === "login" ? "New to DoomGPT?" : "Already have an account?"}<button onClick={() => { setAuthMode(authMode === "login" ? "signup" : "login"); setAuthError(""); }}>{authMode === "login" ? "Create an account" : "Sign in"}</button></p>
            <div className="auth-privacy"><ShieldCheck size={15} /><span>Your conversations stay yours. Protected with secure, HttpOnly sessions.</span></div>
          </section>
        </div>
        <footer className="auth-footer"><span>DOOMGPT / 01</span><span>BUILT FOR RESPONSIBLE SECURITY</span><span>© 2026</span></footer>
      </main>
    );
  }

  return (
    <div className={`app-shell ${sidebarOpen ? "sidebar-visible" : ""}`}>
      {sidebarOpen && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />}
      <aside className="sidebar">
        <div className="sidebar-head">
          <button className="brand-lockup" onClick={startNewChat} aria-label="DoomGPT home"><BrandMark className="brand-mark" /><span>doom<span>gpt</span></span></button>
          <button className="icon-button sidebar-close" aria-label="Close navigation" onClick={() => setSidebarOpen(false)}><X size={18} /></button>
        </div>
        <button className="new-chat-button" onClick={startNewChat}><SquarePen size={17} /><span>New chat</span><span className="new-key">N</span></button>
        <label className="sidebar-search"><Search size={16} /><input placeholder="Search chats" value={search} onChange={(event) => setSearch(event.target.value)} /><kbd>⌘ K</kbd></label>
        <div className="history-heading"><span>YOUR SPACE</span><span className="history-count">{filteredChats.length}</span></div>
        <nav className="chat-history" aria-label="Conversation history">
          {filteredChats.map((chat) => (
            <div className={`history-row ${activeChatId === chat.id ? "active" : ""}`} key={chat.id}>
              <button className="history-open" onClick={() => openChat(chat.id)}><MessageSquare size={15} /><span>{chat.title}</span></button>
              <button className="history-delete" aria-label={`Delete ${chat.title}`} onClick={() => deleteChat(chat.id)}><Trash2 size={14} /></button>
            </div>
          ))}
          {!filteredChats.length && <p className="history-empty">{search ? "No matching chats" : "Your conversations will appear here"}</p>}
        </nav>
        <div className="sidebar-bottom">
          <div className={`service-note ${offlineMode ? "offline" : ""}`}><span className="pulse-dot" /><span>{offlineMode ? "OFFLINE · SYNC PAUSED" : "ALL SYSTEMS OPERATIONAL"}</span></div>
          <div className="profile-wrap">
            <button className="profile-button" onClick={() => setMenuOpen(!menuOpen)}>
              <span className="avatar">{user.email.slice(0, 1).toUpperCase()}</span>
              <span className="profile-info"><strong>{user.email.split("@")[0]}</strong><small>Personal workspace</small></span>
              <Ellipsis size={18} />
            </button>
            {menuOpen && <div className="profile-menu"><button onClick={() => { setSettingsOpen(true); setMenuOpen(false); }}><Settings2 size={15} /> Settings</button><button onClick={signOut}><LogOut size={15} /> Sign out</button></div>}
          </div>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="topbar-left"><button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setSidebarOpen(true)}><Menu size={19} /></button><div className="api-provider"><span className="model-spark"><Sparkles size={14} /></span><span>DoomGPT API</span></div></div>
          <div className="topbar-right">{billing && <button className={`plan-badge ${billing.isPaid ? "paid" : ""}`} onClick={() => { setBillingError(""); setUpgradeOpen(true); }}>{billingLoading ? "CHECKING" : billing.isPaid ? "PRO ACTIVE" : `${billing.trialRemaining} FREE LEFT`}</button>}<span className={`topbar-label ${offlineMode ? "offline" : ""}`}><span className="pulse-dot" /> {offlineMode ? "OFFLINE · READ ONLY" : "PRIVATE SESSION"}</span><button className="icon-button topbar-help" aria-label="Help" title="Help"><CircleHelp size={17} /></button></div>
        </header>

        <section className={`conversation-area ${messages.length ? "has-messages" : ""}`}>
          {!messages.length ? (
            <div className="welcome-content">
              <div className="welcome-mark"><BrandMark className="welcome-logo" /></div>
              <p className="welcome-eyebrow">LEARN. PRACTICE IN LABS. DEFEND.</p>
              <h1>What will you<br /><span>secure today?</span></h1>
              <p className="welcome-sub">Explore security concepts in authorized labs, then learn how to fix what you find.</p>
              <div className="suggestion-grid">{SUGGESTIONS.map((suggestion, index) => <button className="suggestion" key={suggestion.title} onClick={() => { setInput(suggestion.detail); inputRef.current?.focus(); }}><span className={`suggestion-index index-${index + 1}`}>0{index + 1}</span><span className="suggestion-copy"><strong>{suggestion.title}</strong><small>{suggestion.detail}</small></span><ArrowUp size={15} /></button>)}</div>
            </div>
          ) : (
            <div className="message-list">{messages.map((message) => <article className={`message-row ${message.role}`} key={message.id}>
              <div className="message-avatar">{message.role === "assistant" ? <BrandMark className="mini-mark" /> : <span className="user-mark">{user.email.slice(0, 1).toUpperCase()}</span>}</div>
              <div className="message-content"><div className="message-label">{message.role === "assistant" ? "DOOMGPT" : "YOU"}</div><div className="markdown-body"><ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown></div>{message.role === "assistant" && <div className="message-actions"><button onClick={() => copyMessage(message)}>{copiedId === message.id ? <Check size={14} /> : <Copy size={14} />}{copiedId === message.id ? "Copied" : "Copy"}</button><button type="button" onClick={() => toggleSpeech(message)} aria-label={speechPlayingId === message.id ? "Stop Orion voice" : "Listen with Orion"} title={speechPlayingId === message.id ? "Stop voice playback" : "Listen with Orion"}>{speechLoadingId === message.id ? <LoaderCircle size={14} /> : speechPlayingId === message.id ? <Square size={13} /> : <Volume2 size={14} />}{speechLoadingId === message.id ? "Preparing..." : speechPlayingId === message.id ? "Stop" : "Listen · Orion"}</button>{speechError?.messageId === message.id && <span className="speech-error" role="status">{speechError.message}</span>}</div>}</div>
            </article>)}{sending && <div className="message-row assistant"><div className="message-avatar"><BrandMark className="mini-mark" /></div><div className="thinking-state"><span /><span /><span /></div></div>}<div ref={bottomRef} /></div>
          )}
        </section>

        <div className="composer-dock">
          {chatError && <div className="chat-error"><span>{chatError}</span><button onClick={() => setChatError("")} aria-label="Dismiss error"><X size={15} /></button></div>}
          {(documents.length > 0 || documentProcessing) && <div className="document-attachments" aria-live="polite">
            {documents.map((document) => <div className="document-chip" key={document.id}>
              <FileText size={13} />
              <span title={document.name}>{document.name}{document.binary ? " · metadata only" : document.truncated ? " · shortened" : ""}</span>
              <button type="button" onClick={() => removeFile(document.id)} disabled={sending || documentProcessing} aria-label={`Remove ${document.name}`}><X size={13} /></button>
            </div>)}
            {documentProcessing && <small className="document-disclosure">Reading files…</small>}
            {documents.length > 0 && <small className="document-disclosure">Readable text is sent with this reply. Binary files are not uploaded or analyzed; only their name, type, and size are sent. File contents are not saved to chat history.</small>}
          </div>}
          <form className="composer" onSubmit={sendMessage}>
            <textarea ref={inputRef} value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendMessage(); } }} placeholder={offlineMode ? "Reconnect to send a message..." : "Ask about ethical cybersecurity..."} rows={1} maxLength={8000} aria-label="Message DoomGPT" disabled={offlineMode} />
            <div className="composer-tools">
              <span className="composer-hint"><span className="composer-indicator" /> AI CAN MAKE MISTAKES. CHECK IMPORTANT INFO.</span>
              <div className="composer-actions">
                <input ref={documentInputRef} className="document-input" type="file" multiple onChange={addFiles} disabled={sending || documentProcessing || offlineMode || documents.length >= MAX_DOCUMENT_COUNT} />
                <button type="button" className="document-button" onClick={() => documentInputRef.current?.click()} disabled={sending || documentProcessing || offlineMode || documents.length >= MAX_DOCUMENT_COUNT} aria-label="Attach file" title="Attach file"><Paperclip size={16} /></button>
                <button type="submit" className={`send-button ${input.trim() || documents.length ? "ready" : ""}`} disabled={(!input.trim() && !documents.length) || sending || documentProcessing || offlineMode} aria-label="Send message">{sending ? <span className="send-spinner" /> : <ArrowUp size={18} />}</button>
              </div>
            </div>
          </form>
          <div className="composer-footer"><span><kbd>Enter</kbd> to send <span className="footer-divider">·</span> <kbd>Shift + Enter</kbd> for a new line</span><span className="powered-label">DOOMGPT <span>×</span> CLOUDFLARE</span></div>
        </div>
        <div className="ambient-label">DOOM<span>/</span>GPT <span className="ambient-rule" /> THINK WITHOUT LIMITS</div>
      </main>

      {settingsOpen && <div className="modal-backdrop" onClick={() => setSettingsOpen(false)}><section className="settings-modal" onClick={(event) => event.stopPropagation()}><div className="settings-title"><div><span className="auth-kicker">PREFERENCES</span><h2>Settings</h2></div><button className="icon-button" aria-label="Close settings" onClick={() => setSettingsOpen(false)}><X size={18} /></button></div><div className="settings-row"><div><strong>AI provider</strong><small>Responses powered by your connected API</small></div><span className="appearance-tag"><Sparkles size={14} /> DoomGPT API</span></div>      <div className="settings-row"><div><strong>Plan</strong><small>{billing?.isPaid ? `Access through ${new Date(billing.paidUntil * 1000).toLocaleDateString()}` : `${billing?.trialRemaining ?? 5} free replies left in this 7-day period${billing?.trialResetsAt ? ` · resets ${new Date(billing.trialResetsAt * 1000).toLocaleDateString()}` : ""}`}</small></div><button className="settings-plan-button" onClick={() => { setSettingsOpen(false); setBillingError(""); setUpgradeOpen(true); }}>{billing?.isPaid ? "Renew" : "Upgrade"}</button></div><div className="settings-row"><div><strong>Appearance</strong><small>DoomGPT's dark workspace</small></div><span className="appearance-tag"><Moon size={14} /> Dark</span></div><div className="settings-account"><span>ACCOUNT</span><p>{user.email}</p><button onClick={() => { setSettingsOpen(false); signOut(); }}><LogOut size={15} /> Sign out</button></div></section></div>}

      {upgradeOpen && <div className="modal-backdrop" onClick={() => setUpgradeOpen(false)}><section className="upgrade-modal" role="dialog" aria-modal="true" aria-labelledby="upgrade-title" onClick={(event) => event.stopPropagation()}><div className="upgrade-head"><div className="upgrade-logo"><BrandMark className="upgrade-brand-mark" /></div><button className="icon-button" aria-label="Close upgrade" onClick={() => setUpgradeOpen(false)}><X size={18} /></button></div><span className="auth-kicker">DOOMGPT PLUS</span><h2 id="upgrade-title">{billing?.isPaid ? "Your plan is active" : "Keep your momentum."}</h2><p className="upgrade-description">{billing?.isPaid ? `Your access is active until ${new Date(billing.paidUntil * 1000).toLocaleDateString()}. Add another 30 days whenever you need.` : "Get full access to DoomGPT after your five free replies every 7 days."}</p><div className="upgrade-price"><strong>₦12,000</strong><span> / 30 days</span></div><div className="upgrade-includes"><span><Check size={15} /> Unlimited replies while active</span><span><Check size={15} /> Saved conversations stay yours</span><span><Check size={15} /> Secure checkout with Paystack</span></div>{billingNotice && <p className="billing-notice">{billingNotice}</p>}{billingError && <p className="billing-error">{billingError}</p>}<button className="upgrade-submit" onClick={startCheckout} disabled={checkoutLoading || billingLoading}>{checkoutLoading ? "Opening secure checkout..." : billing?.isPaid ? "Add 30 days for ₦12,000" : "Upgrade for ₦12,000"}<ArrowUp size={16} /></button><p className="upgrade-footnote">One payment adds 30 days. Renew manually whenever you choose; no automatic charges.</p></section></div>}
    </div>
  );
}

export default App;