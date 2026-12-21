-- Krikbuzz Live — Initial PostgreSQL Schema (Supabase compatible)
-- Matches ID is TEXT to support match id 'demo' alongside UUIDs.
-- Roles are strictly constrained to ('fan', 'admin').

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS teams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  short_code TEXT NOT NULL UNIQUE,
  logo_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('BAT', 'BOWL', 'ALL_ROUNDER', 'WK')),
  batting_style TEXT,
  bowling_style TEXT,
  batting_order INT NOT NULL DEFAULT 1,
  UNIQUE (team_id, name)
);

CREATE TABLE IF NOT EXISTS matches (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  team_a_id UUID NOT NULL REFERENCES teams(id),
  team_b_id UUID NOT NULL REFERENCES teams(id),
  total_overs INT NOT NULL DEFAULT 5 CHECK (total_overs > 0),
  status TEXT NOT NULL DEFAULT 'UPCOMING' CHECK (status IN ('UPCOMING', 'LIVE', 'PAUSED', 'COMPLETED')),
  current_innings_number INT NOT NULL DEFAULT 1 CHECK (current_innings_number IN (1, 2)),
  current_innings_id UUID,
  last_seq BIGINT NOT NULL DEFAULT 0,
  winner_team_id UUID REFERENCES teams(id),
  result_summary TEXT,
  is_looping BOOLEAN NOT NULL DEFAULT FALSE,
  loop_count INT NOT NULL DEFAULT 1,
  sim_config JSONB NOT NULL DEFAULT '{"intervalMs": 2000}'::jsonb,
  created_by UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS innings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  loop_count INT NOT NULL DEFAULT 1,
  innings_number INT NOT NULL CHECK (innings_number IN (1, 2)),
  batting_team_id UUID NOT NULL REFERENCES teams(id),
  bowling_team_id UUID NOT NULL REFERENCES teams(id),
  total_runs INT NOT NULL DEFAULT 0,
  wickets INT NOT NULL DEFAULT 0 CHECK (wickets BETWEEN 0 AND 10),
  legal_balls INT NOT NULL DEFAULT 0,
  extras_total INT NOT NULL DEFAULT 0,
  target_runs INT,
  current_striker_id UUID REFERENCES players(id),
  current_non_striker_id UUID REFERENCES players(id),
  current_bowler_id UUID REFERENCES players(id),
  next_batter_index INT NOT NULL DEFAULT 2,
  is_free_hit BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'LIVE', 'COMPLETED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, loop_count, innings_number)
);

CREATE TABLE IF NOT EXISTS ball_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  innings_id UUID NOT NULL REFERENCES innings(id) ON DELETE CASCADE,
  innings_number INT NOT NULL CHECK (innings_number IN (1, 2)),
  seq BIGINT NOT NULL,
  over_number INT NOT NULL CHECK (over_number >= 1),
  ball_in_over INT NOT NULL CHECK (ball_in_over >= 0),
  is_legal_ball BOOLEAN NOT NULL,
  striker_id UUID REFERENCES players(id),
  striker_name TEXT NOT NULL,
  non_striker_id UUID REFERENCES players(id),
  bowler_id UUID REFERENCES players(id),
  bowler_name TEXT NOT NULL,
  runs_off_bat INT NOT NULL DEFAULT 0,
  extras_runs INT NOT NULL DEFAULT 0,
  extra_type TEXT NOT NULL DEFAULT 'NONE' CHECK (extra_type IN ('NONE', 'WIDE', 'NO_BALL', 'BYE', 'LEG_BYE')),
  is_wicket BOOLEAN NOT NULL DEFAULT FALSE,
  wicket_type TEXT CHECK (wicket_type IS NULL OR wicket_type IN ('BOWLED', 'CAUGHT', 'LBW', 'RUN_OUT', 'STUMPED')),
  dismissed_player_name TEXT,
  score_after_runs INT NOT NULL,
  score_after_wickets INT NOT NULL,
  legal_balls_after INT NOT NULL,
  commentary_text TEXT,
  commentary_source TEXT NOT NULL DEFAULT 'PENDING' CHECK (commentary_source IN ('PENDING', 'GEMINI', 'FALLBACK')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_ball_events_match_seq
  ON ball_events (match_id, seq ASC);

CREATE INDEX IF NOT EXISTS idx_ball_events_innings_over
  ON ball_events (innings_id, over_number);

CREATE TABLE IF NOT EXISTS batting_stats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  innings_id UUID NOT NULL REFERENCES innings(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES players(id),
  player_name TEXT NOT NULL,
  batting_order INT NOT NULL,
  runs INT NOT NULL DEFAULT 0,
  balls_faced INT NOT NULL DEFAULT 0,
  fours INT NOT NULL DEFAULT 0,
  sixes INT NOT NULL DEFAULT 0,
  is_out BOOLEAN NOT NULL DEFAULT FALSE,
  dismissal_text TEXT,
  UNIQUE (innings_id, player_id)
);

CREATE TABLE IF NOT EXISTS bowling_stats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  innings_id UUID NOT NULL REFERENCES innings(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES players(id),
  player_name TEXT NOT NULL,
  legal_balls INT NOT NULL DEFAULT 0,
  runs_conceded INT NOT NULL DEFAULT 0,
  wickets INT NOT NULL DEFAULT 0,
  wides INT NOT NULL DEFAULT 0,
  no_balls INT NOT NULL DEFAULT 0,
  UNIQUE (innings_id, player_id)
);

CREATE TABLE IF NOT EXISTS predictions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  innings_id UUID NOT NULL REFERENCES innings(id) ON DELETE CASCADE,
  innings_number INT NOT NULL CHECK (innings_number IN (1, 2)),
  over_number INT NOT NULL CHECK (over_number >= 1),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  predicted_bucket TEXT NOT NULL CHECK (predicted_bucket IN ('0-5', '6-10', '11+')),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'LOCKED', 'SCORED')),
  actual_runs INT,
  actual_bucket TEXT CHECK (actual_bucket IS NULL OR actual_bucket IN ('0-5', '6-10', '11+')),
  is_correct BOOLEAN,
  points_awarded INT NOT NULL DEFAULT 0 CHECK (points_awarded IN (0, 3, 10)),
  locked_at TIMESTAMPTZ,
  scored_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, innings_id, over_number, user_id)
);

CREATE INDEX IF NOT EXISTS idx_predictions_scoring
  ON predictions (match_id, innings_id, over_number, status);

CREATE INDEX IF NOT EXISTS idx_predictions_leaderboard
  ON predictions (match_id, user_id, points_awarded);

CREATE TABLE IF NOT EXISTS chat_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_name TEXT NOT NULL,
  body TEXT NOT NULL,
  moderation_status TEXT NOT NULL DEFAULT 'APPROVED' CHECK (moderation_status IN ('APPROVED')),
  moderation_source TEXT NOT NULL DEFAULT 'GEMINI' CHECK (moderation_source IN ('GEMINI', 'FALLBACK_FILTER')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_match_time
  ON chat_messages (match_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_chat_messages_user_rate
  ON chat_messages (user_id, match_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_insights (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  innings_id UUID REFERENCES innings(id) ON DELETE CASCADE,
  ball_event_id UUID REFERENCES ball_events(id) ON DELETE CASCADE,
  insight_type TEXT NOT NULL CHECK (insight_type IN ('BALL_COMMENTARY', 'ASK_MATCH')),
  content TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('GEMINI', 'FALLBACK')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_insights_match
  ON ai_insights (match_id, insight_type, created_at DESC);

-- Enable Row-Level Security on all tables so direct public anon access is denied.
-- Backend uses server-side DATABASE_URL / privileged connection.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE players ENABLE ROW LEVEL SECURITY;
ALTER TABLE matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE innings ENABLE ROW LEVEL SECURITY;
ALTER TABLE ball_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE batting_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE bowling_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE predictions ENABLE ROW LEVEL SECURITY;
ALTER TABLE chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_insights ENABLE ROW LEVEL SECURITY;
