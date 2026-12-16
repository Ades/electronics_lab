-- Run once in the target database (aq5772 on postgres.mau.se:55432).
CREATE SCHEMA IF NOT EXISTS electronics_lab;
CREATE TABLE IF NOT EXISTS electronics_lab.challenge_state (
  user_id    text PRIMARY KEY CHECK (length(user_id) BETWEEN 1 AND 64),
  state      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
