ALTER TABLE "SheqTrainingRequirement"
  ADD COLUMN "trainerName" TEXT,
  ADD COLUMN "trainerUserIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "recognitionSentAt" TIMESTAMP(3);

ALTER TABLE "SheqToolboxAttendance"
  ADD COLUMN "recognitionSentAt" TIMESTAMP(3);

ALTER TABLE "SheqToolboxTalk"
  ADD COLUMN "speakerName" TEXT,
  ADD COLUMN "speakerUserIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
