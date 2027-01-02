import { Children, isValidElement, useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { PushNotifications } from "@capacitor/push-notifications";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import hljs from "highlight.js/lib/common";
import {
  ArrowUp, Bell, Check, CircleHelp, Copy, Download, Ellipsis, FileText, LoaderCircle, LogOut,
  Menu, MessageSquare, Moon, Paperclip, Pencil, RefreshCw, Search, Settings2,
  ShieldCheck, Sparkles, Square, SquarePen, Sun, Trash2, Volume2, X,
} from "lucide-react";
import {
  extractFileContext,
  MAX_DOCUMENT_COUNT,
  MAX_DOCUMENT_SIZE,
  MAX_DOCUMENT_TEXT_LENGTH,
} from "./documents.js";
import { getSpeechText } from "./speech-text.js";

const SUGGESTIONS = [
  { title: "Start a learning path", detail: "Build an ethical hacking roadmap" },
  { title: "Explore a lab concept", detail: "Learn in an intentionally vulnerable environment" },
  { title: "Plan an authorized review", detail: "Scope a security check for a system you own" },
  { title: "Fix a vulnerability", detail: "Understand mitigations and verify the repair" },
];

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");
const ORION_TTS_URL = "https://tts.ehijieagbonhese25.workers.dev/tts";
const CACHED_ACCOUNT_KEY = "doomgpt.cachedAccount";
const THEME_STORAGE_KEY = "doomgpt.theme";
const DEFAULT_CHAT_AGENT = "help";
const IS_ANDROID_APP = Capacitor.getPlatform() === "android";

function MarkdownCodeBlock({ children }) {
  const [copyStatus, setCopyStatus] = useState("");
  const codeElement = Children.toArray(children).find(isValidElement);

  if (!codeElement) return <pre>{children}</pre>;

  const code = String(codeElement.props.children ?? "").replace(/\n$/, "");
  const language = codeElement.props.className?.match(/language-([\w-]+)/)?.[1] || "";
  const grammar = language && hljs.getLanguage(language);
  const languageLabel = grammar?.name || (language ? language.replace(/[-_]/g, " ") : "Code");
  const highlightedCode = grammar
    ? hljs.highlight(code, { language, ignoreIllegals: true }).value
    : hljs.highlightAuto(code).value;

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopyStatus("Copied");
    } catch (error) {
      console.error("Could not copy code block.", error);
      setCopyStatus("Copy failed");
    }
  }

  return (
    <div className="code-block">
      <div className="code-block-header">
        <span>{languageLabel}</span>
        <button type="button" onClick={copyCode} aria-label="Copy code">
          {copyStatus === "Copied" ? <Check size={13} /> : <Copy size={13} />}
          {copyStatus || "Copy"}
        </button>
      </div>
      <pre><code className="hljs" dangerouslySetInnerHTML={{ __html: highlightedCode }} /></pre>
    </div>
  );
}

function getSavedTheme() {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === "light" ? "light" : "dark";
  } catch (error) {
    console.error("Could not read the saved theme preference.", error);
    return "dark";
  }
}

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
  const [authMode, setAuthMode] = useState(
    () => new URLSearchParams(window.location.search).has("ref") ? "signup" : "login",
  );
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [verificationPending, setVerificationPending] = useState(false);
  const [verificationCode, setVerificationCode] = useState("");
  const [verificationNotice, setVerificationNotice] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [chats, setChats] = useState([]);
  const [chatAgent, setChatAgent] = useState(DEFAULT_CHAT_AGENT);
  const [activeChatId, setActiveChatId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState("");
  const [renamingChatId, setRenamingChatId] = useState("");
  const [chatNameDraft, setChatNameDraft] = useState("");
  const [theme, setTheme] = useState(getSavedTheme);
  const [themeError, setThemeError] = useState("");
  const [chatError, setChatError] = useState("");
  const [search, setSearch] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notificationPermission, setNotificationPermission] = useState(
    () => IS_ANDROID_APP ? "default" : typeof Notification === "undefined" ? "unavailable" : Notification.permission,
  );
  const [notificationError, setNotificationError] = useState("");
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [billing, setBilling] = useState(null);
  const [billingLoading, setBillingLoading] = useState(false);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [billingError, setBillingError] = useState("");
  const [billingNotice, setBillingNotice] = useState("");
  const [referralCopyStatus, setReferralCopyStatus] = useState("");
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
  const chatAbortRef = useRef(null);
  const activeChatIdRef = useRef(null);
  const pendingChatIdsRef = useRef(new Set());
  const messageHoldTimerRef = useRef(null);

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
    let active = true;
    async function syncChats() {
      try {
        const { chats: savedChats } = await api("/chats");
        if (!active) return;
        const pendingChatIds = new Set(savedChats.filter((chat) => chat.hasPendingReply).map((chat) => chat.id));
        const completedChatIds = [...pendingChatIdsRef.current].filter((chatId) => !pendingChatIds.has(chatId));
        pendingChatIdsRef.current = pendingChatIds;
        setChats(savedChats);

        for (const chatId of completedChatIds) {
          try {
            const data = await api(`/chats/${chatId}`);
            if (!active) return;
            if (activeChatIdRef.current === chatId) setMessages(data.messages);
            const latestAssistantReply = [...data.messages].reverse()
              .find((message) => message.role === "assistant");
            const failed = latestAssistantReply?.status === "failed";
            const title = "DoomGPT";
            const replyPreview = latestAssistantReply?.content
              ?.replace(/```[\s\S]*?```/g, "[code block]")
              .replace(/\s+/g, " ")
              .trim();
            const body = failed
              ? "I couldn't finish this reply. Open the chat and try again."
              : replyPreview
                ? `${replyPreview.slice(0, 240)}${replyPreview.length > 240 ? "..." : ""}`
                : "Your reply is ready. Tap to open the conversation.";
            if (
              typeof Notification !== "undefined"
              && Notification.permission === "granted"
              && !(document.visibilityState === "visible" && activeChatIdRef.current === chatId)
            ) {
              const registration = await navigator.serviceWorker?.getRegistration();
              if (registration) {
                await registration.showNotification(title, {
                  body,
                  icon: "/doomgpt-logo.svg",
                  tag: `doomgpt-reply-${latestAssistantReply?.id || chatId}`,
                  data: { chatId },
                });
              } else {
                new Notification(title, {
                  body,
                  icon: "/doomgpt-logo.svg",
                  tag: `doomgpt-reply-${latestAssistantReply?.id || chatId}`,
                });
              }
            }
          } catch (error) {
            console.error("Could not refresh a completed DoomGPT reply.", error);
          }
        }
      } catch (error) {
        if (active) setChatError(error.message);
      }
    }

    syncChats();
    const intervalId = window.setInterval(syncChats, 5000);
    return () => {
      active = false;
      window.clearInterval(intervalId);
      pendingChatIdsRef.current.clear();
    };
  }, [user]);

  useEffect(() => {
    if (!IS_ANDROID_APP || !user || user.offline) return;
    let active = true;
    const listeners = [];
    async function addListener(eventName, handler) {
      const listener = await PushNotifications.addListener(eventName, handler);
      if (active) listeners.push(listener);
      else await listener.remove();
    }

    async function initializePushNotifications() {
      await addListener("registration", ({ value }) => {
        api("/notifications/device", {
          method: "POST",
          body: JSON.stringify({ token: value }),
        }).then(() => setNotificationError("")).catch((error) => {
          console.error("Could not register this device for DoomGPT notifications.", error);
          setNotificationError("Could not save this phone's push registration. Check your connection and try again.");
        });
      });
      await addListener("registrationError", (error) => {
        console.error("Android push notification registration failed.", error);
        setNotificationError("Could not register this phone for push notifications. Check Firebase setup and try again.");
      });
      await addListener("pushNotificationReceived", async (notification) => {
        if (document.visibilityState === "visible"
          && activeChatIdRef.current === notification.data?.chatId) return;
        try {
          await LocalNotifications.schedule({
            notifications: [{
              id: Math.max(1, Date.now() % 2147483647),
              title: notification.title || "DoomGPT",
              body: notification.body || "Your reply is ready.",
              channelId: "doomgpt_replies",
              extra: notification.data,
            }],
          });
        } catch (error) {
          console.error("Could not display a DoomGPT notification while the app is open.", error);
        }
      });
      await addListener("pushNotificationActionPerformed", ({ notification }) => {
        const chatId = notification.data?.chatId;
        if (typeof chatId === "string" && chatId) {
          window.location.assign(`/?chatId=${encodeURIComponent(chatId)}`);
        }
      });
      const localActionListener = await LocalNotifications.addListener("localNotificationActionPerformed", ({ notification }) => {
        const chatId = notification.extra?.chatId;
        if (typeof chatId === "string" && chatId) {
          window.location.assign(`/?chatId=${encodeURIComponent(chatId)}`);
        }
      });
      if (active) listeners.push(localActionListener);
      else await localActionListener.remove();

      await LocalNotifications.createChannel({
        id: "doomgpt_replies",
        name: "DoomGPT replies",
        description: "Alerts when an assistant reply is ready",
        importance: 5,
        vibration: true,
        visibility: 1,
      });
      const [localPermission, pushPermission] = await Promise.all([
        LocalNotifications.checkPermissions(),
        PushNotifications.checkPermissions(),
      ]);
      if (!active) return;
      const permissionGranted = localPermission.display === "granted"
        && pushPermission.receive === "granted";
      setNotificationPermission(permissionGranted
        ? "granted"
        : localPermission.display === "denied" || pushPermission.receive === "denied"
          ? "denied"
          : "default");
      if (permissionGranted) await PushNotifications.register();
    }

    initializePushNotifications().catch((error) => {
      if (active) {
        console.error("Could not initialize Android push notifications.", error);
        setNotificationError("Could not initialize phone notifications. Please try again.");
      }
    });
    return () => {
      active = false;
      listeners.forEach((listener) => listener.remove());
    };
  }, [user]);

  useEffect(() => {
    activeChatIdRef.current = activeChatId;
  }, [activeChatId]);

  useEffect(() => {
    const requestedChatId = new URLSearchParams(window.location.search).get("chatId");
    if (!requestedChatId || !chats.some((chat) => chat.id === requestedChatId)) return;
    window.history.replaceState({}, "", window.location.pathname);
    openChat(requestedChatId);
  }, [chats]);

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
    if (!user || user.offline || billing?.isPaid || !billing?.weeklyCreditsResetsAt) return;
    let active = true;
    const resetDelay = Math.max(0, billing.weeklyCreditsResetsAt * 1000 - Date.now() + 1000);
    const timeoutId = window.setTimeout(() => {
      api("/billing/status").then(({ billing: status }) => {
        if (active) setBilling(status);
      }).catch((error) => {
        if (active) setBillingError(error.message);
      });
    }, resetDelay);

    return () => {
      active = false;
      window.clearTimeout(timeoutId);
    };
  }, [user, billing?.isPaid, billing?.weeklyCreditsResetsAt]);

  useEffect(() => {
    if (!billing?.isPaid && chatAgent === "code") setChatAgent("help");
  }, [billing?.isPaid, chatAgent]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, sending]);

  useEffect(() => () => {
    speechRequestIdRef.current += 1;
    speechAbortRef.current?.abort();
    chatAbortRef.current?.abort();
    if (messageHoldTimerRef.current) clearTimeout(messageHoldTimerRef.current);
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
    setVerificationNotice("");
    setAuthLoading(true);
    try {
      const endpoint = authMode === "signup" ? "/auth/signup" : "/auth/login";
      const referralCode = authMode === "signup"
        ? new URLSearchParams(window.location.search).get("ref")
        : null;
      const result = await api(endpoint, {
        method: "POST",
        body: JSON.stringify({ email, password, ...(referralCode ? { referralCode } : {}) }),
      });
      if (result.verificationRequired) {
        setVerificationPending(true);
        setVerificationCode("");
        setPassword("");
        setVerificationNotice(`We sent a six-digit code to ${email}. It expires in 10 minutes.`);
        return;
      }
      completeAuthentication(result.user);
    } catch (error) {
      setAuthError(error.message);
    } finally {
      setAuthLoading(false);
    }
  }

  function completeAuthentication(authenticatedUser) {
    setUser(authenticatedUser);
    localStorage.setItem(CACHED_ACCOUNT_KEY, authenticatedUser.email);
    setOfflineMode(false);
    setPassword("");
  }

  async function verifyEmail(event) {
    event.preventDefault();
    setAuthError("");
    setVerificationNotice("");
    setAuthLoading(true);
    try {
      const { user: authenticatedUser } = await api("/auth/verify-email", {
        method: "POST",
        body: JSON.stringify({ email, code: verificationCode }),
      });
      completeAuthentication(authenticatedUser);
    } catch (error) {
      setAuthError(error.message);
    } finally {
      setAuthLoading(false);
    }
  }

  async function resendVerificationCode() {
    setAuthError("");
    setVerificationNotice("");
    setAuthLoading(true);
    try {
      await api("/auth/resend-verification", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      setVerificationPending(true);
      setVerificationCode("");
      setVerificationNotice(`If ${email} needs verification, a new code has been sent.`);
    } catch (error) {
      setAuthError(error.message);
    } finally {
      setAuthLoading(false);
    }
  }

  function changeAuthMode(nextMode) {
    setAuthMode(nextMode);
    setAuthError("");
    setVerificationNotice("");
    setVerificationPending(false);
    setVerificationCode("");
  }

  async function copyReferralLink() {
    if (!billing?.referralCode) return;
    setReferralCopyStatus("");
    try {
      const appOrigin = API_BASE_URL ? new URL(API_BASE_URL).origin : window.location.origin;
      const referralUrl = new URL("/", appOrigin);
      referralUrl.searchParams.set("ref", billing.referralCode);
      await navigator.clipboard.writeText(referralUrl.toString());
      setReferralCopyStatus("Invite link copied.");
    } catch (error) {
      console.error("Could not copy the referral link.", error);
      setReferralCopyStatus("Could not copy the invite link.");
    }
  }

  function saveTheme(nextTheme) {
    setTheme(nextTheme);
    setThemeError("");
    try {
      localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
    } catch (error) {
      console.error("Could not save the theme preference.", error);
      setThemeError("Theme changed, but this device could not save the preference.");
    }
  }

  function canEditMessage(message) {
    return message.role === "user" && !message.content.includes("[Attached files:");
  }

  function beginEditingMessage(message) {
    if (!canEditMessage(message) || sending
      || messages.some((item) => item.role === "assistant" && item.status === "pending")) return;
    if (documents.length) {
      setChatError("Remove pending files before editing a message.");
      return;
    }
    stopSpeech();
    setEditingMessageId(message.id);
    setInput(message.content);
    setChatError("");
    inputRef.current?.focus();
  }

  function startMessageHold(message, event) {
    if (!canEditMessage(message) || sending || event.button !== 0) return;
    if (messageHoldTimerRef.current) clearTimeout(messageHoldTimerRef.current);
    messageHoldTimerRef.current = window.setTimeout(() => {
      messageHoldTimerRef.current = null;
      beginEditingMessage(message);
    }, 500);
  }

  function cancelMessageHold() {
    if (messageHoldTimerRef.current) {
      clearTimeout(messageHoldTimerRef.current);
      messageHoldTimerRef.current = null;
    }
  }

  function cancelMessageEdit() {
    setEditingMessageId("");
    setInput("");
    setChatError("");
    inputRef.current?.focus();
  }

  function startNewChat() {
    stopSpeech();
    cancelMessageEdit();
    activeChatIdRef.current = null;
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
    activeChatIdRef.current = chatId;
    setEditingMessageId("");
    setInput("");
    setActiveChatId(chatId);
    setMessages([]);
    setChatError("");
    setDocuments([]);
    setSidebarOpen(false);
    try {
      const data = await api(`/chats/${chatId}`);
      if (activeChatIdRef.current === chatId) {
        setMessages(data.messages);
      }
    } catch (error) {
      setChatError(error.message);
    }
  }

  async function sendMessage(event, sendOptions = {}) {
    event?.preventDefault();
    if (chatAgent === "code" && !billing?.isPaid) {
      setBillingError("");
      setUpgradeOpen(true);
      return;
    }
    const submittedFromChatId = activeChatId;
    const editMessageId = sendOptions.editMessageId || editingMessageId;
    const text = typeof sendOptions.text === "string" ? sendOptions.text.trim() : input.trim();
    if (editMessageId && documents.length) {
      setChatError("Remove pending files before editing a message.");
      return;
    }
    if ((!text && !documents.length) || sending || documentProcessing
      || messages.some((message) => message.role === "assistant" && message.status === "pending")) return;
    if (!IS_ANDROID_APP && typeof Notification !== "undefined" && Notification.permission === "default") {
      enableNotifications();
    }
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
    if (!editMessageId) {
      setMessages((current) => [...current, {
        id: `pending-${Date.now()}`,
        role: "user",
        content: messageContent,
      }]);
    } else {
      setEditingMessageId(editMessageId);
    }
    setInput("");
    setSending(true);
    setChatError("");
    const controller = new AbortController();
    chatAbortRef.current = controller;
    try {
      const result = await api("/chat", {
        method: "POST",
        body: JSON.stringify({
          chatId: activeChatId,
          message: prompt,
          agent: chatAgent,
          documents: attachedDocuments,
          editMessageId: editMessageId || undefined,
        }),
        signal: controller.signal,
      });
      pendingChatIdsRef.current.add(result.chat.id);
      if (activeChatIdRef.current === submittedFromChatId) {
        activeChatIdRef.current = result.chat.id;
        setActiveChatId(result.chat.id);
        if (editMessageId) {
          const editIndex = previousMessages.findIndex(({ id }) => id === editMessageId);
          const earlierMessages = editIndex < 0 ? previousMessages : previousMessages.slice(0, editIndex);
          setMessages([...earlierMessages, result.userMessage, result.assistantMessage]);
          setEditingMessageId("");
        } else {
          setMessages([...previousMessages, result.userMessage, result.assistantMessage]);
        }
      }
      setBilling(result.billing);
      setDocuments([]);
      setChats((current) => [
        result.chat,
        ...current.filter((chat) => chat.id !== result.chat.id),
      ]);
    } catch (error) {
      if (activeChatIdRef.current === submittedFromChatId) {
        setMessages(previousMessages);
        setInput(text);
        if (editMessageId) setEditingMessageId(editMessageId);
      }
      if (controller.signal.aborted) {
        setChatError("Response generation stopped. You can try again.");
      } else if (error.status === 402) {
        setBilling(error.data?.billing || billing);
        setBillingError("");
        setUpgradeOpen(true);
      } else if (error.status === 403 && error.data?.billing) {
        setBilling(error.data.billing);
        setBillingError("");
        setUpgradeOpen(true);
      } else {
        setChatError(error.message);
      }
    } finally {
      if (chatAbortRef.current === controller) chatAbortRef.current = null;
      setSending(false);
      inputRef.current?.focus();
    }
  }

  async function enableNotifications() {
    setNotificationError("");
    if (IS_ANDROID_APP) {
      try {
        const localPermission = await LocalNotifications.requestPermissions();
        const pushPermission = await PushNotifications.requestPermissions();
        if (localPermission.display !== "granted" || pushPermission.receive !== "granted") {
          setNotificationPermission(
            localPermission.display === "denied" || pushPermission.receive === "denied"
              ? "denied"
              : "default",
          );
          return;
        }
        await LocalNotifications.createChannel({
          id: "doomgpt_replies",
          name: "DoomGPT replies",
          description: "Alerts when an assistant reply is ready",
          importance: 5,
          vibration: true,
          visibility: 1,
        });
        await PushNotifications.register();
        setNotificationPermission("granted");
      } catch (error) {
        console.error("Could not enable Android push notifications.", error);
        setNotificationError("Phone notifications could not be enabled. Please try again.");
      }
      return;
    }
    if (typeof Notification === "undefined") {
      setNotificationPermission("unavailable");
      return;
    }
    try {
      setNotificationPermission(await Notification.requestPermission());
    } catch (error) {
      console.error("Could not request notification permission.", error);
      setNotificationError("Notifications could not be enabled. Please try again.");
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

  function startRenamingChat(chat) {
    setRenamingChatId(chat.id);
    setChatNameDraft(chat.title);
    setChatError("");
  }

  function cancelRenamingChat() {
    setRenamingChatId("");
    setChatNameDraft("");
  }

  async function saveChatName(event, chatId) {
    event.preventDefault();
    const title = chatNameDraft.trim();
    if (!title || title.length > 64 || /[\r\n]/.test(title)) {
      setChatError("Chat names must be between 1 and 64 characters on one line.");
      return;
    }

    try {
      const { chat } = await api(`/chats/${chatId}`, {
        method: "PATCH",
        body: JSON.stringify({ title }),
      });
      setChats((current) => current.map((item) => (item.id === chat.id
        ? { ...item, title: chat.title }
        : item)));
      cancelRenamingChat();
    } catch (error) {
      setChatError(error.message);
    }
  }

  function exportConversation() {
    if (!messages.length) return;
    const title = chats.find((chat) => chat.id === activeChatId)?.title || "DoomGPT conversation";
    const markdown = [
      `# ${title.replace(/[\r\n]+/g, " ")}`,
      ...messages.map(({ role, content }) => `## ${role === "assistant" ? "DoomGPT" : "You"}\n\n${content}`),
    ].join("\n\n---\n\n");
    const fileName = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 64)
      || "doomgpt-conversation";
    const url = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${fileName}.md`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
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
    const speechText = getSpeechText(message.content);
    if (!speechText) {
      setSpeechError({ messageId: message.id, message: "There is no text to read outside code blocks." });
      return;
    }

    const requestId = speechRequestIdRef.current;
    const controller = new AbortController();
    speechAbortRef.current = controller;
    setSpeechLoadingId(message.id);

    try {
      const response = await fetch(ORION_TTS_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: speechText, voice: "orion" }),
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
  const replyPending = messages.some((message) => message.role === "assistant" && message.status === "pending");
  let latestUserMessage = null;
  const precedingUserMessages = messages.map((message) => {
    const precedingUserMessage = latestUserMessage;
    if (message.role === "user") latestUserMessage = message;
    return precedingUserMessage;
  });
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
            <div className="auth-panel-top"><span className="auth-kicker">{verificationPending ? "EMAIL VERIFICATION" : authMode === "login" ? "WELCOME BACK" : "START LEARNING"}</span><span className="auth-status"><span /> SECURE ACCESS</span></div>
            <h2>{verificationPending ? "Check your inbox" : authMode === "login" ? "Sign in" : "Create your account"}</h2>
            <p className="auth-subtitle">{verificationPending ? `Enter the six-digit code sent to ${email}.` : authMode === "login" ? "Continue your cybersecurity learning." : "Create your ethical security learning space."}</p>
            {verificationPending ? (
              <form className="auth-form" onSubmit={verifyEmail}>
                <label htmlFor="verification-code">VERIFICATION CODE</label>
                <input id="verification-code" type="text" inputMode="numeric" autoComplete="one-time-code" placeholder="000000" value={verificationCode} onChange={(event) => setVerificationCode(event.target.value.replace(/\D/g, "").slice(0, 6))} pattern="[0-9]{6}" maxLength={6} required />
                {verificationNotice && <p className="form-notice" role="status">{verificationNotice}</p>}
                {authError && <p className="form-error">{authError}</p>}
                <button className="auth-submit" type="submit" disabled={authLoading || verificationCode.length !== 6}>{authLoading ? "Verifying..." : "Verify email"}<ArrowUp size={16} /></button>
                <button className="auth-resend" type="button" onClick={resendVerificationCode} disabled={authLoading}>Resend code</button>
              </form>
            ) : (
              <form className="auth-form" onSubmit={submitAuth}>
                <label htmlFor="email">EMAIL ADDRESS</label>
                <input id="email" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(event) => setEmail(event.target.value)} required />
                <label htmlFor="password">PASSWORD</label>
                <input id="password" type="password" autoComplete={authMode === "login" ? "current-password" : "new-password"} placeholder="At least 8 characters" value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} required />
                {authError && <p className="form-error">{authError}</p>}
                <button className="auth-submit" type="submit" disabled={authLoading}>{authLoading ? "Please wait..." : authMode === "login" ? "Sign in" : "Create account"}<ArrowUp size={16} /></button>
                {authMode === "login" && <button className="auth-resend" type="button" onClick={resendVerificationCode} disabled={authLoading || !email.trim()}>Resend verification code</button>}
              </form>
            )}
            {verificationPending
              ? <p className="auth-switch">Wrong email address?<button onClick={() => changeAuthMode(authMode)}>Change email</button></p>
              : <p className="auth-switch">{authMode === "login" ? "New to DoomGPT?" : "Already have an account?"}<button onClick={() => changeAuthMode(authMode === "login" ? "signup" : "login")}>{authMode === "login" ? "Create an account" : "Sign in"}</button></p>}
            <div className="auth-privacy"><ShieldCheck size={15} /><span>Your conversations stay yours. Protected with secure, HttpOnly sessions.</span></div>
          </section>
        </div>
        <footer className="auth-footer"><span>DOOMGPT / 01</span><span>BUILT FOR RESPONSIBLE SECURITY</span><span>© 2026</span></footer>
      </main>
    );
  }

  return (
    <div className={`app-shell ${sidebarOpen ? "sidebar-visible" : ""}`} data-theme={theme}>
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
              {renamingChatId === chat.id ? (
                <form className="history-rename-form" onSubmit={(event) => saveChatName(event, chat.id)}>
                  <input
                    autoFocus
                    maxLength={64}
                    value={chatNameDraft}
                    aria-label="Chat name"
                    onChange={(event) => setChatNameDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.preventDefault();
                        cancelRenamingChat();
                      }
                    }}
                  />
                  <button type="submit" aria-label="Save chat name"><Check size={14} /></button>
                  <button type="button" onClick={cancelRenamingChat} aria-label="Cancel renaming"><X size={14} /></button>
                </form>
              ) : (
                <>
                  <button className="history-open" onClick={() => openChat(chat.id)}><MessageSquare size={15} /><span>{chat.title}</span>{chat.hasPendingReply && <span className="pending-indicator" aria-label="Reply in progress" />}</button>
                  <div className="history-actions">
                    <button className="history-rename" aria-label={`Rename ${chat.title}`} onClick={() => startRenamingChat(chat)}><Pencil size={14} /></button>
                    <button className="history-delete" aria-label={`Delete ${chat.title}`} onClick={() => deleteChat(chat.id)}><Trash2 size={14} /></button>
                  </div>
                </>
              )}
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
          <div className="topbar-left">
            <button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setSidebarOpen(true)}><Menu size={19} /></button>
            <div className="api-provider">
              <span className="model-spark"><Sparkles size={14} /></span>
              <select
                aria-label="Chat agent"
                value={chatAgent}
                onChange={(event) => setChatAgent(event.target.value)}
              >
                <option value="help">Help Agent</option>
                <option value="code" disabled={!billing?.isPaid}>Code Agent · Pro</option>
              </select>
            </div>
          </div>
          <div className="topbar-right">
            {messages.length > 0 && <button className="icon-button topbar-export" aria-label="Export conversation as Markdown" title="Export Markdown" onClick={exportConversation}><Download size={16} /></button>}
            {billing && <div className="plan-status">
              <button className={`plan-badge ${billing.isPaid ? "paid" : ""}`} onClick={() => { setBillingError(""); setUpgradeOpen(true); }}>
                {billingLoading ? "CHECKING" : billing.isPaid ? "PRO ACTIVE" : `${billing.creditsRemaining} CREDITS`}
              </button>
              {!billing.isPaid && !billingLoading && <small className="plan-renewal">
                {`${billing.weeklyCreditsRemaining}/5 weekly · ${billing.bonusCredits} bonus saved`}
                {billing.weeklyCreditsResetsAt
                  ? ` · Renews ${new Date(billing.weeklyCreditsResetsAt * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`
                  : " · 5 credits renew 7 days after first reply"}
              </small>}
            </div>}
            <span className={`topbar-label ${offlineMode ? "offline" : ""}`}><span className="pulse-dot" /> {offlineMode ? "OFFLINE · READ ONLY" : "PRIVATE SESSION"}</span>
            <button className="icon-button topbar-help" aria-label="Help" title="Help"><CircleHelp size={17} /></button>
          </div>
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
            <div className="message-list">
              {messages.map((message, index) => {
                const previousUserMessage = precedingUserMessages[index];
                const isLatestAssistant = message.role === "assistant" && index === messages.length - 1;
                const editable = canEditMessage(message);
                return (
                  <article
                    className={`message-row ${message.role} ${editingMessageId === message.id ? "editing" : ""}`}
                    key={message.id}
                    onPointerDown={message.role === "user" ? (event) => startMessageHold(message, event) : undefined}
                    onPointerUp={message.role === "user" ? cancelMessageHold : undefined}
                    onPointerCancel={message.role === "user" ? cancelMessageHold : undefined}
                    onPointerLeave={message.role === "user" ? cancelMessageHold : undefined}
                    onContextMenu={message.role === "user" && editable ? (event) => {
                      event.preventDefault();
                      beginEditingMessage(message);
                    } : undefined}
                  >
                    <div className="message-avatar">{message.role === "assistant" ? <BrandMark className="mini-mark" /> : <span className="user-mark">{user.email.slice(0, 1).toUpperCase()}</span>}</div>
                    <div className="message-content">
                      <div className="message-label">{message.role === "assistant" ? "DOOMGPT" : "YOU"}</div>
                      <div className="markdown-body">{message.status !== "pending" && <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ pre: MarkdownCodeBlock }}>{message.content}</ReactMarkdown>}</div>
                      {message.role === "assistant" && message.status === "pending" && (
                        <div className="message-status" role="status"><span className="thinking-state"><span /><span /><span /></span>Waiting for the API...</div>
                      )}
                      {message.role === "assistant" && message.status !== "pending" && message.status !== "failed" && (
                        <div className="message-actions">
                          <button onClick={() => copyMessage(message)}>{copiedId === message.id ? <Check size={14} /> : <Copy size={14} />}{copiedId === message.id ? "Copied" : "Copy"}</button>
                          <button type="button" onClick={() => toggleSpeech(message)} aria-label={speechPlayingId === message.id ? "Stop Orion voice" : "Listen with Orion"} title={speechPlayingId === message.id ? "Stop voice playback" : "Listen with Orion"}>
                            {speechLoadingId === message.id ? <LoaderCircle size={14} /> : speechPlayingId === message.id ? <Square size={13} /> : <Volume2 size={14} />}
                            {speechLoadingId === message.id ? "Preparing..." : speechPlayingId === message.id ? "Stop" : "Listen · Orion"}
                          </button>
                          {isLatestAssistant && previousUserMessage && (
                            <button
                              type="button"
                              onClick={() => sendMessage(null, { text: previousUserMessage.content, editMessageId: previousUserMessage.id })}
                              disabled={sending || !canEditMessage(previousUserMessage)}
                              title={canEditMessage(previousUserMessage) ? "Regenerate this reply" : "File messages cannot be regenerated"}
                            >
                              <RefreshCw size={13} /> Regenerate
                            </button>
                          )}
                          {speechError?.messageId === message.id && <span className="speech-error" role="status">{speechError.message}</span>}
                        </div>
                      )}
                      {message.role === "user" && (
                        <div className="message-actions">
                          <button
                            type="button"
                            onClick={() => beginEditingMessage(message)}
                            disabled={!editable || sending || documentProcessing || replyPending}
                            aria-label={editable ? "Edit message" : "Messages with files cannot be edited"}
                            title={editable ? "Edit message" : "Files aren't retained; send a new message to edit this turn"}
                          >
                            <Pencil size={13} /> Edit
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
              {sending && <div className="message-row assistant"><div className="message-avatar"><BrandMark className="mini-mark" /></div><div className="thinking-state"><span /><span /><span /></div></div>}
              <div ref={bottomRef} />
            </div>
          )}
        </section>

        <div className="composer-dock">
          {editingMessageId && <div className="editing-banner">
            <div><strong>Editing message</strong><small>Sending will replace the reply and remove later messages.</small></div>
            <button type="button" onClick={cancelMessageEdit} disabled={sending} aria-label="Cancel editing"><X size={15} /></button>
          </div>}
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
            <textarea ref={inputRef} value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendMessage(); } }} placeholder={offlineMode ? "Reconnect to send a message..." : replyPending ? "DoomGPT is finishing your reply..." : editingMessageId ? "Edit your message..." : "Ask about ethical cybersecurity..."} rows={1} maxLength={8000} aria-label="Message DoomGPT" disabled={offlineMode || sending || replyPending} />
            <div className="composer-tools">
              <span className="composer-hint"><span className="composer-indicator" /> AI CAN MAKE MISTAKES. CHECK IMPORTANT INFO.</span>
              <div className="composer-actions">
                <input ref={documentInputRef} className="document-input" type="file" multiple onChange={addFiles} disabled={sending || replyPending || editingMessageId || documentProcessing || offlineMode || documents.length >= MAX_DOCUMENT_COUNT} />
                <button type="button" className="document-button" onClick={() => documentInputRef.current?.click()} disabled={sending || replyPending || editingMessageId || documentProcessing || offlineMode || documents.length >= MAX_DOCUMENT_COUNT} aria-label="Attach file" title="Attach file"><Paperclip size={16} /></button>
                {sending ? (
                  <button type="button" className="stop-button" disabled aria-label="Sending message" title="Sending message"><LoaderCircle size={14} /></button>
                ) : (
                  <button type="submit" className={`send-button ${input.trim() || documents.length ? "ready" : ""}`} disabled={(!input.trim() && !documents.length) || documentProcessing || offlineMode || replyPending} aria-label="Send message"><ArrowUp size={18} /></button>
                )}
              </div>
            </div>
          </form>
        </div>
        <div className="ambient-label">DOOM<span>/</span>GPT <span className="ambient-rule" /> THINK WITHOUT LIMITS</div>
      </main>

      {settingsOpen && <div className="modal-backdrop" onClick={() => setSettingsOpen(false)}>
        <section className="settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title" onClick={(event) => event.stopPropagation()}>
          <div className="settings-title">
            <div><span className="auth-kicker">PREFERENCES</span><h2 id="settings-title">Settings</h2><p>Manage your account and workspace preferences.</p></div>
            <button className="icon-button" aria-label="Close settings" onClick={() => setSettingsOpen(false)}><X size={18} /></button>
          </div>
          <div className="settings-row">
            <div><strong>AI provider</strong><small>Responses powered by your connected API</small></div>
            <span className="appearance-tag"><Sparkles size={14} /> DoomGPT API</span>
          </div>
          <div className="settings-row">
            <div>
              <strong>Plan</strong>
              <small>{billing?.isPaid
                ? `Access through ${new Date(billing.paidUntil * 1000).toLocaleDateString()}`
                : `${billing?.weeklyCreditsRemaining ?? 5} of 5 weekly credits${billing?.bonusCredits ? ` · ${billing.bonusCredits} bonus credits saved` : ""}${billing?.weeklyCreditsResetsAt ? ` · renews ${new Date(billing.weeklyCreditsResetsAt * 1000).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : " · renews 7 days after your first reply"}`}</small>
            </div>
            <button className="settings-plan-button" onClick={() => { setSettingsOpen(false); setBillingError(""); setUpgradeOpen(true); }}>{billing?.isPaid ? "Renew" : "Upgrade"}</button>
          </div>
          <div className="settings-row">
            <div>
              <strong>Invite friends</strong>
              <small>Earn 2 bonus credits when someone creates an account with your link. Bonus credits stay until used.</small>
            </div>
            <button className="settings-plan-button" onClick={copyReferralLink} disabled={!billing?.referralCode}>
              <Copy size={12} /> Copy link
            </button>
          </div>
          {referralCopyStatus && <p className={referralCopyStatus.startsWith("Could not") ? "billing-error" : "billing-notice"} role="status">{referralCopyStatus}</p>}
          <div className="settings-row">
            <div><strong>Appearance</strong><small>Saved on this device</small></div>
            <button className="theme-toggle" type="button" onClick={() => saveTheme(theme === "dark" ? "light" : "dark")} aria-pressed={theme === "light"}>
              {theme === "dark" ? <Moon size={14} /> : <Sun size={14} />}
              {theme === "dark" ? "Dark" : "Light"}
            </button>
          </div>
          <div className="settings-row">
            <div><strong>Reply notifications</strong><small>{notificationPermission === "granted" ? IS_ANDROID_APP ? "Phone alerts are enabled for replies, even when DoomGPT is closed." : "You will be notified when a reply finishes while you're away from its chat." : notificationPermission === "denied" ? IS_ANDROID_APP ? "Notifications are blocked in Android app settings." : "Notifications are blocked in your browser settings." : notificationPermission === "unavailable" ? "Notifications are not available in this browser." : IS_ANDROID_APP ? "Enable phone alerts to get replies when DoomGPT is closed." : "Allow notifications to know when a reply is ready while you're away from its chat."}</small></div>
            <button className="theme-toggle" type="button" onClick={enableNotifications} disabled={(notificationPermission === "granted" && !notificationError) || notificationPermission === "unavailable"}>
              <Bell size={14} />{notificationError ? "Retry" : notificationPermission === "granted" ? "Enabled" : notificationPermission === "denied" ? "Blocked" : "Enable"}
            </button>
          </div>
          {notificationError && <p className="theme-error" role="status">{notificationError}</p>}
          {themeError && <p className="theme-error" role="status">{themeError}</p>}
          <div className="settings-account">
            <span>ACCOUNT</span><p>{user.email}</p>
            <button onClick={() => { setSettingsOpen(false); signOut(); }}><LogOut size={15} /> Sign out</button>
          </div>
        </section>
      </div>}

      {upgradeOpen && <div className="modal-backdrop" onClick={() => setUpgradeOpen(false)}><section className="upgrade-modal" role="dialog" aria-modal="true" aria-labelledby="upgrade-title" onClick={(event) => event.stopPropagation()}><div className="upgrade-head"><div className="upgrade-logo"><BrandMark className="upgrade-brand-mark" /></div><button className="icon-button" aria-label="Close upgrade" onClick={() => setUpgradeOpen(false)}><X size={18} /></button></div><span className="auth-kicker">DOOMGPT PLUS</span><h2 id="upgrade-title">{billing?.isPaid ? "Your plan is active" : "Keep your momentum."}</h2><p className="upgrade-description">{billing?.isPaid ? `Your access is active until ${new Date(billing.paidUntil * 1000).toLocaleDateString()}. Add another 30 days whenever you need.` : "Unlock Code Agent and unlimited replies while your Pro plan is active."}</p><div className="upgrade-price"><strong>₦12,000</strong><span> / 30 days</span></div><div className="upgrade-includes"><span><Check size={15} /> Code Agent access</span><span><Check size={15} /> Unlimited replies while active</span><span><Check size={15} /> Saved conversations stay yours</span><span><Check size={15} /> Secure checkout with Paystack</span></div>{billingNotice && <p className="billing-notice">{billingNotice}</p>}{billingError && <p className="billing-error">{billingError}</p>}<button className="upgrade-submit" onClick={startCheckout} disabled={checkoutLoading || billingLoading}>{checkoutLoading ? "Opening secure checkout..." : billing?.isPaid ? "Add 30 days for ₦12,000" : "Upgrade for ₦12,000"}<ArrowUp size={16} /></button><p className="upgrade-footnote">One payment adds 30 days. Renew manually whenever you choose; no automatic charges.</p></section></div>}
    </div>
  );
}

export default App;