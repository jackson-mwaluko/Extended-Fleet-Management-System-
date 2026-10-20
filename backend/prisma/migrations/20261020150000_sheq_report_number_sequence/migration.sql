-- Atomic yearly report-number reservation shared by all ServiceReport writers.
CREATE TABLE IF NOT EXISTS "SheqReportNumberSequence" (
  "prefix" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "nextValue" BIGINT NOT NULL CHECK ("nextValue" > 0),
  CONSTRAINT "SheqReportNumberSequence_pkey" PRIMARY KEY ("prefix", "year")
);
