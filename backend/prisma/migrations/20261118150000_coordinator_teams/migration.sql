-- Coordinator teams: Transport Coordinators who share their trucks.

CREATE TABLE IF NOT EXISTS "CoordinatorTeam" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CoordinatorTeam_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "CoordinatorTeam_companyId_isActive_idx" ON "CoordinatorTeam"("companyId", "isActive");

CREATE TABLE IF NOT EXISTS "CoordinatorTeamMember" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "addedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CoordinatorTeamMember_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "CoordinatorTeamMember_employeeId_key" ON "CoordinatorTeamMember"("employeeId");
CREATE INDEX IF NOT EXISTS "CoordinatorTeamMember_teamId_idx" ON "CoordinatorTeamMember"("teamId");
DO $$ BEGIN
  ALTER TABLE "CoordinatorTeamMember" ADD CONSTRAINT "CoordinatorTeamMember_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "CoordinatorTeam"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
