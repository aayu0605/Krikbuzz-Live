import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './services/api.js';
import { connectLiveSocket, mergeBalls } from './services/wsClient.js';
import { useAuth } from './context/AuthContext.jsx';

function formatBallChip(b) {
  if (b.isWicket) return { label: 'W', cls: 'wicket' };
  if (b.extraType === 'WIDE') return { label: `${b.extras}Wd`, cls: '' };
  if (b.extraType === 'NO_BALL') return { label: `${b.extras}Nb`, cls: '' };
  if (b.runs === 6) return { label: '6', cls: 'six' };
  if (b.runs === 4) return { label: '4', cls: 'four' };
  return { label: String(b.runs), cls: '' };
}

const CommentaryRow = memo(function CommentaryRow({ ball }) {
  return (
    <div className="ball-row">
      <div className="ball-meta">
        <div>{ball.over - 1}.{ball.ball}</div>
        <div>#{ball.seq}</div>
      </div>

      <div className="ball-comm">
        <strong>{ball.bowler} to {ball.striker}</strong>
        <div>
          {ball.commentary ||
            (ball.isWicket
              ? `WICKET (${ball.wicketType})`
              : `${ball.runs + ball.extras} run(s)`)}
        </div>
        <small>
          Inn {ball.innings} · {ball.score.runs}/{ball.score.wickets}
          {ball.commentarySource ? ` · ${ball.commentarySource}` : ''}
        </small>
      </div>
    </div>
  );
});


function AuthModal({ onClose }) {
  const { login, signup } = useAuth();

  const resetToken = new URLSearchParams(window.location.search).get('token') || '';
  const isResetRoute = window.location.pathname === '/reset-password';

  const [mode, setMode] = useState(
    isResetRoute ? 'reset' : 'login'
  );
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

  function changeMode(nextMode) {
    setMode(nextMode);
    setError('');
    setMessage('');
    setPassword('');
    setConfirmPassword('');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setMessage('');
    setLoading(true);

    try {
      if (mode === 'forgot') {
        const result = await api.requestPasswordReset(email.trim());
        setMessage(result.message);
      } else if (mode === 'reset') {
        if (!resetToken) {
          throw new Error('Reset link is missing or invalid. Request a new link.');
        }

        if (password !== confirmPassword) {
          throw new Error('Passwords do not match.');
        }

        const result = await api.resetPassword(resetToken, password);
        setMessage(result.message);
        setPassword('');
        setConfirmPassword('');
      } else if (mode === 'signup') {
        await signup({ email, password, name });
        onClose();
      } else {
        await login({ email, password });
        onClose();
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  const title = {
    login: 'Sign In to Krikbuzz Live',
    signup: 'Create Fan Account',
    forgot: 'Forgot Password',
    reset: 'Create New Password',
  }[mode];

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>

        <form onSubmit={handleSubmit}>
          {mode === 'signup' && (
            <div className="field">
              <label>Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="Your name"
              />
            </div>
          )}

          {(mode === 'login' || mode === 'signup' || mode === 'forgot') && (
            <div className="field">
              <label>Email</label>
              <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              placeholder="you@example.com"
              />
            </div>
          )}

          {(mode === 'login' || mode === 'signup' || mode === 'reset') && (
            <div className="field">
              <label>{mode === 'reset' ? 'New Password' : 'Password'}</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                maxLength={128}
                placeholder={mode === 'reset' ? 'Enter new password' : ''}
              />
            </div>
          )}

          {mode === 'reset' && (
            <div className="field">
              <label>Confirm New Password</label>
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                minLength={6}
                maxLength={128}
                placeholder="Enter password again"
              />
            </div>
          )}

          {error && <div className="feedback err">{error}</div>}
          {message && <div className="feedback">{message}</div>}

          <div className="row-inline" style={{ marginTop: 14 }}>
            <button
              type="submit"
              className="btn btn-primary"
              style={{ flex: 1 }}
              disabled={loading}
            >
              {loading
                ? 'Please wait...'
                : mode === 'signup'
                  ? 'Sign Up'
                  : mode === 'forgot'
                    ? 'Send Reset Link'
                    : mode === 'reset'
                      ? 'Reset Password'
                      : 'Login'}
            </button>

            {mode === 'login' && (
              <button
                type="button"
                className="btn"
                onClick={() => changeMode('signup')}
              >
                Need account?
              </button>
            )}

            {mode === 'signup' && (
              <button
                type="button"
                className="btn"
                onClick={() => changeMode('login')}
              >
                Have an account?
              </button>
            )}
          </div>

          {mode === 'login' && (
            <p style={{ marginTop: 12, textAlign: 'center' }}>
              <button
                type="button"
                className="btn"
                onClick={() => changeMode('forgot')}
              >
                Forgot Password?
              </button>
            </p>
          )}

          {(mode === 'forgot' || mode === 'reset') && (
            <p style={{ marginTop: 12, textAlign: 'center' }}>
              <button
                type="button"
                className="btn"
                onClick={() => changeMode('login')}
              >
                Back to Login
              </button>
            </p>
          )}
        </form>
      </div>
    </div>
  );
}

export default function App() {
  const { user, logout } = useAuth();
  const [matches, setMatches] = useState([]);
  const [selectedMatchId, setSelectedMatchId] = useState('demo');
  const [ballsMap, setBallsMap] = useState(() => new Map());
  const lastSeqRef = useRef(0);
  const [wsStatus, setWsStatus] = useState('connecting');
  const [leaderboard, setLeaderboard] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [showAuth, setShowAuth] = useState(
    () => window.location.pathname === '/reset-password'
  );

  // Prediction state
  const [predInnings, setPredInnings] = useState(1);
  const [predOver, setPredOver] = useState(2);
  const [predBucket, setPredBucket] = useState('6-10');
  const [predFeedback, setPredFeedback] = useState(null);

  // Chat state
  const [chatText, setChatText] = useState('');
  const [chatFeedback, setChatFeedback] = useState(null);

  // Ask the Match state
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [askLoading, setAskLoading] = useState(false);

  // Simulator feedback
  const [simFeedback, setSimFeedback] = useState('');

  // Load match list once
  useEffect(() => {
    api.listMatches()
      .then((d) => {
        const list = d.matches || [];
        setMatches(list);
        if (list.length > 0) {
          setSelectedMatchId((currentId) =>
            list.some((m) => m.id === currentId)
              ? currentId
              : list[0].id
          );
        }
      })
      .catch(() => {});
  }, []);

  // Connect native WebSocket at /ws?matchId=<id>&since=<seq>
  useEffect(() => {
    setBallsMap(new Map());
    lastSeqRef.current = 0;
    setChatMessages([]);

    api.getLeaderboard(selectedMatchId)
      .then((d) => setLeaderboard(d.leaderboard || []))
      .catch(() => setLeaderboard([]));

    const conn = connectLiveSocket({
      matchId: selectedMatchId,
      getLastSeq: () => lastSeqRef.current,
      onStatusChange: setWsStatus,
      onEvent: (evt) => {
        if (evt.type === 'ball') {
          setBallsMap((prev) => {
            const { map, maxSeq } = mergeBalls(prev, [evt]);
            lastSeqRef.current = maxSeq;
            return map;
          });
        } else if (evt.type === 'commentary') {
          setBallsMap((prev) => {
            const existing = prev.get(evt.seq);
            if (!existing) return prev;
            const next = new Map(prev);
            next.set(evt.seq, { ...existing, commentary: evt.text, commentarySource: evt.source });
            return next;
          });
        } else if (evt.type === 'chat' && evt.message) {
          setChatMessages((prev) => [...prev.slice(-49), evt.message]);
        } else if (evt.type === 'leaderboard' && Array.isArray(evt.leaderboard)) {
          setLeaderboard(evt.leaderboard);
        }
      },
    });

    return () => conn.close();
  }, [selectedMatchId]);

  const ballsDesc = useMemo(
    () => Array.from(ballsMap.values()).sort((a, b) => b.seq - a.seq),
    [ballsMap]
  );
  const latestBall = ballsDesc[0] || null;
  const activeMatch = matches.find((m) => m.id === selectedMatchId) || null;
  const recentStrip = ballsDesc.slice(0, 12).reverse();
  useEffect(() => {
  const currentInnings =
    latestBall?.innings ?? activeMatch?.currentInningsNumber;

  if (currentInnings) {
    setPredInnings(String(currentInnings));
  }
}, [latestBall?.innings, activeMatch?.currentInningsNumber]);

  async function handlePredict(e) {
  e.preventDefault();

  if (!user) {
    setShowAuth(true);
    return;
  }

  setPredFeedback(null);

  try {
    await api.submitPrediction(selectedMatchId, {
      innings: Number(predInnings),
      over: Number(predOver),
      bucket: predBucket,
    });

    const data = await api.getLeaderboard(selectedMatchId);
    setLeaderboard(data.leaderboard || []);

    setPredFeedback({
      ok: true,
      text: `Locked in "${predBucket}" for Innings ${predInnings}, Over ${predOver}!`,
    });
  } catch (err) {
    setPredFeedback({ ok: false, text: err.message });
  }
}

  async function handleSendChat(e) {
    e.preventDefault();
    if (!user) {
      setShowAuth(true);
      return;
    }
    if (!chatText.trim()) return;
    setChatFeedback(null);
    try {
      await api.sendChat(selectedMatchId, chatText.trim());
      setChatText('');
    } catch (err) {
      const label =
        err.status === 422
          ? 'Blocked by moderation (HTTP 422): '
          : err.status === 429
            ? 'Slow down (HTTP 429): '
            : '';
      setChatFeedback({ ok: false, text: `${label}${err.message}` });
    }
  }

  async function handleAsk(e) {
    e.preventDefault();
    if (!question.trim()) return;
    setAskLoading(true);
    try {
      const res = await api.askMatch(selectedMatchId, question.trim());
      setAnswer(res.answer);
    } catch (err) {
      setAnswer(`Error: ${err.message}`);
    } finally {
      setAskLoading(false);
    }
  }

  async function handleSimulate() {
    setSimFeedback('');
    try {
      const res = await api.simulateBall(selectedMatchId);
      setSimFeedback(`Simulated seq #${res.ball.seq}`);
    } catch (err) {
      setSimFeedback(err.message);
    }
  }

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-dot" />
          <span>Krikbuzz Live</span>
        </div>
        <div className="nav-actions">
          <span className={`pill ${wsStatus === 'connected' ? 'live' : 'warn'}`}>
            WS: {wsStatus} {lastSeqRef.current > 0 ? `(seq ${lastSeqRef.current})` : ''}
          </span>
          {user ? (
            <>
              <span className="pill">{user.name} · {user.role}</span>
              <button className="btn" onClick={logout}>Logout</button>
            </>
          ) : (
            <button className="btn btn-primary" onClick={() => setShowAuth(true)}>Login / Sign Up</button>
          )}
        </div>
      </header>

      <div className="grid-main">
        <div className="stack">
          <section className="hero-score">
            <div>
              <div className="match-title">
                {activeMatch ? activeMatch.title : `Match: ${selectedMatchId}`}
              </div>
              <div>
                <span className="score-big">
                  {latestBall ? `${latestBall.score.runs}/${latestBall.score.wickets}` : '0/0'}
                </span>
                <span className="score-overs">
                  ({latestBall ? latestBall.score.overs : '0.0'} ov)
                </span>
              </div>
              <div className="ball-strip">
                {recentStrip.map((b) => {
                  const chip = formatBallChip(b);
                  return (
                    <span key={b.seq} className={`ball-chip ${chip.cls}`} title={`seq #${b.seq}`}>
                      {chip.label}
                    </span>
                  );
                })}
              </div>
            </div>
            <div style={{ textAlign: 'right' }}>
              {user?.role === 'admin' && (
                <button className="btn btn-primary" onClick={handleSimulate}>
                  + Simulate Next Ball
                </button>
              )}
              {simFeedback && <div className="muted" style={{ marginTop: 6 }}>{simFeedback}</div>}
            </div>
          </section>

          <section className="card">
            <h2>
              <span>Ball-by-Ball Commentary</span>
              <span className="muted">{ballsDesc.length} balls</span>
            </h2>
            <div className="feed">
              {ballsDesc.length === 0 && (
                <div className="muted">Waiting for live deliveries on /ws?matchId={selectedMatchId}&since=0...</div>
              )}
              {ballsDesc.map((ball) => (
                <CommentaryRow key={ball.seq} ball={ball} />
              ))}
            </div>
          </section>

          <section className="card">
            <h2>Ask the Match (Grounded AI)</h2>
            <form onSubmit={handleAsk} className="row-inline">
              <input
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask about current score, top scorer, wickets..."
              />
              <button type="submit" className="btn btn-primary" disabled={askLoading}>
                {askLoading ? '...' : 'Ask'}
              </button>
            </form>
            {answer && <div className="feedback ok" style={{ marginTop: 12 }}>{answer}</div>}
          </section>
        </div>

        <div className="stack">
          <section className="card">
            <h2>
              <span>Predict Next Over</span>
              <span className="muted">10 pts exact · 3 pts adjacent</span>
            </h2>
            <form onSubmit={handlePredict}>
              <div className="row-inline">
                <div className="field" style={{ flex: 1 }}>
                  <label>Innings</label>
                  <select value={predInnings} onChange={(e) => setPredInnings(e.target.value)}>
                    <option value={1}>Innings 1</option>
                    <option value={2}>Innings 2</option>
                  </select>
                </div>
                <div className="field" style={{ flex: 1 }}>
                  <label>Over #</label>
                  <input type="number" min={1} max={20} value={predOver} onChange={(e) => setPredOver(e.target.value)} />
                </div>
              </div>
              <div className="bucket-grid">
                {['0-5', '6-10', '11+'].map((bucket) => (
                  <button
                    key={bucket}
                    type="button"
                    className={`btn ${predBucket === bucket ? 'btn-active' : ''}`}
                    onClick={() => setPredBucket(bucket)}
                  >
                    {bucket} runs
                  </button>
                ))}
              </div>
              <button type="submit" className="btn btn-primary" style={{ width: '100%' }}>
                Lock Prediction
              </button>
              {predFeedback && (
                <div className={`feedback ${predFeedback.ok ? 'ok' : 'err'}`}>{predFeedback.text}</div>
              )}
            </form>
          </section>

          <section className="card">
            <h2>Live Leaderboard</h2>
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Fan</th>
                  <th>Pts</th>
                  <th>Exact</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="muted">No scored predictions yet.</td>
                  </tr>
                ) : (
                  leaderboard.map((row, idx) => (
                    <tr key={row.userId}>
                      <td>{idx + 1}</td>
                      <td>{row.name}</td>
                      <td><strong>{row.points}</strong></td>
                      <td>{row.exactHits}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>

          <section className="card">
            <h2>
              <span>Live Chat</span>
              <span className="muted">5 msgs / 10s · AI moderated</span>
            </h2>
            <div className="chat-box">
              {chatMessages.length === 0 && (
                <div className="muted">Be the first to cheer in live chat!</div>
              )}
              {chatMessages.map((m) => (
                <div key={m.id} className="chat-msg">
                  <strong>{m.userName}:</strong>
                  <span>{m.text}</span>
                </div>
              ))}
            </div>
            <form onSubmit={handleSendChat} className="row-inline">
              <input
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
                placeholder={user ? 'Say something sporty...' : 'Login to chat...'}
              />
              <button type="submit" className="btn btn-primary">Send</button>
            </form>
            {chatFeedback && (
              <div className={`feedback ${chatFeedback.ok ? 'ok' : 'err'}`}>{chatFeedback.text}</div>
            )}
          </section>
        </div>
      </div>

      {showAuth && <AuthModal onClose={() => setShowAuth(false)} />}
    </div>
  );
}
