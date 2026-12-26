import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  BellRing,
  Bot,
  MapPin,
  Radio,
  RefreshCw,
  ShieldCheck,
  Target,
  Trophy,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  type BallEventDto,
  type ChatMessageDto,
  type LeaderboardEntryDto,
  type MatchDetailDto,
  type PredictionBucket,
  type PredictionDto,
  type ServerWsMessage,
} from '@krikbuzz/shared';
import { WicketAlertsControl } from '../components/WicketAlertsControl';
import { TeamFlag } from '../components/TeamFlag';
import { AskMatchSection } from '../components/match/AskMatchSection';
import { BallFeedSection } from '../components/match/BallFeedSection';
import { FanChatSidebar } from '../components/match/FanChatSidebar';
import { PredictionsSection } from '../components/match/PredictionsSection';
import {
  applyBallsToMatchDetail,
  getBallBadgeStyle,
  getBallBadgeText,
  type AskThreadEntry,
  type InteractiveTab,
  type WsConnectionStatus,
} from '../components/match/matchHelpers';
import { useAuth } from '../context/AuthContext';
import { ApiClientError, apiClient } from '../lib/api';
import {
  loadCachedMatchScorecard,
  saveCachedMatchScorecard,
} from '../lib/offlineScorecardDb';
import {
  getPopupAlertsPreference,
  showLocalWicketPopup,
} from '../lib/push';
import {
  getSpeechRecognitionConstructor,
  isMediaRecorderSupported,
  isSpeechSynthesisSupported,
  mapSpeechErrorMessage,
  pickRecorderMimeType,
  primeMicrophoneAccess,
  speakAnswerText,
  stopSpeakingText,
  type SpeechRecognitionInstance,
} from '../lib/voice';
import { buildMatchWsUrl, mergeBallEvents } from '../lib/ws';

type PageState =
  | { status: 'loading' }
  | { status: 'not_found'; message: string }
  | { status: 'error'; message: string }
  | { status: 'ready'; match: MatchDetailDto };

export function MatchDetailPage() {
  const { matchId } = useParams<{ matchId: string }>();
  const resolvedMatchId = matchId?.trim() ?? '';
  const { user, token } = useAuth();

  const [pageState, setPageState] = useState<PageState>({ status: 'loading' });
  const [balls, setBalls] = useState<BallEventDto[]>([]);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('connecting');
  const [reconnectTrigger, setReconnectTrigger] = useState(0);
  const [activeTab, setActiveTab] = useState<InteractiveTab>('ask');

  // Chat state
  const [chatMessages, setChatMessages] = useState<ChatMessageDto[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatSending, setChatSending] = useState(false);

  // Predictions & Leaderboard state
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntryDto[]>([]);
  const [myPredictions, setMyPredictions] = useState<PredictionDto[]>([]);
  const [predInnings, setPredInnings] = useState(1);
  const [predOver, setPredOver] = useState(1);
  const [predBucket, setPredBucket] = useState<PredictionBucket>('6-10');
  const [predSubmitting, setPredSubmitting] = useState(false);
  const [predFeedback, setPredFeedback] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);

  // Ask the Match & Voice AI state (M9)
  const [askQuestion, setAskQuestion] = useState('');
  const [askThread, setAskThread] = useState<AskThreadEntry[]>([]);
  const [askError, setAskError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceStatusText, setVoiceStatusText] = useState<string | null>(null);
  const [autoSpeak, setAutoSpeak] = useState<boolean>(() => isSpeechSynthesisSupported());
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakingEntryId, setSpeakingEntryId] = useState<string | null>(null);

  // Offline PWA scorecard state (M8)
  const [isBrowserOffline, setIsBrowserOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [isOfflineSnapshot, setIsOfflineSnapshot] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const [selectedInningsView, setSelectedInningsView] = useState<number | null>(null);
  const [showBallFeed, setShowBallFeed] = useState(false);
  const [showAllBalls, setShowAllBalls] = useState(false);
  const [showScrollLatestChat, setShowScrollLatestChat] = useState(false);
  const [wicketToast, setWicketToast] = useState<{
    ballId: string;
    headline: string;
    detail: string;
  } | null>(null);

  const lastSeqRef = useRef<number>(0);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const refreshInFlightRef = useRef<boolean>(false);
  const refreshQueuedRef = useRef<boolean>(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordingTimerRef = useRef<number | null>(null);
  const voiceStopRequestedRef = useRef<boolean>(false);
  const hasSubmittedVoiceRef = useRef<boolean>(false);
  const latestBallsRef = useRef<BallEventDto[]>([]);
  const pendingLiveWicketIdRef = useRef<string | null>(null);
  const lastNotifiedBallIdRef = useRef<string | null>(null);
  const chatListRef = useRef<HTMLDivElement | null>(null);
  const isChatPinnedBottomRef = useRef<boolean>(true);

  const refreshPredictionsAndLeaderboard = useCallback(
    async (id: string) => {
      try {
        const [lbRes, predRes] = await Promise.all([
          apiClient.getMatchLeaderboard(id),
          token
            ? apiClient.getMyPredictions(id, token)
            : Promise.resolve({ matchId: id, predictions: [] }),
        ]);
        setLeaderboard(lbRes.leaderboard);
        setMyPredictions(predRes.predictions);
      } catch {
        // Non-fatal
      }
    },
    [token],
  );

  const refreshMatchScorecard = useCallback(
    async (id: string) => {
      if (refreshInFlightRef.current) {
        refreshQueuedRef.current = true;
        return;
      }
      refreshInFlightRef.current = true;
      try {
        const res = await apiClient.getMatch(id);
        const syncedAt = new Date().toISOString();
        setIsOfflineSnapshot(false);
        setLastSyncedAt(syncedAt);
        void saveCachedMatchScorecard({
          matchId: id,
          match: res.match,
          balls: latestBallsRef.current,
          lastSyncedAt: syncedAt,
        });
        let cycleChanged = false;
        setPageState((prev) => {
          if (prev.status !== 'ready') return prev;
          cycleChanged = res.match.currentCycle !== prev.match.currentCycle;
          return { status: 'ready', match: res.match };
        });
        if (cycleChanged) {
          setSelectedInningsView(null);
          setShowAllBalls(false);
          setPredInnings(res.match.currentInningsNumber);
          setPredOver(Math.min(res.match.oversLimit, 2));
          void refreshPredictionsAndLeaderboard(id);
          void apiClient
            .getMatchChat(id)
            .then((chatRes) => setChatMessages(chatRes.messages))
            .catch(() => undefined);
        }
      } catch {
        // Non-fatal background scorecard sync
      } finally {
        refreshInFlightRef.current = false;
        if (refreshQueuedRef.current) {
          refreshQueuedRef.current = false;
          void refreshMatchScorecard(id);
        }
      }
    },
    [refreshPredictionsAndLeaderboard],
  );

  const loadInitialMatch = useCallback(async () => {
    if (!resolvedMatchId) {
      setPageState({ status: 'not_found', message: 'Match ID is missing.' });
      return;
    }

    setPageState({ status: 'loading' });
    setBalls([]);
    setAskThread([]);
    lastSeqRef.current = 0;

    try {
      const [matchRes, ballsRes, chatRes, lbRes, predRes] = await Promise.all([
        apiClient.getMatch(resolvedMatchId),
        apiClient.getMatchBalls(resolvedMatchId, 0),
        apiClient.getMatchChat(resolvedMatchId),
        apiClient.getMatchLeaderboard(resolvedMatchId),
        token
          ? apiClient.getMyPredictions(resolvedMatchId, token)
          : Promise.resolve({ matchId: resolvedMatchId, predictions: [] }),
      ]);

      const merged = mergeBallEvents([], ballsRes.balls);
      const maxSeq =
        merged.length > 0
          ? merged[merged.length - 1]!.seq
          : matchRes.match.lastSeq;
      lastSeqRef.current = maxSeq;

      const activeInn = matchRes.match.innings.find(
        (i) => i.inningsNumber === matchRes.match.currentInningsNumber,
      );
      if (activeInn) {
        const currentRunningOver = Math.floor(activeInn.legalBalls / 6) + 1;
        if (
          currentRunningOver >= matchRes.match.oversLimit &&
          matchRes.match.currentInningsNumber === 1
        ) {
          setPredInnings(2);
          setPredOver(1);
        } else {
          setPredInnings(matchRes.match.currentInningsNumber);
          setPredOver(Math.min(matchRes.match.oversLimit, currentRunningOver + 1));
        }
      }

      const syncedAt = new Date().toISOString();
      latestBallsRef.current = merged;
      setBalls(merged);
      setChatMessages(chatRes.messages);
      setLeaderboard(lbRes.leaderboard);
      setMyPredictions(predRes.predictions);
      setIsOfflineSnapshot(false);
      setLastSyncedAt(syncedAt);
      setPageState({ status: 'ready', match: matchRes.match });
      void saveCachedMatchScorecard({
        matchId: resolvedMatchId,
        match: matchRes.match,
        balls: merged,
        lastSyncedAt: syncedAt,
      });
    } catch (err) {
      const cached = await loadCachedMatchScorecard(resolvedMatchId);
      const isNetworkFailure =
        (typeof navigator !== 'undefined' && !navigator.onLine) ||
        (err instanceof ApiClientError && err.status === 0);

      if (cached && isNetworkFailure) {
        latestBallsRef.current = cached.balls;
        lastSeqRef.current =
          cached.balls.length > 0
            ? cached.balls[cached.balls.length - 1]!.seq
            : cached.match.lastSeq;
        setBalls(cached.balls);
        setIsOfflineSnapshot(true);
        setLastSyncedAt(cached.lastSyncedAt);
        setWsStatus('disconnected');
        setPageState({ status: 'ready', match: cached.match });
      } else if (err instanceof ApiClientError && err.status === 404) {
        setPageState({ status: 'not_found', message: err.message });
      } else {
        setPageState({
          status: 'error',
          message:
            err instanceof ApiClientError
              ? err.message
              : 'Unable to load match details.',
        });
      }
    }
  }, [resolvedMatchId, token]);

  useEffect(() => {
    void loadInitialMatch();
  }, [loadInitialMatch]);

  // Automatic offline detection & resynchronization when connectivity returns (M8)
  useEffect(() => {
    const handleOnline = () => {
      setIsBrowserOffline(false);
      if (resolvedMatchId) {
        void loadInitialMatch();
        setReconnectTrigger((n) => n + 1);
      }
    };
    const handleOffline = () => {
      setIsBrowserOffline(true);
      setWsStatus('disconnected');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [loadInitialMatch, resolvedMatchId]);

  useEffect(() => {
    return () => {
      voiceStopRequestedRef.current = true;
      if (recordingTimerRef.current !== null) {
        window.clearTimeout(recordingTimerRef.current);
        recordingTimerRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
      recognitionRef.current?.abort();
      stopSpeakingText();
    };
  }, []);

  const readyMatchId = pageState.status === 'ready' ? pageState.match.id : '';

  // WebSocket lifecycle (connects after match loads; reconnects using lastSeqRef)
  useEffect(() => {
    if (
      !readyMatchId ||
      isBrowserOffline ||
      (typeof navigator !== 'undefined' && !navigator.onLine)
    ) {
      return;
    }

    const activeMatchId = readyMatchId;
    let disposed = false;
    let reconnectAttempt = 0;

    const connect = () => {
      if (disposed) return;

      setWsStatus(reconnectAttempt > 0 ? 'reconnecting' : 'connecting');
      const wsUrl = buildMatchWsUrl(activeMatchId, lastSeqRef.current);
      const socket = new WebSocket(wsUrl);
      wsRef.current = socket;

      socket.onopen = () => {
        if (disposed) {
          socket.close();
          return;
        }
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          socket.close();
          return;
        }
        reconnectAttempt = 0;
        setIsBrowserOffline(false);
        setIsOfflineSnapshot(false);
        setWsStatus('live');
      };

      socket.onmessage = (event) => {
        if (disposed) return;
        try {
          const payload = JSON.parse(String(event.data)) as ServerWsMessage;

          if (payload.type === 'ball') {
            if (payload.ball.seq > lastSeqRef.current) {
              lastSeqRef.current = payload.ball.seq;
            }
            if (payload.ball.isWicket && getPopupAlertsPreference()) {
              pendingLiveWicketIdRef.current = payload.ball.id;
            }
            const syncedAt = new Date().toISOString();
            setIsOfflineSnapshot(false);
            setLastSyncedAt(syncedAt);
            setBalls((prevBalls) => {
              const nextBalls = mergeBallEvents(prevBalls, [payload.ball]);
              latestBallsRef.current = nextBalls;
              setPageState((prevPage) => {
                if (prevPage.status !== 'ready') return prevPage;
                const { match: derivedMatch, needsServerMetadataSync } =
                  applyBallsToMatchDetail(prevPage.match, nextBalls);
                if (needsServerMetadataSync) {
                  void refreshMatchScorecard(activeMatchId);
                }
                void saveCachedMatchScorecard({
                  matchId: activeMatchId,
                  match: derivedMatch,
                  balls: nextBalls,
                  lastSyncedAt: syncedAt,
                });
                return { status: 'ready', match: derivedMatch };
              });
              return nextBalls;
            });
          } else if (payload.type === 'commentary') {
            setBalls((prev) => {
              const nextBalls = prev.map((b) =>
                b.id === payload.ballId || b.seq === payload.seq
                  ? { ...b, commentary: payload.commentary }
                  : b,
              );
              latestBallsRef.current = nextBalls;
              return nextBalls;
            });
          } else if (payload.type === 'chat') {
            setChatMessages((prev) =>
              prev.some((m) => m.id === payload.message.id)
                ? prev
                : [...prev, payload.message],
            );
          } else if (payload.type === 'leaderboard_updated') {
            void refreshPredictionsAndLeaderboard(activeMatchId);
          }
        } catch {
          // Ignore malformed WS frame
        }
      };

      socket.onerror = () => {
        if (!disposed) {
          setWsStatus('disconnected');
        }
      };

      socket.onclose = () => {
        if (wsRef.current === socket) {
          wsRef.current = null;
        }
        if (disposed) return;

        reconnectAttempt += 1;
        setWsStatus(reconnectAttempt <= 1 ? 'disconnected' : 'reconnecting');
        const delayMs = Math.min(1000 * 2 ** (reconnectAttempt - 1), 8000);
        reconnectTimerRef.current = window.setTimeout(() => {
          connect();
        }, delayMs);
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [
    readyMatchId,
    isBrowserOffline,
    reconnectTrigger,
    refreshMatchScorecard,
    refreshPredictionsAndLeaderboard,
  ]);

  // Trigger pop-up wicket notification on live wicket events when turned on
  useEffect(() => {
    const pendingId = pendingLiveWicketIdRef.current;
    if (!pendingId || pageState.status !== 'ready') return;
    if (lastNotifiedBallIdRef.current === pendingId) return;

    const wicketBall = balls.find((b) => b.id === pendingId && b.isWicket);
    if (!wicketBall) return;

    lastNotifiedBallIdRef.current = pendingId;
    pendingLiveWicketIdRef.current = null;

    if (!getPopupAlertsPreference()) return;

    const inn =
      pageState.match.innings.find(
        (i) => i.inningsNumber === wicketBall.inningsNumber,
      ) ??
      pageState.match.innings.find(
        (i) => i.inningsNumber === pageState.match.currentInningsNumber,
      );
    const dismissed = wicketBall.dismissedBatter ?? wicketBall.batter;
    const battingTeam = inn?.battingTeam ?? pageState.match.teamA;
    const totalRuns = inn?.totalRuns ?? 0;
    const wickets = inn?.wickets ?? 0;
    const overs = inn?.overs ?? wicketBall.overDisplay;

    setWicketToast({
      ballId: wicketBall.id,
      headline: `WICKET! ${dismissed} out • ${battingTeam} ${totalRuns}/${wickets} (${overs} ov)`,
      detail: `${pageState.match.title}${wicketBall.wicketType ? ` (${wicketBall.wicketType})` : ''}`,
    });

    void showLocalWicketPopup({
      ballId: wicketBall.id,
      matchId: pageState.match.id,
      matchTitle: pageState.match.title,
      dismissedBatter: dismissed,
      wicketType: wicketBall.wicketType,
      battingTeam,
      totalRuns,
      wickets,
      overs,
    });
  }, [balls, pageState]);

  useEffect(() => {
    if (!wicketToast) return;
    const timer = window.setTimeout(() => setWicketToast(null), 6000);
    return () => window.clearTimeout(timer);
  }, [wicketToast]);

  useEffect(() => {
    const handleAlertsChanged = (ev: Event) => {
      const detail = (ev as CustomEvent<{ enabled?: boolean }>).detail;
      if (detail && detail.enabled === false) {
        setWicketToast(null);
      }
    };
    window.addEventListener('krikbuzz:alerts-changed', handleAlertsChanged);
    return () =>
      window.removeEventListener('krikbuzz:alerts-changed', handleAlertsChanged);
  }, []);

  // Auto-scroll Fan Chat upward so newest chats stay visible at the bottom
  useEffect(() => {
    const el = chatListRef.current;
    if (!el) return;
    if (isChatPinnedBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      setShowScrollLatestChat(false);
    } else if (chatMessages.length > 0) {
      setShowScrollLatestChat(true);
    }
  }, [chatMessages]);

  function handleChatScroll() {
    const el = chatListRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
    isChatPinnedBottomRef.current = nearBottom;
    if (nearBottom) {
      setShowScrollLatestChat(false);
    }
  }

  function scrollChatToLatest() {
    const el = chatListRef.current;
    if (!el) return;
    isChatPinnedBottomRef.current = true;
    el.scrollTop = el.scrollHeight;
    setShowScrollLatestChat(false);
  }

  function handleManualReconnect() {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setWsStatus('reconnecting');
    setReconnectTrigger((n) => n + 1);
  }

  const isOfflineMode = isBrowserOffline || isOfflineSnapshot;

  async function handleSendChat(e: FormEvent) {
    e.preventDefault();
    if (!token || !readyMatchId) return;
    if (isOfflineMode) {
      setChatError('You are offline. Reconnect to send fan chat messages.');
      return;
    }
    const trimmed = chatInput.trim();
    if (!trimmed) {
      setChatError('Message cannot be empty.');
      return;
    }
    if (trimmed.length > 500) {
      setChatError('Message must be 500 characters or fewer.');
      return;
    }
    setChatError(null);
    setChatSending(true);
    try {
      const res = await apiClient.sendMatchChat(readyMatchId, trimmed, token);
      isChatPinnedBottomRef.current = true;
      setChatInput('');
      setChatMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message],
      );
    } catch (err) {
      setChatError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to send chat message.',
      );
    } finally {
      setChatSending(false);
    }
  }

  async function handleSubmitPrediction(e: FormEvent) {
    e.preventDefault();
    if (!token || !readyMatchId || pageState.status !== 'ready') return;
    if (isOfflineMode) {
      setPredFeedback({
        kind: 'error',
        message: 'You are offline. Reconnect to submit over predictions.',
      });
      return;
    }
    setPredFeedback(null);
    setPredSubmitting(true);
    try {
      const res = await apiClient.submitPrediction(
        readyMatchId,
        {
          inningsNumber: predInnings,
          overNumber: predOver,
          bucket: predBucket,
        },
        token,
      );
      setPredFeedback({
        kind: 'success',
        message: `Locked ${res.prediction.bucket} for Inn ${res.prediction.inningsNumber} Over ${res.prediction.overNumber}.`,
      });
      await refreshPredictionsAndLeaderboard(readyMatchId);
    } catch (err) {
      setPredFeedback({
        kind: 'error',
        message:
          err instanceof ApiClientError
            ? err.message
            : 'Unable to submit prediction.',
      });
    } finally {
      setPredSubmitting(false);
    }
  }

  function speakEntry(entryId: string, answerText: string) {
    speakAnswerText(answerText, {
      onStart: () => {
        setIsSpeaking(true);
        setSpeakingEntryId(entryId);
      },
      onEnd: () => {
        setIsSpeaking(false);
        setSpeakingEntryId(null);
      },
      onError: () => {
        setIsSpeaking(false);
        setSpeakingEntryId(null);
      },
    });
  }

  function handleStopSpeaking() {
    stopSpeakingText();
    setIsSpeaking(false);
    setSpeakingEntryId(null);
  }

  async function submitAskQuestion(questionText: string, shouldSpeak = false) {
    if (!readyMatchId) return;
    if (isOfflineMode) {
      setAskError('You are offline. Ask the Match requires an active internet connection.');
      return;
    }
    const trimmed = questionText.trim();
    if (!trimmed) {
      setAskError('Please enter a question about the match.');
      return;
    }
    setAskError(null);
    setAsking(true);
    try {
      const res = await apiClient.askMatch(readyMatchId, trimmed);
      const entryId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setAskThread((prev) => [
        ...prev.slice(-11),
        {
          id: entryId,
          question: trimmed,
          answer: res.answer,
        },
      ]);
      setAskQuestion('');
      if ((shouldSpeak || autoSpeak) && isSpeechSynthesisSupported()) {
        speakEntry(entryId, res.answer);
      }
    } catch (err) {
      setAskError(
        err instanceof ApiClientError ? err.message : 'Unable to query match.',
      );
    } finally {
      setAsking(false);
    }
  }

  async function handleAskMatch(e: FormEvent) {
    e.preventDefault();
    await submitAskQuestion(askQuestion, false);
  }

  async function startMediaRecorderFallback() {
    if (!isMediaRecorderSupported()) {
      setVoiceListening(false);
      setAskError(
        'Voice input is not supported in this browser. Type your question below.',
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const mimeType = pickRecorderMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      const chunks: Blob[] = [];
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunks.push(ev.data);
        }
      };

      recorder.onerror = () => {
        setVoiceListening(false);
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;
        setAskError('Unable to record microphone audio. Please type your question.');
      };

      recorder.onstop = () => {
        if (recordingTimerRef.current !== null) {
          window.clearTimeout(recordingTimerRef.current);
          recordingTimerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;
        setVoiceListening(false);

        const blobType = recorder.mimeType || mimeType || 'audio/webm';
        const audioBlob = new Blob(chunks, { type: blobType });
        if (audioBlob.size < 256 || !readyMatchId) {
          if (!voiceStopRequestedRef.current) {
            setAskError('No speech was captured. Tap the microphone again or type your question.');
          }
          return;
        }

        setAsking(true);
        void apiClient
          .transcribeMatchAudio(readyMatchId, audioBlob)
          .then(async ({ transcript }) => {
            const clean = transcript.trim();
            if (!clean) {
              setAskError('No speech was heard. Tap the microphone again or type your question.');
              return;
            }
            setAskQuestion(clean);
            await submitAskQuestion(clean, true);
          })
          .catch((err) => {
            setAskError(
              err instanceof ApiClientError
                ? err.message
                : 'Unable to transcribe audio. Please type your question.',
            );
          })
          .finally(() => {
            setAsking(false);
          });
      };

      setVoiceStatusText(
        'Recording audio... speak clearly, then tap the microphone again to send.',
      );
      setVoiceListening(true);
      recorder.start();
      // Auto-stop after 8 seconds so mobile users don't have to tap twice if they pause
      recordingTimerRef.current = window.setTimeout(() => {
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      }, 8000);
    } catch (err) {
      setVoiceListening(false);
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setAskError(mapSpeechErrorMessage('not-allowed'));
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setAskError(mapSpeechErrorMessage('audio-capture'));
      } else {
        setAskError('Unable to access microphone. Please type your question instead.');
      }
    }
  }

  function startSpeechRecognitionSession(
    RecognitionCtor: NonNullable<ReturnType<typeof getSpeechRecognitionConstructor>>,
  ) {
    try {
      const recognition = new RecognitionCtor();
      const browserLang =
        typeof navigator !== 'undefined' && navigator.language?.startsWith('en')
          ? navigator.language
          : 'en-IN';
      recognition.lang = browserLang;
      recognition.interimResults = true;
      recognition.continuous = false;
      recognition.maxAlternatives = 1;
      recognitionRef.current = recognition;

      let latestTranscript = '';
      hasSubmittedVoiceRef.current = false;

      recognition.onresult = (event) => {
        const parts: string[] = [];
        let hasFinal = false;
        for (let i = 0; i < event.results.length; i += 1) {
          const res = event.results[i];
          const alt = res?.[0];
          if (alt?.transcript) {
            parts.push(alt.transcript);
          }
          if (res?.isFinal) {
            hasFinal = true;
          }
        }
        const combined = parts.join(' ').trim();
        if (combined) {
          latestTranscript = combined;
          setAskQuestion(combined);
        }
        if (hasFinal && combined && !hasSubmittedVoiceRef.current) {
          hasSubmittedVoiceRef.current = true;
          latestTranscript = '';
          setVoiceListening(false);
          try {
            recognition.stop();
          } catch {
            // Ignore stop after result
          }
          void submitAskQuestion(combined, true);
        }
      };

      recognition.onerror = (event) => {
        setVoiceListening(false);
        recognitionRef.current = null;
        if (
          event.error === 'aborted' &&
          (voiceStopRequestedRef.current || hasSubmittedVoiceRef.current)
        ) {
          return;
        }
        if (
          (event.error === 'network' ||
            event.error === 'service-not-allowed' ||
            event.error === 'language-not-supported') &&
          isMediaRecorderSupported()
        ) {
          try {
            sessionStorage.setItem('krikbuzz_prefer_media_recorder', '1');
          } catch {
            // Ignore storage restrictions
          }
          void startMediaRecorderFallback();
          return;
        }
        setAskError(mapSpeechErrorMessage(event.error));
      };

      recognition.onend = () => {
        setVoiceListening(false);
        recognitionRef.current = null;
        if (latestTranscript.trim() && !hasSubmittedVoiceRef.current) {
          hasSubmittedVoiceRef.current = true;
          const finalText = latestTranscript.trim();
          latestTranscript = '';
          void submitAskQuestion(finalText, true);
        }
      };

      setVoiceListening(true);
      recognition.start();
    } catch {
      setVoiceListening(false);
      if (isMediaRecorderSupported()) {
        void startMediaRecorderFallback();
      } else {
        setAskError(
          'Unable to start voice recognition. Please type your question instead.',
        );
      }
    }
  }

  function handleToggleVoiceInput() {
    if (voiceListening) {
      voiceStopRequestedRef.current = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
        return;
      }
      recognitionRef.current?.stop();
      setVoiceListening(false);
      return;
    }

    if (isOfflineMode) {
      setAskError('You are offline. Voice Ask the Match requires an active connection.');
      return;
    }

    voiceStopRequestedRef.current = false;
    hasSubmittedVoiceRef.current = false;
    setVoiceStatusText(null);
    setAskError(null);

    let preferRecorder = false;
    try {
      preferRecorder =
        sessionStorage.getItem('krikbuzz_prefer_media_recorder') === '1' ||
        (typeof navigator !== 'undefined' && 'brave' in navigator);
    } catch {
      preferRecorder = false;
    }

    const RecognitionCtor = getSpeechRecognitionConstructor();
    if (!RecognitionCtor || (preferRecorder && isMediaRecorderSupported())) {
      if (isMediaRecorderSupported()) {
        void startMediaRecorderFallback();
      } else {
        setAskError(
          'Voice input is not supported in this browser. Type your question below.',
        );
      }
      return;
    }

    // Prime browser/OS microphone permission cleanly before SpeechRecognition starts its
    // silence timer on real browsers, while keeping synchronous startup when mediaDevices is absent.
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.mediaDevices?.getUserMedia === 'function'
    ) {
      void primeMicrophoneAccess().then((perm) => {
        if (!perm.ok) {
          setVoiceListening(false);
          setAskError(perm.message);
          return;
        }
        startSpeechRecognitionSession(RecognitionCtor);
      });
      return;
    }

    startSpeechRecognitionSession(RecognitionCtor);
  }

  if (pageState.status === 'loading') {
    return (
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div
          className="broadcast-card flex items-center justify-center gap-3 p-12 text-sm text-zinc-300"
          role="status"
        >
          <RefreshCw className="h-5 w-5 animate-spin text-[#A3E635]" />
          Loading match centre and ball history...
        </div>
      </main>
    );
  }

  if (pageState.status === 'not_found') {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <div className="broadcast-card px-6 py-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-500/35 bg-amber-500/10 text-amber-300">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h1 className="mt-4 font-display text-2xl font-bold text-white">
            Match not found
          </h1>
          <p className="mt-2 text-sm text-zinc-400">{pageState.message}</p>
          <Link
            to="/matches"
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-[#A3E635] px-5 py-2.5 text-sm font-bold text-[#0B0E0C] transition hover:bg-[#B4F04E]"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Matches
          </Link>
        </div>
      </main>
    );
  }

  if (pageState.status === 'error') {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <div role="alert" className="broadcast-card px-6 py-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-red-500/35 bg-red-500/10 text-red-400">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h1 className="mt-4 font-display text-2xl font-bold text-white">
            Failed to load match
          </h1>
          <p className="mt-2 text-sm text-red-300">{pageState.message}</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => void loadInitialMatch()}
              className="inline-flex items-center gap-2 rounded-xl bg-[#A3E635] px-5 py-2.5 text-sm font-bold text-[#0B0E0C] transition hover:bg-[#B4F04E]"
            >
              <RefreshCw className="h-4 w-4" />
              Retry
            </button>
            <Link
              to="/matches"
              className="inline-flex items-center gap-2 rounded-xl border border-[#242F25] bg-[#141A15] px-5 py-2.5 text-sm font-medium text-zinc-200 hover:border-[#344636] hover:text-white"
            >
              <ArrowLeft className="h-4 w-4" />
              All Matches
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const { match } = pageState;
  const activeInnings =
    match.innings.find((inn) => inn.inningsNumber === match.currentInningsNumber) ??
    match.innings[match.innings.length - 1];
  const scorecardInnings =
    (selectedInningsView !== null
      ? match.innings.find((inn) => inn.inningsNumber === selectedInningsView)
      : undefined) ?? activeInnings;
  const isLive = match.status.trim().toLowerCase() === 'live';
  const currentCycleBalls = balls.filter((b) => b.cycle === match.currentCycle);
  const orderedBallsNewestFirst = [...currentCycleBalls].reverse();
  const visibleFeedBalls = showAllBalls
    ? orderedBallsNewestFirst
    : orderedBallsNewestFirst.slice(0, 60);

  const latestBall = orderedBallsNewestFirst[0];

  const resolveShortCode = (teamName: string) =>
    teamName.toLowerCase() === match.teamA.toLowerCase()
      ? match.teamAShort
      : teamName.toLowerCase() === match.teamB.toLowerCase()
        ? match.teamBShort
        : undefined;

  return (
    <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6">
      {wicketToast && (
        <div
          role="status"
          data-testid="wicket-popup-toast"
          className="fixed right-4 top-16 z-50 flex max-w-sm items-start gap-3 rounded-xl border border-red-500/40 bg-[#151213] p-3.5 shadow-2xl"
        >
          <Link
            to={`/matches/${encodeURIComponent(match.id)}`}
            onClick={() => setWicketToast(null)}
            className="flex min-w-0 flex-1 items-start gap-3"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-red-500/35 bg-red-500/15 text-red-400">
              <BellRing className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-white">{wicketToast.headline}</p>
              <p className="mt-0.5 truncate text-[11px] text-zinc-300">
                {wicketToast.detail}
              </p>
            </div>
          </Link>
          <button
            type="button"
            aria-label="Dismiss wicket alert"
            onClick={() => setWicketToast(null)}
            className="rounded-lg p-1 text-zinc-400 transition hover:bg-[#231B1C] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* YouTube-style Layout: Match Centre (Left) + Full-Height Live Fan Chat (Top-to-Bottom Right) */}
      <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
        <div className="min-w-0 space-y-5 lg:col-span-8">
          {/* Top Breadcrumb + Wicket Alerts Toggle + WebSocket Status */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Link
                to="/matches"
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#242F25] bg-[#111612] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-[#A3E635]/50 hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5 text-[#A3E635]" />
                All Matches
              </Link>

              {user?.role === 'admin' && (
                <Link
                  to="/admin"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-300 transition hover:bg-amber-500/20"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-amber-400" />
                  Add Delivery
                </Link>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <WicketAlertsControl matchId={match.id} compact />

              <div
                data-testid="ws-status-badge"
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-xs font-semibold ${
                  isOfflineMode
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                    : wsStatus === 'live'
                      ? 'border-[#A3E635]/35 bg-[#A3E635]/10 text-[#A3E635]'
                      : wsStatus === 'connecting' || wsStatus === 'reconnecting'
                        ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                        : 'border-red-500/35 bg-red-500/10 text-red-300'
                }`}
              >
                {!isOfflineMode && wsStatus === 'live' ? (
                  <Wifi className="h-3.5 w-3.5" />
                ) : !isOfflineMode && (wsStatus === 'connecting' || wsStatus === 'reconnecting') ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <WifiOff className="h-3.5 w-3.5" />
                )}
                <span>
                  {isOfflineMode
                    ? 'Offline'
                    : wsStatus === 'live'
                      ? 'Live'
                      : wsStatus === 'reconnecting'
                        ? 'Reconnecting'
                        : wsStatus === 'connecting'
                          ? 'Connecting'
                          : 'Disconnected'}
                </span>
              </div>

              {!isOfflineMode && (wsStatus === 'disconnected' || wsStatus === 'reconnecting') && (
                <button
                  type="button"
                  onClick={handleManualReconnect}
                  className="rounded-full bg-[#A3E635] px-3 py-1 text-xs font-bold text-[#0B0E0C] transition hover:bg-[#B4F04E]"
                >
                  Reconnect
                </button>
              )}
            </div>
          </div>

          {/* M8 Offline Banner & Last Synced Timestamp */}
          {isOfflineMode && (
            <div
              role="status"
              data-testid="offline-banner"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
            >
              <span className="flex items-center gap-2 font-medium">
                <WifiOff className="h-4 w-4 shrink-0 text-amber-400" />
                OFFLINE — Viewing cached scorecard snapshot (read-only until internet reconnects).
              </span>
              {lastSyncedAt && (
                <span data-testid="last-synced-time" className="font-mono text-[11px] text-amber-300">
                  Last synced: {new Date(lastSyncedAt).toLocaleString()}
                </span>
              )}
            </div>
          )}

          {/* Turf-Green Broadcast Scoreboard */}
          <section className="relative overflow-hidden rounded-2xl border border-[#243A26] bg-gradient-to-br from-[#132615] via-[#101B11] to-[#0D130E] p-5 shadow-2xl">
            <img
              src="/images/stadium-hero.jpg"
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full object-cover object-center opacity-[0.14]"
            />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#0D160F]/95 via-[#0F1B11]/85 to-[#0D130E]/75" />
            <div className="relative flex flex-wrap items-start justify-between gap-3 border-b border-[#203022] pb-3.5">
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-md border border-[#2B3E2D] bg-[#162118] px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-[#A3E635]">
                    {match.format}
                  </span>
                  <span className="font-mono text-xs text-zinc-400">
                    {match.id}
                  </span>
                  {lastSyncedAt && !isOfflineMode && (
                    <span className="font-mono text-[10px] text-zinc-500">
                      · Synced {new Date(lastSyncedAt).toLocaleTimeString()}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 pt-0.5">
                  <TeamFlag teamName={match.teamA} shortCode={match.teamAShort} size="sm" />
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                    vs
                  </span>
                  <TeamFlag teamName={match.teamB} shortCode={match.teamBShort} size="sm" />
                </div>
                <h1 className="font-display text-xl font-bold text-white sm:text-2xl">
                  {match.title}
                </h1>
                <p className="flex items-center gap-1.5 text-xs text-zinc-400">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                  {match.venue}
                </p>
              </div>

              <span
                data-testid="match-status-pill"
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-xs font-semibold uppercase ${
                  isOfflineMode
                    ? 'border border-amber-500/35 bg-amber-500/10 text-amber-300'
                    : isLive
                      ? 'border border-[#A3E635]/35 bg-[#A3E635]/10 text-[#A3E635]'
                      : 'border border-[#263028] bg-[#171E18] text-zinc-300'
                }`}
              >
                {!isOfflineMode && isLive && <Radio className="h-3.5 w-3.5 animate-pulse" />}
                {isOfflineMode ? 'OFFLINE SNAPSHOT' : match.status.toUpperCase()}
              </span>
            </div>

            {activeInnings && (
              <div className="relative mt-4 grid gap-4 md:grid-cols-12 md:items-center">
                <div className="space-y-1.5 md:col-span-6">
                  <div className="flex flex-wrap items-center gap-2 font-mono text-xs uppercase tracking-wider text-[#A3E635]">
                    <TeamFlag
                      teamName={activeInnings.battingTeam}
                      shortCode={resolveShortCode(activeInnings.battingTeam)}
                      size="sm"
                    />
                    <span>
                      Innings {activeInnings.inningsNumber} · {activeInnings.battingTeam}{' '}
                      vs {activeInnings.bowlingTeam}
                      {activeInnings.targetRuns !== null
                        ? ` · Target ${activeInnings.targetRuns}`
                        : ''}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-baseline gap-2.5">
                    <span
                      data-testid="live-score"
                      className="font-display text-4xl font-bold tabular-nums tracking-tight text-white sm:text-5xl"
                    >
                      {activeInnings.totalRuns}/{activeInnings.wickets}
                    </span>
                    <span
                      data-testid="live-overs"
                      className="font-mono text-base tabular-nums text-zinc-300 sm:text-lg"
                    >
                      ({activeInnings.overs} / {match.oversLimit} ov)
                    </span>
                  </div>
                  {match.resultText && (
                    <p className="inline-flex items-center gap-2 pt-1 text-sm font-semibold text-amber-300">
                      <Trophy className="h-4 w-4" />
                      {match.resultText}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-4 divide-x divide-[#1E2B20] rounded-xl border border-[#213023] bg-[#0B100C]/85 md:col-span-6">
                  <div className="p-3">
                    <p className="text-[10px] uppercase tracking-wider text-zinc-500">Runs</p>
                    <p className="mt-1 font-mono text-base font-semibold tabular-nums text-white">
                      {activeInnings.totalRuns}
                    </p>
                  </div>
                  <div className="p-3">
                    <p className="text-[10px] uppercase tracking-wider text-zinc-500">Wkts</p>
                    <p className="mt-1 font-mono text-base font-semibold tabular-nums text-white">
                      {activeInnings.wickets}
                    </p>
                  </div>
                  <div className="p-3">
                    <p className="text-[10px] uppercase tracking-wider text-zinc-500">RR</p>
                    <p
                      data-testid="live-run-rate"
                      className="mt-1 font-mono text-base font-semibold tabular-nums text-[#A3E635]"
                    >
                      {activeInnings.runRate.toFixed(2)}
                    </p>
                  </div>
                  <div className="p-3">
                    <p className="text-[10px] uppercase tracking-wider text-zinc-500">Extras</p>
                    <p className="mt-1 font-mono text-base font-semibold tabular-nums text-zinc-200">
                      {activeInnings.extras.total}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {latestBall && (
              <div className="relative mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#203022] pt-3 text-xs">
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span
                    className={`inline-flex h-6 min-w-[24px] shrink-0 items-center justify-center rounded-md px-1.5 font-mono text-[11px] font-bold ${getBallBadgeStyle(
                      latestBall,
                    )}`}
                  >
                    {getBallBadgeText(latestBall)}
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-[#A3E635]">
                    {latestBall.overDisplay}
                  </span>
                  <p className="min-w-0 flex-1 truncate text-zinc-200">
                    {latestBall.commentary ??
                      `${latestBall.bowler} to ${latestBall.batter}, ${latestBall.totalRuns} run${latestBall.totalRuns === 1 ? '' : 's'}.`}
                  </p>
                </div>

                {currentCycleBalls.length > 0 && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                      Last 6
                    </span>
                    {currentCycleBalls.slice(-6).map((b, idx, arr) => (
                      <span
                        key={`last6-${b.seq}`}
                        className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded px-1 font-mono text-[10px] font-bold ${
                          idx === arr.length - 1
                            ? 'bg-[#A3E635] text-[#0B0E0C]'
                            : getBallBadgeStyle(b)
                        }`}
                      >
                        {getBallBadgeText(b)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Batting & Bowling Summary */}
          {scorecardInnings &&
            (scorecardInnings.battingCard.length > 0 ||
              scorecardInnings.bowlingCard.length > 0 ||
              match.innings.length > 1) && (
              <section className="space-y-3">
                {match.innings.length > 1 && (
                  <div
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#1E2720] bg-[#111612] px-4 py-2.5"
                    role="group"
                    aria-label="Innings scorecard selector"
                  >
                    <span className="font-mono text-[11px] uppercase tracking-wider text-zinc-400">
                      Innings Scorecard
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {match.innings.map((inn) => {
                        const selected =
                          scorecardInnings.inningsNumber === inn.inningsNumber;
                        return (
                          <button
                            key={inn.inningsNumber}
                            type="button"
                            onClick={() => setSelectedInningsView(inn.inningsNumber)}
                            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                              selected
                                ? 'bg-[#A3E635] text-[#0B0E0C]'
                                : 'border border-[#242F25] bg-[#0D120E] text-zinc-300 hover:border-[#344636] hover:text-white'
                            }`}
                          >
                            Inn {inn.inningsNumber}: {inn.battingTeam} {inn.totalRuns}/
                            {inn.wickets} ({inn.overs})
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="grid gap-5 md:grid-cols-2">
                  <div className="broadcast-card overflow-hidden p-5">
                    <div className="flex items-center gap-2.5">
                      <TeamFlag
                        teamName={scorecardInnings.battingTeam}
                        shortCode={resolveShortCode(scorecardInnings.battingTeam)}
                        size="sm"
                      />
                      <h2 className="font-display text-sm font-bold text-white">
                        Batting — {scorecardInnings.battingTeam}
                      </h2>
                    </div>
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full min-w-[280px] text-left text-xs">
                        <thead>
                          <tr className="border-b border-[#1E2720] font-mono text-zinc-500">
                            <th className="pb-2 font-medium">Batter</th>
                            <th className="pb-2 text-right font-medium">R</th>
                            <th className="pb-2 text-right font-medium">B</th>
                            <th className="pb-2 text-right font-medium">4s</th>
                            <th className="pb-2 text-right font-medium">6s</th>
                            <th className="pb-2 text-right font-medium">SR</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#182019]">
                          {scorecardInnings.battingCard.map((batter) => (
                            <tr key={batter.name} className="text-zinc-300">
                              <td className="py-2 pr-2">
                                <p className="font-medium text-white">{batter.name}</p>
                                <p className="text-[11px] text-zinc-400">
                                  {batter.isOut ? batter.dismissal : 'not out'}
                                </p>
                              </td>
                              <td className="py-2 text-right font-mono font-bold text-white">
                                {batter.runs}
                              </td>
                              <td className="py-2 text-right font-mono text-zinc-400">
                                {batter.balls}
                              </td>
                              <td className="py-2 text-right font-mono text-zinc-400">
                                {batter.fours}
                              </td>
                              <td className="py-2 text-right font-mono text-zinc-400">
                                {batter.sixes}
                              </td>
                              <td className="py-2 text-right font-mono text-zinc-400">
                                {batter.strikeRate.toFixed(1)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="broadcast-card overflow-hidden p-5">
                    <div className="flex items-center gap-2.5">
                      <TeamFlag
                        teamName={scorecardInnings.bowlingTeam}
                        shortCode={resolveShortCode(scorecardInnings.bowlingTeam)}
                        size="sm"
                      />
                      <h2 className="font-display text-sm font-bold text-white">
                        Bowling — {scorecardInnings.bowlingTeam}
                      </h2>
                    </div>
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full min-w-[280px] text-left text-xs">
                        <thead>
                          <tr className="border-b border-[#1E2720] font-mono text-zinc-500">
                            <th className="pb-2 font-medium">Bowler</th>
                            <th className="pb-2 text-right font-medium">O</th>
                            <th className="pb-2 text-right font-medium">R</th>
                            <th className="pb-2 text-right font-medium">W</th>
                            <th className="pb-2 text-right font-medium">ECON</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#182019]">
                          {scorecardInnings.bowlingCard.map((bowler) => (
                            <tr key={bowler.name} className="text-zinc-300">
                              <td className="py-2 pr-2 font-medium text-white">
                                {bowler.name}
                              </td>
                              <td className="py-2 text-right font-mono text-zinc-400">
                                {bowler.overs}
                              </td>
                              <td className="py-2 text-right font-mono text-zinc-400">
                                {bowler.runsConceded}
                              </td>
                              <td className="py-2 text-right font-mono font-bold text-[#A3E635]">
                                {bowler.wickets}
                              </td>
                              <td className="py-2 text-right font-mono text-zinc-400">
                                {bowler.economy.toFixed(2)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </section>
            )}

          {/* Toggleable Ball-by-Ball Feed (hidden by default so dashboard stays uncluttered) */}
          <BallFeedSection
            showBallFeed={showBallFeed}
            onToggleBallFeed={() => setShowBallFeed((prev) => !prev)}
            totalLoadedDeliveries={currentCycleBalls.length}
            visibleFeedBalls={visibleFeedBalls}
            totalOrderedCount={orderedBallsNewestFirst.length}
            showAllBalls={showAllBalls}
            onToggleShowAllBalls={() => setShowAllBalls((prev) => !prev)}
          />

          {/* Ask AI & Predictions Panel */}
          <section className="broadcast-card flex flex-col p-5">
            <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[#202921] bg-[#0D120E] p-1">
              {[
                { id: 'ask' as const, label: 'Ask AI', icon: Bot },
                { id: 'predictions' as const, label: 'Predict', icon: Target },
              ].map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition ${
                      active
                        ? 'bg-[#A3E635] text-[#0B0E0C]'
                        : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {activeTab === 'predictions' && (
              <PredictionsSection
                match={match}
                activeInnings={activeInnings}
                currentCycleBalls={currentCycleBalls}
                predInnings={predInnings}
                onPredInningsChange={setPredInnings}
                predOver={predOver}
                onPredOverChange={setPredOver}
                predBucket={predBucket}
                onPredBucketChange={setPredBucket}
                predFeedback={predFeedback}
                predSubmitting={predSubmitting}
                isOfflineMode={isOfflineMode}
                leaderboard={leaderboard}
                myPredictions={myPredictions}
                onSubmitPrediction={handleSubmitPrediction}
              />
            )}

            {activeTab === 'ask' && (
              <AskMatchSection
                match={match}
                activeInnings={activeInnings}
                latestBall={orderedBallsNewestFirst[0]}
                autoSpeak={autoSpeak}
                isSpeaking={isSpeaking}
                speakingEntryId={speakingEntryId}
                onToggleAutoSpeak={() => {
                  if (autoSpeak && isSpeaking) handleStopSpeaking();
                  setAutoSpeak((v) => !v);
                }}
                onStopSpeaking={handleStopSpeaking}
                onSpeakEntry={speakEntry}
                asking={asking}
                isOfflineMode={isOfflineMode}
                askThread={askThread}
                voiceListening={voiceListening}
                voiceStatusText={voiceStatusText}
                askError={askError}
                askQuestion={askQuestion}
                onAskQuestionChange={setAskQuestion}
                onSelectQuickQuestion={(sample) => {
                  setAskQuestion(sample);
                  void submitAskQuestion(sample);
                }}
                onToggleVoiceInput={handleToggleVoiceInput}
                onSubmitAskMatch={handleAskMatch}
              />
            )}
          </section>
        </div>

        {/* Full-Height Right Sidebar: YouTube-Style Live Fan Chat */}
        <FanChatSidebar
          chatListRef={chatListRef}
          onChatScroll={handleChatScroll}
          chatMessages={chatMessages}
          showScrollLatestChat={showScrollLatestChat}
          onScrollToLatest={scrollChatToLatest}
          chatError={chatError}
          chatInput={chatInput}
          onChatInputChange={setChatInput}
          chatSending={chatSending}
          isOfflineMode={isOfflineMode}
          onSubmitChat={handleSendChat}
        />
      </div>
    </main>
  );
}
