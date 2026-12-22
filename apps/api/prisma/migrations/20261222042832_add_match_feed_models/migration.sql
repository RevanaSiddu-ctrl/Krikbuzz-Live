-- CreateTable
CREATE TABLE "matches" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "format" TEXT NOT NULL DEFAULT 'T20',
    "team_a" TEXT NOT NULL,
    "team_b" TEXT NOT NULL,
    "team_a_short" TEXT NOT NULL,
    "team_b_short" TEXT NOT NULL,
    "venue" TEXT NOT NULL,
    "overs_limit" INTEGER NOT NULL DEFAULT 20,
    "status" TEXT NOT NULL DEFAULT 'live',
    "current_innings_number" INTEGER NOT NULL DEFAULT 1,
    "current_cycle" INTEGER NOT NULL DEFAULT 1,
    "last_seq" INTEGER NOT NULL DEFAULT 0,
    "result_text" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "innings" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "match_id" TEXT NOT NULL,
    "cycle" INTEGER NOT NULL DEFAULT 1,
    "innings_number" INTEGER NOT NULL,
    "batting_team" TEXT NOT NULL,
    "bowling_team" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'live',
    "target_runs" INTEGER,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "innings_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ball_events" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "match_id" TEXT NOT NULL,
    "innings_id" TEXT NOT NULL,
    "cycle" INTEGER NOT NULL DEFAULT 1,
    "innings_number" INTEGER NOT NULL,
    "seq" INTEGER NOT NULL,
    "over_number" INTEGER NOT NULL,
    "ball_in_over" INTEGER NOT NULL,
    "over_display" TEXT NOT NULL,
    "batter" TEXT NOT NULL,
    "non_striker" TEXT NOT NULL,
    "bowler" TEXT NOT NULL,
    "runs_off_bat" INTEGER NOT NULL DEFAULT 0,
    "extras" INTEGER NOT NULL DEFAULT 0,
    "extra_type" TEXT NOT NULL DEFAULT 'none',
    "total_runs" INTEGER NOT NULL DEFAULT 0,
    "is_legal" BOOLEAN NOT NULL DEFAULT true,
    "is_boundary" BOOLEAN NOT NULL DEFAULT false,
    "is_wicket" BOOLEAN NOT NULL DEFAULT false,
    "wicket_type" TEXT,
    "dismissed_batter" TEXT,
    "commentary" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ball_events_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ball_events_innings_id_fkey" FOREIGN KEY ("innings_id") REFERENCES "innings" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "innings_match_id_status_idx" ON "innings"("match_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "innings_match_id_cycle_innings_number_key" ON "innings"("match_id", "cycle", "innings_number");

-- CreateIndex
CREATE INDEX "ball_events_match_id_seq_idx" ON "ball_events"("match_id", "seq");

-- CreateIndex
CREATE INDEX "ball_events_innings_id_over_number_idx" ON "ball_events"("innings_id", "over_number");

-- CreateIndex
CREATE UNIQUE INDEX "ball_events_match_id_seq_key" ON "ball_events"("match_id", "seq");
