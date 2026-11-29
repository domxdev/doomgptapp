import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp, Check, CircleHelp, Copy, Ellipsis, Globe, LogOut,
  Menu, MessageSquare, Moon, Search, Settings2, ShieldCheck, Sparkles,
  SquarePen, Trash2, X,
} from "lucide-react";

const SUGGESTIONS = [
  { title: "Start a learning path", detail: "Build an ethical hacking roadmap" },
  { title: "Explore a lab concept", detail: "Learn in an intentionally vulnerable environment" },
  { title: "Plan an authorized review", detail: "Scope a security check for a system you own" },
  { title: "Fix a vulnerability", detail: "Understand mitigations and verify the repair" },
];

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");
const CACHED_ACCOUNT_KEY = "doomgpt.cachedAccount";
const MAX_BROWSER_PAGE_CONTEXT = 4000;
const MAX_BROWSER_AGENT_STEPS = 8;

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

function describeBrowserAction(action, page) {
  if (action.name === "navigate") return `Navigate to ${action.url}`;
  if (action.name === "read_page") return "Read the current page and visible controls";
  const element = page?.elements?.find((item) => item.id === action.id);
  const label = element?.label || `${element?.tag || "page"} control ${action.id}`;
  if (action.name === "click_element") return `Click ${label}`;
  if (action.name === "fill_element") return `Enter “${action.value}” into ${label}`;
  return "Unknown browser action";
}

function cleanBrowserUrl(value) {
  try {
    const url = new URL(value);
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return "";
  }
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
  const [browserOpen, setBrowserOpen] = useState(false);
  const [browserSessionId, setBrowserSessionId] = useState("");
  const [browserUrl, setBrowserUrl] = useState("https://www.youtube.com");
  const [browserPage, setBrowserPage] = useState(null);
  const [browserContext, setBrowserContext] = useState("");
  const [browserLoading, setBrowserLoading] = useState(false);
  const [browserError, setBrowserError] = useState("");
  const [browserTask, setBrowserTask] = useState("");
  const [browserAgentConsent, setBrowserAgentConsent] = useState(false);
  const [browserAgentActive, setBrowserAgentActive] = useState(false);
  const [browserAgentBusy, setBrowserAgentBusy] = useState(false);
  const [browserAgentPending, setBrowserAgentPending] = useState(null);
  const [browserAgentHistory, setBrowserAgentHistory] = useState([]);
  const [browserAgentSteps, setBrowserAgentSteps] = useState(0);
  const [browserAgentResult, setBrowserAgentResult] = useState("");
  const [browserAgentError, setBrowserAgentError] = useState("");
  const [copiedId, setCopiedId] = useState("");
  const [offlineMode, setOfflineMode] = useState(!navigator.onLine);
  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  const browserAgentRunId = useRef(0);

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
    setActiveChatId(null);
    setMessages([]);
    setChatError("");
    setBrowserContext("");
    setInput("");
    setSidebarOpen(false);
    inputRef.current?.focus();
  }

  async function openChat(chatId) {
    setActiveChatId(chatId);
    setMessages([]);
    setChatError("");
    setBrowserContext("");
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
    if (!text || sending) return;
    const previousMessages = messages;
    setMessages((current) => [...current, { id: `pending-${Date.now()}`, role: "user", content: text }]);
    setInput("");
    setSending(true);
    setChatError("");
    try {
      const result = await api("/chat", {
        method: "POST",
        body: JSON.stringify({ chatId: activeChatId, message: text, localPageContext: browserContext }),
      });
      setActiveChatId(result.chat.id);
      setMessages([...previousMessages, result.userMessage, result.assistantMessage]);
      setBilling(result.billing);
      setBrowserContext("");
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
    stopBrowserAgent("Signed out.");
    if (browserSessionId) {
      try {
        await api("/browser-agent/close", {
          method: "POST",
          body: JSON.stringify({ sessionId: browserSessionId }),
        });
      } catch (error) {
        console.error("Could not close the Cloudflare browser session during sign-out.", error);
      }
    }
    setBrowserSessionId("");
    setBrowserPage(null);
    setBrowserAgentConsent(false);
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

  async function openCloudBrowser() {
    setBrowserLoading(true);
    setBrowserError("");
    try {
      const { page, sessionId } = await api("/browser-agent/open", {
        method: "POST",
        body: JSON.stringify({ url: browserUrl, consent: browserAgentConsent }),
      });
      setBrowserSessionId(sessionId);
      setBrowserPage(page);
      setBrowserAgentPending(null);
      setBrowserAgentResult("");
    } catch (error) {
      setBrowserError(error.message);
    } finally {
      setBrowserLoading(false);
    }
  }

  async function readCloudBrowserPage() {
    if (!browserSessionId) return;
    setBrowserLoading(true);
    setBrowserError("");
    try {
      const { page } = await api("/browser-agent/page", {
        method: "POST",
        body: JSON.stringify({ sessionId: browserSessionId }),
      });
      setBrowserPage(page);
    } catch (error) {
      setBrowserError(error.message);
    } finally {
      setBrowserLoading(false);
    }
  }

  async function closeCloudBrowser() {
    stopBrowserAgent("Browser session closed.");
    if (!browserSessionId) {
      setBrowserPage(null);
      return;
    }
    setBrowserLoading(true);
    setBrowserError("");
    try {
      await api("/browser-agent/close", {
        method: "POST",
        body: JSON.stringify({ sessionId: browserSessionId }),
      });
      setBrowserSessionId("");
      setBrowserPage(null);
    } catch (error) {
      setBrowserError(error.message);
    } finally {
      setBrowserLoading(false);
    }
  }

  async function requestBrowserAgentStep(runId, task, history) {
    setBrowserAgentBusy(true);
    setBrowserAgentError("");
    try {
      const result = await api("/browser-agent/step", {
        method: "POST",
        body: JSON.stringify({
          sessionId: browserSessionId,
          task,
          history,
          consent: browserAgentConsent,
        }),
      });
      if (runId !== browserAgentRunId.current) return;
      if (result.page) setBrowserPage(result.page);
      if (result.action?.name === "finish") {
        setBrowserAgentResult(result.action.summary);
        setBrowserAgentActive(false);
        setBrowserAgentPending(null);
        return;
      }
      if (result.action) {
        setBrowserAgentPending({ ...result.action, proposalId: result.proposalId });
        return;
      }
      if (result.done) {
        setBrowserAgentResult(result.done);
        setBrowserAgentActive(false);
        return;
      }
      throw new Error("The browser assistant returned no action.");
    } catch (error) {
      if (runId === browserAgentRunId.current) {
        setBrowserAgentError(error.message);
        setBrowserAgentActive(false);
        setBrowserAgentPending(null);
      }
    } finally {
      if (runId === browserAgentRunId.current) setBrowserAgentBusy(false);
    }
  }

  async function startBrowserAgent() {
    if (!browserSessionId || !browserPage || !browserAgentConsent || !browserTask.trim() || browserAgentActive) return;
    const runId = browserAgentRunId.current + 1;
    browserAgentRunId.current = runId;
    setBrowserAgentActive(true);
    setBrowserAgentBusy(true);
    setBrowserAgentPending(null);
    setBrowserAgentHistory([]);
    setBrowserAgentSteps(0);
    setBrowserAgentResult("");
    setBrowserAgentError("");
    await requestBrowserAgentStep(runId, browserTask.trim(), []);
  }

  async function approveBrowserAction() {
    if (!browserAgentPending || browserAgentBusy || !browserAgentActive) return;
    const action = browserAgentPending;
    const runId = browserAgentRunId.current;
    const task = browserTask.trim();
    const nextStep = browserAgentSteps + 1;
    setBrowserAgentBusy(true);
    setBrowserAgentError("");
    try {
      const { page } = await api("/browser-agent/action", {
        method: "POST",
        body: JSON.stringify({ sessionId: browserSessionId, proposalId: action.proposalId }),
      });
      if (runId !== browserAgentRunId.current) return;
      setBrowserPage(page);
      const history = [
        ...browserAgentHistory,
        `${action.name} approved; current page is "${page.title}" at ${cleanBrowserUrl(page.url)}.`,
      ].slice(-6);
      setBrowserAgentHistory(history);
      setBrowserAgentSteps(nextStep);
      setBrowserAgentPending(null);
      if (nextStep >= MAX_BROWSER_AGENT_STEPS) {
        setBrowserAgentActive(false);
        setBrowserAgentResult(`Stopped after ${MAX_BROWSER_AGENT_STEPS} approved browser actions. Start a new task to continue.`);
        return;
      }
      await requestBrowserAgentStep(runId, task, history);
    } catch (error) {
      if (runId === browserAgentRunId.current) {
        setBrowserAgentError(error.message);
        setBrowserAgentActive(false);
        setBrowserAgentPending(null);
      }
    } finally {
      if (runId === browserAgentRunId.current) setBrowserAgentBusy(false);
    }
  }

  function stopBrowserAgent(message = "Stopped. No pending action was run.") {
    browserAgentRunId.current += 1;
    setBrowserAgentActive(false);
    setBrowserAgentBusy(false);
    setBrowserAgentPending(null);
    setBrowserAgentResult(message);
  }

  function rejectBrowserAction() {
    stopBrowserAgent("Stopped before the proposed action was run.");
  }

  function attachBrowserPage() {
    const text = browserPage?.text?.slice(0, MAX_BROWSER_PAGE_CONTEXT) || "";
    if (!text) {
      setBrowserError("There is no readable page text to attach.");
      return;
    }
    setBrowserContext(text);
    setBrowserOpen(false);
  }

  async function copyMessage(message) {
    await navigator.clipboard.writeText(message.content);
    setCopiedId(message.id);
    window.setTimeout(() => setCopiedId(""), 1500);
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
          <div className="topbar-right"><button className="browser-open-button" onClick={() => { setBrowserError(""); setBrowserOpen(true); }}><Globe size={14} /><span>CLOUD BROWSER</span></button>{billing && <button className={`plan-badge ${billing.isPaid ? "paid" : ""}`} onClick={() => { setBillingError(""); setUpgradeOpen(true); }}>{billingLoading ? "CHECKING" : billing.isPaid ? "PRO ACTIVE" : `${billing.trialRemaining} FREE LEFT`}</button>}<span className={`topbar-label ${offlineMode ? "offline" : ""}`}><span className="pulse-dot" /> {offlineMode ? "OFFLINE · READ ONLY" : "PRIVATE SESSION"}</span><button className="icon-button topbar-help" aria-label="Help" title="Help"><CircleHelp size={17} /></button></div>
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
              <div className="message-content"><div className="message-label">{message.role === "assistant" ? "DOOMGPT" : "YOU"}</div><div className="markdown-body"><ReactMarkdown remarkPlugins={[remarkGfm]}>{message.content}</ReactMarkdown></div>{message.role === "assistant" && <div className="message-actions"><button onClick={() => copyMessage(message)}>{copiedId === message.id ? <Check size={14} /> : <Copy size={14} />}{copiedId === message.id ? "Copied" : "Copy"}</button></div>}</div>
            </article>)}{sending && <div className="message-row assistant"><div className="message-avatar"><BrandMark className="mini-mark" /></div><div className="thinking-state"><span /><span /><span /></div></div>}<div ref={bottomRef} /></div>
          )}
        </section>

        <div className="composer-dock">
          {chatError && <div className="chat-error"><span>{chatError}</span><button onClick={() => setChatError("")} aria-label="Dismiss error"><X size={15} /></button></div>}
          {browserContext && <div className="browser-context-chip"><span><Globe size={13} /> BROWSER PAGE CONTEXT ATTACHED</span><button onClick={() => setBrowserContext("")} aria-label="Remove browser page context"><X size={14} /></button></div>}
          <form className="composer" onSubmit={sendMessage}>
            <textarea ref={inputRef} value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendMessage(); } }} placeholder={offlineMode ? "Reconnect to send a message..." : "Ask about ethical cybersecurity..."} rows={1} maxLength={8000} aria-label="Message DoomGPT" disabled={offlineMode} />
            <div className="composer-tools"><span className="composer-hint"><span className="composer-indicator" /> AI CAN MAKE MISTAKES. CHECK IMPORTANT INFO.</span><button type="submit" className={`send-button ${input.trim() ? "ready" : ""}`} disabled={!input.trim() || sending || offlineMode} aria-label="Send message">{sending ? <span className="send-spinner" /> : <ArrowUp size={18} />}</button></div>
          </form>
          <div className="composer-footer"><span><kbd>Enter</kbd> to send <span className="footer-divider">·</span> <kbd>Shift + Enter</kbd> for a new line</span><span className="powered-label">DOOMGPT <span>×</span> CLOUDFLARE</span></div>
        </div>
        <div className="ambient-label">DOOM<span>/</span>GPT <span className="ambient-rule" /> THINK WITHOUT LIMITS</div>
      </main>

      {browserOpen && <div className="modal-backdrop" onClick={() => setBrowserOpen(false)}>
        <section className="browser-modal" role="dialog" aria-modal="true" aria-labelledby="browser-title" onClick={(event) => event.stopPropagation()}>
          <div className="settings-title">
            <div><span className="auth-kicker">CLOUD BROWSER</span><h2 id="browser-title">Personal browser</h2></div>
            <button className="icon-button" aria-label="Close browser agent" onClick={() => setBrowserOpen(false)}><X size={18} /></button>
          </div>
          <p className="browser-safety-note">This browser runs remotely on Cloudflare, not on this device. DoomGPT can propose navigation, clicks, and ordinary text entry; you approve every action. Sign-in and sensitive entry are not supported. No terminal or file access.</p>
          <label className="browser-field-label" htmlFor="browser-cloud-url">STARTING WEBSITE (HTTPS)</label>
          <input id="browser-cloud-url" className="browser-field" type="url" placeholder="https://www.youtube.com" value={browserUrl} onChange={(event) => setBrowserUrl(event.target.value)} />
          <label className="browser-consent">
            <input type="checkbox" checked={browserAgentConsent} onChange={(event) => setBrowserAgentConsent(event.target.checked)} disabled={browserAgentActive || browserAgentBusy} />
            I understand Cloudflare browser usage may incur charges. When I start a task, the task, visible page text, control labels, and cleaned links are sent to Cloudflare Workers AI. I will avoid sensitive pages and tasks that require sign-in.
          </label>
          {browserError && <p className="billing-error">{browserError}</p>}
          <div className="browser-actions">
            <button className="upgrade-submit" onClick={openCloudBrowser} disabled={browserLoading || browserAgentActive || browserAgentBusy || !browserUrl.trim() || !browserAgentConsent}>
              {browserLoading ? "Opening..." : browserSessionId ? "Restart browser" : "Open cloud browser"}<Globe size={15} />
            </button>
            <button className="browser-secondary" onClick={readCloudBrowserPage} disabled={browserLoading || browserAgentBusy || !browserSessionId}>Refresh page</button>
            <button className="browser-secondary" onClick={closeCloudBrowser} disabled={browserLoading || browserAgentBusy || !browserSessionId}>Close browser</button>
          </div>
          {browserPage && <div className="browser-page">
            <div><strong>{browserPage.title || "Untitled page"}</strong><small>{browserPage.url}</small></div>
            {browserPage.screenshot && <img className="browser-preview" src={browserPage.screenshot} alt="Current screenshot of the remote browser" />}
            <pre>{browserPage.text || "No readable page text."}</pre>
            <button className="browser-secondary browser-attach" onClick={attachBrowserPage}>Use page text in next reply</button>
            <small className="browser-disclosure">Only the first {MAX_BROWSER_PAGE_CONTEXT.toLocaleString()} characters are attached for one reply. Page text is not stored as a separate chat message.</small>
            <section className="browser-agent">
              <h3>Ask DoomGPT to do a task</h3>
              <textarea className="browser-task-input" maxLength={2000} placeholder="Example: Search YouTube for ..." value={browserTask} onChange={(event) => setBrowserTask(event.target.value)} disabled={browserAgentActive} />
              <div className="browser-actions">
                <button className="upgrade-submit" onClick={startBrowserAgent} disabled={!browserSessionId || !browserAgentConsent || !browserTask.trim() || browserAgentActive || browserAgentBusy}>
                  {browserAgentBusy ? "Thinking..." : "Start task"}<ArrowUp size={15} />
                </button>
                {browserAgentActive && <button className="browser-secondary" onClick={() => stopBrowserAgent()}>Stop task</button>}
              </div>
              {browserAgentError && <p className="billing-error">{browserAgentError}</p>}
              {browserAgentPending && <div className="browser-agent-proposal" aria-live="polite">
                <span>PROPOSED ACTION {browserAgentSteps + 1}/{MAX_BROWSER_AGENT_STEPS}</span>
                <p>{describeBrowserAction(browserAgentPending, browserPage)}</p>
                <small>Review the browser screenshot before approving. Every click and text entry needs your approval.</small>
                <div className="browser-actions">
                  <button className="upgrade-submit" onClick={approveBrowserAction} disabled={browserAgentBusy}>Approve &amp; run<Check size={15} /></button>
                  <button className="browser-secondary" onClick={rejectBrowserAction} disabled={browserAgentBusy}>Reject &amp; stop</button>
                </div>
              </div>}
              {browserAgentResult && <p className="browser-agent-result">{browserAgentResult}</p>}
              {browserAgentHistory.length > 0 && <small className="browser-disclosure">Approved actions: {browserAgentHistory.length} · {browserAgentSteps} of {MAX_BROWSER_AGENT_STEPS} used</small>}
            </section>
          </div>}
          <p className="browser-footnote">Remote sessions close after 10 minutes idle. Close the browser when you are finished.</p>
        </section>
      </div>}

      {settingsOpen && <div className="modal-backdrop" onClick={() => setSettingsOpen(false)}><section className="settings-modal" onClick={(event) => event.stopPropagation()}><div className="settings-title"><div><span className="auth-kicker">PREFERENCES</span><h2>Settings</h2></div><button className="icon-button" aria-label="Close settings" onClick={() => setSettingsOpen(false)}><X size={18} /></button></div><div className="settings-row"><div><strong>AI provider</strong><small>Responses powered by your connected API</small></div><span className="appearance-tag"><Sparkles size={14} /> DoomGPT API</span></div>      <div className="settings-row"><div><strong>Plan</strong><small>{billing?.isPaid ? `Access through ${new Date(billing.paidUntil * 1000).toLocaleDateString()}` : `${billing?.trialRemaining ?? 5} free replies left in this 7-day period${billing?.trialResetsAt ? ` · resets ${new Date(billing.trialResetsAt * 1000).toLocaleDateString()}` : ""}`}</small></div><button className="settings-plan-button" onClick={() => { setSettingsOpen(false); setBillingError(""); setUpgradeOpen(true); }}>{billing?.isPaid ? "Renew" : "Upgrade"}</button></div><div className="settings-row"><div><strong>Appearance</strong><small>DoomGPT's dark workspace</small></div><span className="appearance-tag"><Moon size={14} /> Dark</span></div><div className="settings-account"><span>ACCOUNT</span><p>{user.email}</p><button onClick={() => { setSettingsOpen(false); signOut(); }}><LogOut size={15} /> Sign out</button></div></section></div>}

      {upgradeOpen && <div className="modal-backdrop" onClick={() => setUpgradeOpen(false)}><section className="upgrade-modal" role="dialog" aria-modal="true" aria-labelledby="upgrade-title" onClick={(event) => event.stopPropagation()}><div className="upgrade-head"><div className="upgrade-logo"><BrandMark className="upgrade-brand-mark" /></div><button className="icon-button" aria-label="Close upgrade" onClick={() => setUpgradeOpen(false)}><X size={18} /></button></div><span className="auth-kicker">DOOMGPT PLUS</span><h2 id="upgrade-title">{billing?.isPaid ? "Your plan is active" : "Keep your momentum."}</h2><p className="upgrade-description">{billing?.isPaid ? `Your access is active until ${new Date(billing.paidUntil * 1000).toLocaleDateString()}. Add another 30 days whenever you need.` : "Get full access to DoomGPT after your five free replies every 7 days."}</p><div className="upgrade-price"><strong>₦12,000</strong><span> / 30 days</span></div><div className="upgrade-includes"><span><Check size={15} /> Unlimited replies while active</span><span><Check size={15} /> Saved conversations stay yours</span><span><Check size={15} /> Secure checkout with Paystack</span></div>{billingNotice && <p className="billing-notice">{billingNotice}</p>}{billingError && <p className="billing-error">{billingError}</p>}<button className="upgrade-submit" onClick={startCheckout} disabled={checkoutLoading || billingLoading}>{checkoutLoading ? "Opening secure checkout..." : billing?.isPaid ? "Add 30 days for ₦12,000" : "Upgrade for ₦12,000"}<ArrowUp size={16} /></button><p className="upgrade-footnote">One payment adds 30 days. Renew manually whenever you choose; no automatic charges.</p></section></div>}
    </div>
  );
}

export default App;