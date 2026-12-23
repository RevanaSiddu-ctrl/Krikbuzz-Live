import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BellRing,
  Bot,
  ChevronDown,
  ChevronUp,
  Loader2,
  MapPin,
  MessageSquare,
  Mic,
  MicOff,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  Square,
  Target,
  Trophy,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  deriveInningsScorecard,
  PREDICTION_BUCKETS,
  type BallEventDto,
  type ChatMessageDto,
  type LeaderboardEntryDto,
  type MatchDetailDto,
  type PredictionBucket,
  type PredictionDto,
  type ServerWsMessage,
} from '@krikbuzz/shared';
import { WicketAlertsControl } from '../components/WicketAlertsControl';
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
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  mapSpeechErrorMessage,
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

type WsConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'disconnected';
type InteractiveTab = 'ask' | 'predictions';

interface AskThreadEntry {
  id: string;
  question: string;
  answer: string;
}

function buildLiveCommentaryPulse(
  match: MatchDetailDto,
  activeInnings: MatchDetailDto['innings'][number] | undefined,
  latestBall: BallEventDto | undefined,
): string {
  if (!activeInnings) {
    return `${match.title} is awaiting its opening delivery at ${match.venue}.`;
  }

  const parts: string[] = [
    `${activeInnings.battingTeam} are ${activeInnings.totalRuns}/${activeInnings.wickets} in ${activeInnings.overs}/${match.oversLimit} overs (RR ${activeInnings.runRate.toFixed(2)}).`,
  ];

  if (match.resultText) {
    parts.push(`Result: ${match.resultText}.`);
  } else if (activeInnings.targetRuns !== null) {
    const needed = Math.max(0, activeInnings.targetRuns - activeInnings.totalRuns);
    parts.push(
      `Chasing ${activeInnings.targetRuns} — ${needed} run${needed === 1 ? '' : 's'} required.`,
    );
  }

  const notOutBatters = activeInnings.battingCard.filter((b) => !b.isOut).slice(0, 2);
  if (notOutBatters.length > 0) {
    parts.push(
      `At the crease: ${notOutBatters.map((b) => `${b.name} ${b.runs}*(${b.balls})`).join(', ')}.`,
    );
  }

  if (latestBall?.commentary) {
    parts.push(`Latest ball: ${latestBall.commentary}`);
  }

  return parts.join(' ');
}

function getBallBadgeStyle(ball: BallEventDto): string {
  if (ball.isWicket) {
    return 'bg-red-50 text-red-700 ring-1 ring-red-200';
  }
  if (ball.runsOffBat === 6) {
    return 'bg-amber-50 text-amber-800 ring-1 ring-amber-200';
  }
  if (ball.runsOffBat === 4) {
    return 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200';
  }
  if (ball.extraType !== 'none') {
    return 'bg-sky-50 text-sky-700 ring-1 ring-sky-200';
  }
  if (ball.runsOffBat === 0) {
    return 'bg-slate-100 text-slate-500 ring-1 ring-slate-200';
  }
  return 'bg-slate-100 text-slate-800 ring-1 ring-slate-200';
}

function getBallBadgeText(ball: BallEventDto): string {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return `${ball.extras}wd`;
  if (ball.extraType === 'no_ball') return `${ball.totalRuns}nb`;
  if (ball.extraType === 'bye') return `${ball.extras}b`;
  if (ball.extraType === 'leg_bye') return `${ball.extras}lb`;
  if (ball.runsOffBat === 0) return '•';
  return String(ball.runsOffBat);
}

interface OverFeedGroup {
  key: string;
  inningsNumber: number;
  overNumber: number;
  overRuns: number;
  overWickets: number;
  ballsNewestFirst: BallEventDto[];
  timelineOldestFirst: BallEventDto[];
}

function groupBallsByOver(ballsNewestFirst: BallEventDto[]): OverFeedGroup[] {
  const groups: OverFeedGroup[] = [];
  const groupMap = new Map<string, OverFeedGroup>();

  for (const ball of ballsNewestFirst) {
    const key = `${ball.inningsNumber}-${ball.overNumber}`;
    let group = groupMap.get(key);
    if (!group) {
      group = {
        key,
        inningsNumber: ball.inningsNumber,
        overNumber: ball.overNumber,
        overRuns: 0,
        overWickets: 0,
        ballsNewestFirst: [],
        timelineOldestFirst: [],
      };
      groupMap.set(key, group);
      groups.push(group);
    }
    group.ballsNewestFirst.push(ball);
    group.overRuns += ball.totalRuns;
    if (ball.isWicket) group.overWickets += 1;
  }

  for (const group of groups) {
    group.timelineOldestFirst = [...group.ballsNewestFirst].reverse();
  }

  return groups;
}

/**
 * Re-derives live innings scorecards immediately in memory when a WebSocket
 * ball arrives so runs, wickets, overs, RR, batting, and bowling update in 0ms.
 */
function applyBallsToMatchDetail(
  match: MatchDetailDto,
  allBalls: BallEventDto[],
): { match: MatchDetailDto; needsServerMetadataSync: boolean } {
  if (allBalls.length === 0) {
    return { match, needsServerMetadataSync: false };
  }

  const latestBall = allBalls[allBalls.length - 1]!;
  if (latestBall.cycle > match.currentCycle) {
    return { match, needsServerMetadataSync: true };
  }

  const cycleBalls = allBalls.filter((b) => b.cycle === match.currentCycle);
  const maxSeq = Math.max(match.lastSeq, latestBall.seq);

  const updatedInnings = match.innings.map((inn) => {
    const innBalls = cycleBalls.filter((b) => b.inningsNumber === inn.inningsNumber);
    return deriveInningsScorecard(
      {
        id: inn.id,
        inningsNumber: inn.inningsNumber,
        battingTeam: inn.battingTeam,
        bowlingTeam: inn.bowlingTeam,
        status: inn.status,
        targetRuns: inn.targetRuns,
      },
      innBalls,
    );
  });

  const needsInningsSync = !match.innings.some(
    (inn) => inn.inningsNumber === latestBall.inningsNumber,
  );
  const activeDerived = updatedInnings.find(
    (i) => i.inningsNumber === latestBall.inningsNumber,
  );
  const maybeEnded =
    activeDerived !== undefined &&
    (activeDerived.legalBalls >= match.oversLimit * 6 ||
      activeDerived.wickets >= 10 ||
      (activeDerived.targetRuns !== null &&
        activeDerived.totalRuns >= activeDerived.targetRuns));

  return {
    match: {
      ...match,
      lastSeq: maxSeq,
      currentInningsNumber: Math.max(
        match.currentInningsNumber,
        latestBall.inningsNumber,
      ),
      innings: updatedInnings,
    },
    needsServerMetadataSync: needsInningsSync || maybeEnded,
  };
}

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

  function handleToggleVoiceInput() {
    if (voiceListening) {
      recognitionRef.current?.stop();
      setVoiceListening(false);
      return;
    }

    if (isOfflineMode) {
      setAskError('You are offline. Voice Ask the Match requires an active connection.');
      return;
    }

    const RecognitionCtor = getSpeechRecognitionConstructor();
    if (!RecognitionCtor) {
      setAskError(
        'Voice input is not supported in this browser. Type your question below.',
      );
      return;
    }

    setAskError(null);
    try {
      const recognition = new RecognitionCtor();
      recognition.lang = 'en-IN';
      recognition.interimResults = true;
      recognition.continuous = false;
      recognition.maxAlternatives = 1;
      recognitionRef.current = recognition;

      let latestTranscript = '';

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
        if (hasFinal && combined) {
          setVoiceListening(false);
          recognition.stop();
          void submitAskQuestion(combined, true);
          latestTranscript = '';
        }
      };

      recognition.onerror = (event) => {
        setVoiceListening(false);
        setAskError(mapSpeechErrorMessage(event.error));
      };

      recognition.onend = () => {
        setVoiceListening(false);
        recognitionRef.current = null;
        if (latestTranscript.trim()) {
          const finalText = latestTranscript.trim();
          latestTranscript = '';
          void submitAskQuestion(finalText, true);
        }
      };

      setVoiceListening(true);
      recognition.start();
    } catch {
      setVoiceListening(false);
      setAskError(
        'Unable to start voice recognition. Please type your question instead.',
      );
    }
  }

  if (pageState.status === 'loading') {
    return (
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div
          className="broadcast-card flex items-center justify-center gap-3 p-12 text-sm text-slate-600"
          role="status"
        >
          <RefreshCw className="h-5 w-5 animate-spin text-emerald-600" />
          Loading match centre and ball history...
        </div>
      </main>
    );
  }

  if (pageState.status === 'not_found') {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <div className="broadcast-card px-6 py-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-600 ring-1 ring-amber-200">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h1 className="mt-4 font-display text-2xl font-bold text-slate-900">
            Match not found
          </h1>
          <p className="mt-2 text-sm text-slate-600">{pageState.message}</p>
          <Link
            to="/matches"
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700"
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
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-red-50 text-red-600 ring-1 ring-red-200">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h1 className="mt-4 font-display text-2xl font-bold text-slate-900">
            Failed to load match
          </h1>
          <p className="mt-2 text-sm text-red-600">{pageState.message}</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => void loadInitialMatch()}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700"
            >
              <RefreshCw className="h-4 w-4" />
              Retry
            </button>
            <Link
              to="/matches"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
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

  return (
    <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6">
      {wicketToast && (
        <div
          role="status"
          data-testid="wicket-popup-toast"
          className="fixed right-4 top-16 z-50 flex max-w-sm items-start gap-3 rounded-xl border border-red-200 bg-white p-3.5 shadow-lg"
        >
          <Link
            to={`/matches/${encodeURIComponent(match.id)}`}
            onClick={() => setWicketToast(null)}
            className="flex min-w-0 flex-1 items-start gap-3"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-600">
              <BellRing className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-slate-900">{wicketToast.headline}</p>
              <p className="mt-0.5 truncate text-[11px] text-slate-600">
                {wicketToast.detail}
              </p>
            </div>
          </Link>
          <button
            type="button"
            aria-label="Dismiss wicket alert"
            onClick={() => setWicketToast(null)}
            className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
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
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                All Matches
              </Link>

              {user?.role === 'admin' && (
                <Link
                  to="/admin"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 transition hover:bg-amber-100"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-amber-600" />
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
                    ? 'border-amber-200 bg-amber-50 text-amber-800'
                    : wsStatus === 'live'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : wsStatus === 'connecting' || wsStatus === 'reconnecting'
                        ? 'border-amber-200 bg-amber-50 text-amber-800'
                        : 'border-red-200 bg-red-50 text-red-700'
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
                  className="rounded-full bg-emerald-600 px-3 py-1 text-xs font-semibold text-white transition hover:bg-emerald-700"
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
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800"
            >
              <span className="flex items-center gap-2 font-medium">
                <WifiOff className="h-4 w-4 shrink-0" />
                OFFLINE — Viewing cached scorecard snapshot (read-only until internet reconnects).
              </span>
              {lastSyncedAt && (
                <span data-testid="last-synced-time" className="font-mono text-[11px] text-amber-700">
                  Last synced: {new Date(lastSyncedAt).toLocaleString()}
                </span>
              )}
            </div>
          )}

          {/* Clean Match Scoreboard */}
          <section className="broadcast-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3.5">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-slate-700">
                    {match.format}
                  </span>
                  <span className="font-mono text-xs text-slate-500">
                    {match.id}
                  </span>
                  {lastSyncedAt && !isOfflineMode && (
                    <span className="font-mono text-[10px] text-slate-400">
                      · Synced {new Date(lastSyncedAt).toLocaleTimeString()}
                    </span>
                  )}
                </div>
                <h1 className="font-display text-xl font-bold text-slate-900 sm:text-2xl">
                  {match.title}
                </h1>
                <p className="flex items-center gap-1.5 text-xs text-slate-500">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                  {match.venue}
                </p>
              </div>

              <span
                data-testid="match-status-pill"
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-xs font-semibold uppercase ${
                  isOfflineMode
                    ? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
                    : isLive
                      ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                      : 'bg-slate-100 text-slate-600'
                }`}
              >
                {!isOfflineMode && isLive && <Radio className="h-3.5 w-3.5 animate-pulse" />}
                {isOfflineMode ? 'OFFLINE SNAPSHOT' : match.status.toUpperCase()}
              </span>
            </div>

            {activeInnings && (
              <div className="mt-4 grid gap-4 md:grid-cols-12 md:items-center">
                <div className="space-y-1 md:col-span-6">
                  <p className="font-mono text-xs uppercase tracking-wider text-emerald-700">
                    Innings {activeInnings.inningsNumber} · {activeInnings.battingTeam}{' '}
                    vs {activeInnings.bowlingTeam}
                    {activeInnings.targetRuns !== null
                      ? ` · Target ${activeInnings.targetRuns}`
                      : ''}
                  </p>
                  <div className="flex flex-wrap items-baseline gap-2.5">
                    <span
                      data-testid="live-score"
                      className="font-display text-4xl font-bold tabular-nums tracking-tight text-slate-900 sm:text-5xl"
                    >
                      {activeInnings.totalRuns}/{activeInnings.wickets}
                    </span>
                    <span
                      data-testid="live-overs"
                      className="font-mono text-base tabular-nums text-slate-500 sm:text-lg"
                    >
                      ({activeInnings.overs} / {match.oversLimit} ov)
                    </span>
                  </div>
                  {match.resultText && (
                    <p className="inline-flex items-center gap-2 pt-1 text-sm font-semibold text-amber-700">
                      <Trophy className="h-4 w-4" />
                      {match.resultText}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-4 divide-x divide-slate-200 rounded-xl border border-slate-200 bg-slate-50 md:col-span-6">
                  <div className="p-3">
                    <p className="text-[10px] uppercase tracking-wider text-slate-500">Runs</p>
                    <p className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900">
                      {activeInnings.totalRuns}
                    </p>
                  </div>
                  <div className="p-3">
                    <p className="text-[10px] uppercase tracking-wider text-slate-500">Wkts</p>
                    <p className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900">
                      {activeInnings.wickets}
                    </p>
                  </div>
                  <div className="p-3">
                    <p className="text-[10px] uppercase tracking-wider text-slate-500">RR</p>
                    <p
                      data-testid="live-run-rate"
                      className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900"
                    >
                      {activeInnings.runRate.toFixed(2)}
                    </p>
                  </div>
                  <div className="p-3">
                    <p className="text-[10px] uppercase tracking-wider text-slate-500">Extras</p>
                    <p className="mt-1 font-mono text-base font-semibold tabular-nums text-slate-900">
                      {activeInnings.extras.total}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {latestBall && (
              <div className="mt-4 flex items-center gap-2.5 border-t border-slate-100 pt-3 text-xs">
                <span
                  className={`inline-flex h-6 min-w-[24px] shrink-0 items-center justify-center rounded-md px-1.5 font-mono text-[11px] font-bold ${getBallBadgeStyle(
                    latestBall,
                  )}`}
                >
                  {getBallBadgeText(latestBall)}
                </span>
                <span className="font-mono text-[11px] font-semibold text-slate-500">
                  {latestBall.overDisplay}
                </span>
                <p className="min-w-0 flex-1 truncate text-slate-700">
                  {latestBall.commentary ??
                    `${latestBall.bowler} to ${latestBall.batter}, ${latestBall.totalRuns} run${latestBall.totalRuns === 1 ? '' : 's'}.`}
                </p>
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
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5"
                    role="group"
                    aria-label="Innings scorecard selector"
                  >
                    <span className="font-mono text-[11px] uppercase tracking-wider text-slate-500">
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
                                ? 'bg-emerald-600 text-white'
                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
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
                    <h2 className="font-display text-sm font-bold text-slate-900">
                      Batting — {scorecardInnings.battingTeam}
                    </h2>
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full min-w-[280px] text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 font-mono text-slate-500">
                            <th className="pb-2 font-medium">Batter</th>
                            <th className="pb-2 text-right font-medium">R</th>
                            <th className="pb-2 text-right font-medium">B</th>
                            <th className="pb-2 text-right font-medium">4s</th>
                            <th className="pb-2 text-right font-medium">6s</th>
                            <th className="pb-2 text-right font-medium">SR</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {scorecardInnings.battingCard.map((batter) => (
                            <tr key={batter.name} className="text-slate-700">
                              <td className="py-2 pr-2">
                                <p className="font-medium text-slate-900">{batter.name}</p>
                                <p className="text-[11px] text-slate-500">
                                  {batter.isOut ? batter.dismissal : 'not out'}
                                </p>
                              </td>
                              <td className="py-2 text-right font-mono font-bold text-slate-900">
                                {batter.runs}
                              </td>
                              <td className="py-2 text-right font-mono text-slate-600">
                                {batter.balls}
                              </td>
                              <td className="py-2 text-right font-mono text-slate-500">
                                {batter.fours}
                              </td>
                              <td className="py-2 text-right font-mono text-slate-500">
                                {batter.sixes}
                              </td>
                              <td className="py-2 text-right font-mono text-slate-600">
                                {batter.strikeRate.toFixed(1)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="broadcast-card overflow-hidden p-5">
                    <h2 className="font-display text-sm font-bold text-slate-900">
                      Bowling — {scorecardInnings.bowlingTeam}
                    </h2>
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full min-w-[280px] text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 font-mono text-slate-500">
                            <th className="pb-2 font-medium">Bowler</th>
                            <th className="pb-2 text-right font-medium">O</th>
                            <th className="pb-2 text-right font-medium">R</th>
                            <th className="pb-2 text-right font-medium">W</th>
                            <th className="pb-2 text-right font-medium">ECON</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {scorecardInnings.bowlingCard.map((bowler) => (
                            <tr key={bowler.name} className="text-slate-700">
                              <td className="py-2 pr-2 font-medium text-slate-900">
                                {bowler.name}
                              </td>
                              <td className="py-2 text-right font-mono text-slate-600">
                                {bowler.overs}
                              </td>
                              <td className="py-2 text-right font-mono text-slate-600">
                                {bowler.runsConceded}
                              </td>
                              <td className="py-2 text-right font-mono font-bold text-emerald-700">
                                {bowler.wickets}
                              </td>
                              <td className="py-2 text-right font-mono text-slate-600">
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
          <section className="broadcast-card overflow-hidden">
            <button
              type="button"
              aria-expanded={showBallFeed}
              onClick={() => setShowBallFeed((prev) => !prev)}
              className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition hover:bg-slate-50"
            >
              <div className="flex items-center gap-2.5">
                <Activity className="h-4 w-4 text-emerald-600" />
                <span className="font-display text-sm font-bold text-slate-900">
                  {showBallFeed ? 'Hide Ball-by-Ball Feed' : 'Show Ball-by-Ball Feed'}
                </span>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-[11px] font-medium text-slate-600">
                  {currentCycleBalls.length} deliver
                  {currentCycleBalls.length === 1 ? 'y' : 'ies'} loaded
                </span>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                {showBallFeed ? 'Collapse' : 'Expand'}
                {showBallFeed ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </span>
            </button>

            {showBallFeed && (
              <div className="border-t border-slate-200 p-5">
                {visibleFeedBalls.length === 0 ? (
                  <div className="py-8 text-center text-sm text-slate-500">
                    Waiting for the first delivery on the live stream...
                  </div>
                ) : (
                  <>
                    <div className="space-y-4" data-testid="ball-feed-list">
                      {groupBallsByOver(visibleFeedBalls).map((overGroup) => (
                        <div
                          key={overGroup.key}
                          className="overflow-hidden rounded-xl border border-slate-200 bg-white"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3.5 py-2">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-semibold text-slate-900">
                                Over {overGroup.overNumber}
                              </span>
                              <span className="font-mono text-[11px] text-slate-500">
                                · Inn {overGroup.inningsNumber}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {overGroup.timelineOldestFirst.map((chipBall) => (
                                <span
                                  key={`chip-${chipBall.seq}`}
                                  className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded px-1 font-mono text-[10px] font-semibold ${getBallBadgeStyle(
                                    chipBall,
                                  )}`}
                                >
                                  {getBallBadgeText(chipBall)}
                                </span>
                              ))}
                              <span className="ml-1.5 font-mono text-[11px] font-semibold text-slate-700">
                                {overGroup.overRuns} run{overGroup.overRuns === 1 ? '' : 's'}
                                {overGroup.overWickets > 0
                                  ? ` · ${overGroup.overWickets}w`
                                  : ''}
                              </span>
                            </div>
                          </div>

                          <ul className="divide-y divide-slate-100">
                            {overGroup.ballsNewestFirst.map((ball) => (
                              <li
                                key={ball.seq}
                                className="flex items-start gap-3 px-3.5 py-3"
                              >
                                <span
                                  className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-mono text-[11px] font-bold ${getBallBadgeStyle(
                                    ball,
                                  )}`}
                                >
                                  {getBallBadgeText(ball)}
                                </span>

                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono text-xs font-semibold text-slate-700">
                                      {ball.overDisplay}
                                    </span>
                                    <span className="text-xs text-slate-500">
                                      {ball.bowler} to {ball.batter}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 text-sm leading-snug text-slate-800">
                                    {ball.commentary ??
                                      `${ball.bowler} to ${ball.batter}, ${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'}.`}
                                  </p>
                                </div>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                    {orderedBallsNewestFirst.length > 60 && (
                      <div className="mt-3 flex justify-center">
                        <button
                          type="button"
                          onClick={() => setShowAllBalls((prev) => !prev)}
                          className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                        >
                          {showAllBalls
                            ? 'Show latest 60 deliveries'
                            : `Show all ${orderedBallsNewestFirst.length} deliveries`}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </section>

          {/* Ask AI & Predictions Panel */}
          <section className="broadcast-card flex flex-col p-5">
            <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-200 bg-slate-100 p-1">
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
                    className={`inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-semibold transition ${
                      active
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {activeTab === 'predictions' && (() => {
              const currentOverStarted = activeInnings
                ? Math.floor(activeInnings.legalBalls / 6) +
                  (activeInnings.legalBalls % 6 > 0 ? 1 : 0)
                : 0;
              const selectedOverAlreadyStarted =
                predInnings < match.currentInningsNumber ||
                (activeInnings !== undefined &&
                  predInnings === activeInnings.inningsNumber &&
                  activeInnings.legalBalls > (predOver - 1) * 6) ||
                currentCycleBalls.some(
                  (b) =>
                    b.inningsNumber === predInnings && b.overNumber === predOver,
                );

              return (
                <div className="mt-4 space-y-4">
                  <form onSubmit={handleSubmitPrediction} className="space-y-3">
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label
                          htmlFor="pred-innings"
                          className="block text-[11px] font-medium text-slate-600"
                        >
                          Innings
                        </label>
                        <select
                          id="pred-innings"
                          value={predInnings}
                          onChange={(e) => setPredInnings(Number(e.target.value))}
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                        >
                          <option value={1}>1st Innings</option>
                          <option value={2}>2nd Innings</option>
                        </select>
                      </div>
                      <div>
                        <label
                          htmlFor="pred-over"
                          className="block text-[11px] font-medium text-slate-600"
                        >
                          Over Number (1–{match.oversLimit})
                        </label>
                        <input
                          id="pred-over"
                          type="number"
                          min={1}
                          max={match.oversLimit}
                          value={predOver}
                          onChange={(e) => setPredOver(Number(e.target.value))}
                          className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                        />
                      </div>
                    </div>

                    <div>
                      <span className="block text-[11px] font-medium text-slate-600">
                        Runs Bucket (10 pts exact · 3 pts adjacent)
                      </span>
                      <div
                        className="mt-1.5 grid grid-cols-3 gap-2"
                        role="group"
                        aria-label="Prediction runs bucket"
                      >
                        {PREDICTION_BUCKETS.map((b) => {
                          const selected = predBucket === b;
                          return (
                            <button
                              key={b}
                              type="button"
                              onClick={() => setPredBucket(b)}
                              aria-pressed={selected}
                              className={`rounded-lg px-2.5 py-2 font-mono text-xs font-semibold transition ${
                                selected
                                  ? 'bg-emerald-600 text-white'
                                  : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {b} runs
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <p className="font-mono text-[11px] text-slate-500">
                      {selectedOverAlreadyStarted
                        ? `Current over ${currentOverStarted || predOver} is locked — choose an upcoming over before its first ball.`
                        : `Open for prediction before Inn ${predInnings} Over ${predOver} begins.`}
                    </p>

                    {predFeedback && (
                      <p
                        role="alert"
                        className={`rounded-lg px-3 py-2 text-xs font-medium ${
                          predFeedback.kind === 'success'
                            ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                            : 'border border-red-200 bg-red-50 text-red-700'
                        }`}
                      >
                        {predFeedback.message}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={predSubmitting || isOfflineMode}
                      className="w-full rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
                    >
                      {isOfflineMode
                        ? 'Offline — Predictions Disabled'
                        : predSubmitting
                          ? 'Submitting...'
                          : 'Lock Over Prediction'}
                    </button>
                  </form>

                  <div className="border-t border-slate-200 pt-3">
                    <h3 className="font-mono text-[11px] uppercase tracking-wider text-slate-500">
                      Leaderboard ({leaderboard.length})
                    </h3>
                    {leaderboard.length === 0 ? (
                      <p className="mt-2 text-xs text-slate-500">
                        No scored predictions yet.
                      </p>
                    ) : (
                      <ul className="mt-2 space-y-1.5">
                        {leaderboard.slice(0, 6).map((entry) => (
                          <li
                            key={entry.userId}
                            className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs"
                          >
                            <span className="text-slate-700">
                              <span className="mr-2 font-mono font-semibold text-emerald-700">
                                #{entry.rank}
                              </span>
                              {entry.userName}
                            </span>
                            <span className="font-mono font-bold text-slate-900">
                              {entry.totalPoints} pts
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {myPredictions.length > 0 && (
                    <div className="border-t border-slate-200 pt-3">
                      <h3 className="font-mono text-[11px] uppercase tracking-wider text-slate-500">
                        Your Predictions ({myPredictions.length})
                      </h3>
                      <ul className="mt-2 space-y-1.5">
                        {myPredictions.slice(-5).map((p) => {
                          const outcomeLabel =
                            p.pointsAwarded === null
                              ? 'Pending'
                              : p.pointsAwarded === 10
                                ? '+10 Exact'
                                : p.pointsAwarded === 3
                                  ? '+3 Adjacent'
                                  : '0 Miss';
                          return (
                            <li
                              key={p.id}
                              className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-1.5 text-xs text-slate-700"
                            >
                              <span>
                                Inn {p.inningsNumber} Ov {p.overNumber}:{' '}
                                <span className="font-mono font-semibold text-slate-900">
                                  {p.bucket}
                                </span>
                                {p.actualRuns !== null && p.actualBucket && (
                                  <span className="ml-1.5 text-[11px] text-slate-500">
                                    (Actual: {p.actualRuns} / {p.actualBucket})
                                  </span>
                                )}
                              </span>
                              <span
                                className={`font-mono font-semibold ${
                                  p.pointsAwarded === 10
                                    ? 'text-emerald-700'
                                    : p.pointsAwarded === 3
                                      ? 'text-amber-700'
                                      : p.pointsAwarded === 0
                                        ? 'text-slate-500'
                                        : 'text-sky-700'
                                }`}
                              >
                                {outcomeLabel}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </div>
              );
            })()}

            {activeTab === 'ask' && (
              <div className="mt-4 flex flex-1 flex-col gap-4">
                {/* Sub-part 1: Live Commentary based on Score & Match */}
                <div
                  aria-label="Live score commentary"
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
                      1 · Live Match Commentary
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">
                      Score-grounded
                    </span>
                  </div>
                  <p
                    data-testid="live-ai-commentary"
                    className="mt-1.5 text-xs leading-relaxed text-slate-700"
                  >
                    {buildLiveCommentaryPulse(
                      match,
                      activeInnings,
                      orderedBallsNewestFirst[0],
                    )}
                  </p>
                </div>

                {/* Sub-part 2: Grounded Ask the Match Q&A Chat */}
                <div
                  aria-label="Ask the Match Chat"
                  className="flex flex-1 flex-col gap-2.5 border-t border-slate-200 pt-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                      2 · Ask the Match Chat
                    </span>
                    <div className="flex items-center gap-2">
                      {isSpeechSynthesisSupported() && (
                        <button
                          type="button"
                          onClick={() => {
                            if (autoSpeak && isSpeaking) handleStopSpeaking();
                            setAutoSpeak((v) => !v);
                          }}
                          aria-pressed={autoSpeak}
                          className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] transition ${
                            autoSpeak
                              ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                              : 'bg-slate-100 text-slate-600 ring-1 ring-slate-200'
                          }`}
                          title="Automatically speak Match AI replies"
                        >
                          {autoSpeak ? (
                            <Volume2 className="h-3 w-3" />
                          ) : (
                            <VolumeX className="h-3 w-3" />
                          )}
                          {autoSpeak ? 'Voice On' : 'Voice Muted'}
                        </button>
                      )}
                      {isSpeaking && (
                        <button
                          type="button"
                          onClick={handleStopSpeaking}
                          aria-label="Stop spoken response"
                          className="inline-flex items-center gap-1 rounded bg-red-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-red-700 ring-1 ring-red-200 hover:bg-red-100"
                        >
                          <Square className="h-2.5 w-2.5 fill-current" />
                          Stop Speaking
                        </button>
                      )}
                      <span className="font-mono text-[10px] text-slate-500">
                        DB-only · Guardrails active
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {[
                      'Who is the top scorer?',
                      'What is the current score?',
                      'Who has the best bowling figures?',
                      'What is the current over?',
                    ].map((sample) => (
                      <button
                        key={sample}
                        type="button"
                        disabled={asking || isOfflineMode}
                        onClick={() => {
                          setAskQuestion(sample);
                          void submitAskQuestion(sample);
                        }}
                        className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-700 transition hover:border-emerald-400 hover:text-slate-900 disabled:opacity-50"
                      >
                        {sample}
                      </button>
                    ))}
                  </div>

                  {askThread.length > 0 && (
                    <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
                      {askThread.map((entry) => (
                        <div key={entry.id} className="space-y-1.5 text-xs">
                          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900">
                            <span className="font-mono text-[10px] uppercase text-slate-500">
                              You ·{' '}
                            </span>
                            {entry.question}
                          </div>
                          <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 leading-relaxed text-slate-800">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <span className="font-mono text-[10px] uppercase text-emerald-700">
                                  Match AI ·{' '}
                                </span>
                                {entry.answer}
                              </div>
                              {isSpeechSynthesisSupported() && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    speakingEntryId === entry.id
                                      ? handleStopSpeaking()
                                      : speakEntry(entry.id, entry.answer)
                                  }
                                  aria-label={
                                    speakingEntryId === entry.id
                                      ? 'Stop reading answer'
                                      : 'Read answer aloud'
                                  }
                                  className="shrink-0 rounded p-1 text-slate-500 transition hover:bg-emerald-100 hover:text-emerald-700"
                                >
                                  {speakingEntryId === entry.id ? (
                                    <Square className="h-3 w-3 fill-current text-red-600" />
                                  ) : (
                                    <Volume2 className="h-3.5 w-3.5" />
                                  )}
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {voiceListening && (
                    <p
                      role="status"
                      className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] text-emerald-800"
                    >
                      <Mic className="h-3.5 w-3.5 animate-pulse" />
                      Listening... speak your cricket question clearly.
                    </p>
                  )}

                  {askError && (
                    <p
                      role="alert"
                      className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
                    >
                      {askError}
                    </p>
                  )}

                  <form onSubmit={handleAskMatch} className="flex gap-2">
                    <button
                      type="button"
                      onClick={handleToggleVoiceInput}
                      disabled={asking || isOfflineMode}
                      aria-label={voiceListening ? 'Stop voice input' : 'Ask by voice'}
                      aria-pressed={voiceListening}
                      title={
                        isSpeechRecognitionSupported()
                          ? voiceListening
                            ? 'Stop listening'
                            : 'Ask using microphone'
                          : 'Speech recognition unavailable in this browser'
                      }
                      className={`inline-flex shrink-0 items-center justify-center rounded-lg border px-2.5 py-2 text-xs transition disabled:opacity-50 ${
                        voiceListening
                          ? 'border-red-300 bg-red-50 text-red-700'
                          : 'border-slate-300 bg-white text-emerald-700 hover:border-emerald-500'
                      }`}
                    >
                      {voiceListening ? (
                        <MicOff className="h-4 w-4" />
                      ) : (
                        <Mic className="h-4 w-4" />
                      )}
                    </button>
                    <input
                      type="text"
                      value={askQuestion}
                      onChange={(e) => setAskQuestion(e.target.value)}
                      placeholder={
                        isOfflineMode
                          ? 'Offline — Ask AI requires connection'
                          : 'Ask or tap mic (e.g., top scorer)...'
                      }
                      disabled={asking || isOfflineMode}
                      aria-label="Ask the Match question"
                      className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-emerald-600 focus:outline-none disabled:opacity-60"
                    />
                    <button
                      type="submit"
                      disabled={asking || isOfflineMode || !askQuestion.trim()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {asking ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Asking...
                        </>
                      ) : (
                        'Ask'
                      )}
                    </button>
                  </form>
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Full-Height Right Sidebar: YouTube-Style Live Fan Chat */}
        <aside className="lg:sticky lg:top-[4.5rem] lg:col-span-4">
          <section
            aria-label="Live Fan Chat"
            className="broadcast-card flex h-[480px] flex-col overflow-hidden lg:h-[calc(100vh-5.5rem)]"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-3">
              <div className="flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-emerald-600" />
                <h2 className="font-display text-sm font-bold text-slate-900">
                  Live Fan Chat
                </h2>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-emerald-700 ring-1 ring-emerald-200">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Active
              </span>
            </div>

            <div className="relative flex min-h-0 flex-1 flex-col">
              <div
                ref={chatListRef}
                onScroll={handleChatScroll}
                data-testid="fan-chat-list"
                className="flex-1 space-y-2 overflow-y-auto px-4 py-3"
              >
                {chatMessages.length === 0 ? (
                  <p className="py-12 text-center text-xs text-slate-500">
                    No fan messages yet. Start the stadium conversation!
                  </p>
                ) : (
                  chatMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-emerald-700">
                          {msg.userName}
                        </span>
                        <span className="font-mono text-[10px] uppercase text-slate-400">
                          {msg.userRole}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-800">{msg.content}</p>
                    </div>
                  ))
                )}
              </div>

              {showScrollLatestChat && (
                <button
                  type="button"
                  onClick={scrollChatToLatest}
                  className="absolute bottom-2 right-3 rounded-full border border-emerald-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-700 shadow-sm hover:bg-emerald-50"
                >
                  New messages ↓
                </button>
              )}
            </div>

            <div className="shrink-0 space-y-2 border-t border-slate-200 bg-slate-50/70 p-3.5">
              {chatError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
                >
                  {chatError}
                </div>
              )}

              <form onSubmit={handleSendChat} className="space-y-1.5">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder={
                      isOfflineMode
                        ? 'Offline — reconnect to chat...'
                        : 'Chat live (max 5 msgs / 10s)...'
                    }
                    disabled={chatSending || isOfflineMode}
                    aria-label="Fan chat message"
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:border-emerald-600 focus:outline-none disabled:opacity-60"
                  />
                  <button
                    type="submit"
                    disabled={chatSending || isOfflineMode || !chatInput.trim()}
                    aria-label="Send chat message"
                    className="inline-flex items-center justify-center rounded-lg bg-emerald-600 px-3.5 py-2 text-white transition hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {chatSending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                  </button>
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>AI-moderated · 1-500 chars</span>
                  <span
                    className={`font-mono ${
                      chatInput.trim().length > 500
                        ? 'font-semibold text-red-600'
                        : 'text-slate-500'
                    }`}
                  >
                    {chatInput.length} / 500
                  </span>
                </div>
              </form>
            </div>
          </section>
        </aside>
      </div>
    </main>
  );
}
