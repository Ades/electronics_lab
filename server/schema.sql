-- Run once in the target database (aq5772 on postgres.mau.se:55432).
CREATE SCHEMA IF NOT EXISTS electronics_lab;
CREATE TABLE IF NOT EXISTS electronics_lab.challenge_state (
  user_id    text PRIMARY KEY CHECK (length(user_id) BETWEEN 1 AND 64),
  state      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Completed checked steps per user and challenge (merged by the API, never shrinks).
-- step_done_at: when a step was last newly completed.
CREATE TABLE IF NOT EXISTS electronics_lab.challenge_progress (
  user_id      text NOT NULL,
  challenge_id text NOT NULL,
  steps        int[] NOT NULL DEFAULT '{}',
  steps_total  int NOT NULL CHECK (steps_total > 0),
  step_done_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, challenge_id)
);

-- What canvas_sync last set in Canvas ("Förberedelse Laboration N"), to update only what changed.
CREATE TABLE IF NOT EXISTS electronics_lab.canvas_grades (
  user_id        text NOT NULL,
  lab            int NOT NULL,
  canvas_user_id bigint NOT NULL,
  percent        int NOT NULL,
  synced_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, lab)
);
