-- Add moiré pattern detection columns to captures table
ALTER TABLE "captures" ADD COLUMN "moire_score" REAL;
ALTER TABLE "captures" ADD COLUMN "moire_detected" BOOLEAN;
