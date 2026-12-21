-- Trip Control exceptions: an authorised, time-limited permission to go past a
-- Trip Control gate (departure, financial closure) while a requirement is still
-- open. It lifts the gate only; the requirement stays open until it is met.
-- CreateTable
CREATE TABLE "TripControlException" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "gate" TEXT NOT NULL DEFAULT 'DEPARTURE',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reason" TEXT NOT NULL,
    "evidenceKey" TEXT,
    "correctiveAction" TEXT NOT NULL,
    "correctiveDueAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "requestedById" TEXT NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TripControlException_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TripControlException_tripId_status_idx" ON "TripControlException"("tripId", "status");

-- CreateIndex
CREATE INDEX "TripControlException_companyId_status_idx" ON "TripControlException"("companyId", "status");
