-- CreateTable
CREATE TABLE "predictions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "match_id" TEXT NOT NULL,
    "cycle" INTEGER NOT NULL DEFAULT 1,
    "innings_number" INTEGER NOT NULL,
    "over_number" INTEGER NOT NULL,
    "user_id" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "actual_runs" INTEGER,
    "actual_bucket" TEXT,
    "points_awarded" INTEGER,
    "scored_at" DATETIME,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "predictions_match_id_fkey" FOREIGN KEY ("match_id") REFERENCES "matches" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "predictions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "predictions_match_id_cycle_innings_number_over_number_idx" ON "predictions"("match_id", "cycle", "innings_number", "over_number");

-- CreateIndex
CREATE INDEX "predictions_match_id_user_id_idx" ON "predictions"("match_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "predictions_match_id_cycle_innings_number_over_number_user_id_key" ON "predictions"("match_id", "cycle", "innings_number", "over_number", "user_id");
