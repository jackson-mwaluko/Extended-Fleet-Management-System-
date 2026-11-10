-- Hand the checklist to SHEQ.
--
-- The post-trip truck condition checklist was a hardcoded list of 21 item
-- codes, repeated in three places: the backend validator, the web dialog and
-- the mobile screen. Changing one question meant a release, and the three
-- copies could drift apart without anyone noticing.
--
-- SafetyChecklistTemplate already existed for pre-trip safety inspections but
-- had no way to manage it and no notion of which checklist it was for. These
-- columns let one model serve both moments of the journey.
--
-- Nothing changes for drivers on deploy: with no template saved, the service
-- falls back to the same built-in list, so the checklist on the phone is
-- identical until somebody in SHEQ decides otherwise.

CREATE TYPE "ChecklistKind" AS ENUM ('PRE_TRIP', 'POST_TRIP');

ALTER TABLE "SafetyChecklistTemplate"
  ADD COLUMN IF NOT EXISTS "description" TEXT,
  ADD COLUMN IF NOT EXISTS "kind"        "ChecklistKind" NOT NULL DEFAULT 'PRE_TRIP',
  ADD COLUMN IF NOT EXISTS "updatedById" TEXT,
  ADD COLUMN IF NOT EXISTS "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Nullable on purpose: rows created before checklists were editable have no
-- code, and the service derives one from the label rather than refusing to
-- load an older template.
ALTER TABLE "SafetyChecklistItem"
  ADD COLUMN IF NOT EXISTS "code"         TEXT,
  ADD COLUMN IF NOT EXISTS "section"      TEXT,
  ADD COLUMN IF NOT EXISTS "requiresNote" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "isActive"     BOOLEAN NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS "SafetyChecklistTemplate_companyId_kind_isActive_idx"
    ON "SafetyChecklistTemplate"("companyId", "kind", "isActive");
