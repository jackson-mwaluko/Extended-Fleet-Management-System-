-- IOMS V17 — SHEQ Final Operational Controls
-- Leading indicators, HIRA/JSA, permit-to-work, driver coaching, SHEQ meetings,
-- contractor SHEQ control and emergency-drill evaluation.

CREATE TYPE "SheqObservationType" AS ENUM ('SAFE_ACT','UNSAFE_ACT','UNSAFE_CONDITION','NEAR_MISS','POSITIVE_PRACTICE');
CREATE TYPE "SheqObservationStatus" AS ENUM ('OPEN','ASSIGNED','ACTION_IN_PROGRESS','AWAITING_VERIFICATION','CLOSED','CANCELLED');
CREATE TYPE "SheqJsaStatus" AS ENUM ('DRAFT','UNDER_REVIEW','APPROVED','ACTIVE','EXPIRED','CLOSED');
CREATE TYPE "SheqPermitType" AS ENUM ('HOT_WORK','CONFINED_SPACE','WORK_AT_HEIGHT','ELECTRICAL','EXCAVATION','LIFTING','LINE_BREAKING','GENERAL');
CREATE TYPE "SheqPermitStatus" AS ENUM ('DRAFT','REQUESTED','SHEQ_REVIEW','APPROVED','ACTIVE','SUSPENDED','EXPIRED','REJECTED','CLOSED','CANCELLED');
CREATE TYPE "SheqPermitSignoffType" AS ENUM ('REQUESTOR','AREA_OWNER','SHEQ','ISSUER','RECEIVER','GAS_TEST','CLOSEOUT');
CREATE TYPE "SheqCoachingReason" AS ENUM ('OVERSPEEDING','HARSH_BRAKING','NIGHT_DRIVING','EXCESSIVE_IDLING','NO_GO_ZONE','ROAD_PATROL','INCIDENT','NEAR_MISS','REPEATED_VIOLATION','OTHER');
CREATE TYPE "SheqCoachingStatus" AS ENUM ('ASSIGNED','ACKNOWLEDGED','IN_PROGRESS','AWAITING_VERIFICATION','COMPLETED','ESCALATED','CANCELLED');
CREATE TYPE "SheqMeetingType" AS ENUM ('MONTHLY_SHEQ','SAFETY_COMMITTEE','MANAGEMENT_REVIEW','DRIVER_SAFETY','WORKSHOP_SAFETY','INCIDENT_REVIEW','EMERGENCY_REVIEW','OTHER');
CREATE TYPE "SheqMeetingStatus" AS ENUM ('PLANNED','COMPLETED','CANCELLED');
CREATE TYPE "SheqMeetingActionStatus" AS ENUM ('OPEN','IN_PROGRESS','COMPLETED','VERIFIED','OVERDUE','CANCELLED');
CREATE TYPE "SheqContractorStatus" AS ENUM ('PENDING_REVIEW','APPROVED','CONDITIONAL','SUSPENDED','REJECTED','EXPIRED');
CREATE TYPE "SheqContractorRisk" AS ENUM ('LOW','MEDIUM','HIGH','CRITICAL');
CREATE TYPE "SheqDrillRating" AS ENUM ('EXCELLENT','GOOD','FAIR','POOR','CRITICAL');

CREATE TABLE "SheqSafetyObservation" (
  "id" TEXT NOT NULL,
  "observationNumber" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "type" "SheqObservationType" NOT NULL,
  "status" "SheqObservationStatus" NOT NULL DEFAULT 'OPEN',
  "severity" "ReportSeverity" NOT NULL DEFAULT 'MINOR',
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "siteId" TEXT,
  "departmentId" TEXT,
  "location" TEXT,
  "gpsLat" DECIMAL(10,6),
  "gpsLng" DECIMAL(10,6),
  "observedAt" TIMESTAMP(3),
  "observedById" TEXT,
  "assignedToId" TEXT,
  "relatedEmployeeId" TEXT,
  "relatedDriverId" TEXT,
  "relatedVehicleId" TEXT,
  "relatedTripId" TEXT,
  "relatedReportId" TEXT,
  "immediateAction" TEXT,
  "positiveFeedback" TEXT,
  "actionRequired" BOOLEAN NOT NULL DEFAULT false,
  "dueDate" TIMESTAMP(3),
  "closureComment" TEXT,
  "photoKeys" JSONB,
  "verifiedById" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "closedAt" TIMESTAMP(3),
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqSafetyObservation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SheqSafetyObservation_observationNumber_key" ON "SheqSafetyObservation"("observationNumber");
CREATE INDEX "SheqSafetyObservation_companyId_status_idx" ON "SheqSafetyObservation"("companyId","status");
CREATE INDEX "SheqSafetyObservation_companyId_type_idx" ON "SheqSafetyObservation"("companyId","type");
CREATE INDEX "SheqSafetyObservation_relatedDriverId_idx" ON "SheqSafetyObservation"("relatedDriverId");
CREATE INDEX "SheqSafetyObservation_relatedVehicleId_idx" ON "SheqSafetyObservation"("relatedVehicleId");
CREATE INDEX "SheqSafetyObservation_relatedTripId_idx" ON "SheqSafetyObservation"("relatedTripId");

CREATE TABLE "SheqJobSafetyAnalysis" (
  "id" TEXT NOT NULL,
  "jsaNumber" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "taskDescription" TEXT NOT NULL,
  "status" "SheqJsaStatus" NOT NULL DEFAULT 'DRAFT',
  "siteId" TEXT,
  "departmentId" TEXT,
  "location" TEXT,
  "relatedVehicleId" TEXT,
  "relatedTripId" TEXT,
  "preparedById" TEXT,
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "approvedById" TEXT,
  "approvedAt" TIMESTAMP(3),
  "validFrom" TIMESTAMP(3),
  "validTo" TIMESTAMP(3),
  "ppeRequired" JSONB,
  "permitsRequired" JSONB,
  "emergencyControls" TEXT,
  "overallInitialScore" INTEGER,
  "overallInitialRating" TEXT,
  "overallResidualScore" INTEGER,
  "overallResidualRating" TEXT,
  "notes" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqJobSafetyAnalysis_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SheqJobSafetyAnalysis_jsaNumber_key" ON "SheqJobSafetyAnalysis"("jsaNumber");
CREATE INDEX "SheqJobSafetyAnalysis_companyId_status_idx" ON "SheqJobSafetyAnalysis"("companyId","status");
CREATE INDEX "SheqJobSafetyAnalysis_companyId_validTo_idx" ON "SheqJobSafetyAnalysis"("companyId","validTo");
CREATE INDEX "SheqJobSafetyAnalysis_relatedTripId_idx" ON "SheqJobSafetyAnalysis"("relatedTripId");

CREATE TABLE "SheqJsaStep" (
  "id" TEXT NOT NULL,
  "jsaId" TEXT NOT NULL,
  "stepOrder" INTEGER NOT NULL,
  "taskStep" TEXT NOT NULL,
  "hazard" TEXT NOT NULL,
  "whoAtRisk" TEXT,
  "existingControls" TEXT,
  "likelihood" INTEGER NOT NULL,
  "impact" INTEGER NOT NULL,
  "initialScore" INTEGER NOT NULL,
  "initialRating" TEXT NOT NULL,
  "additionalControls" TEXT,
  "residualLikelihood" INTEGER,
  "residualImpact" INTEGER,
  "residualScore" INTEGER,
  "residualRating" TEXT,
  "responsibleUserId" TEXT,
  "dueDate" TIMESTAMP(3),
  "implemented" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SheqJsaStep_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SheqJsaStep_jsaId_fkey" FOREIGN KEY ("jsaId") REFERENCES "SheqJobSafetyAnalysis"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "SheqJsaStep_jsaId_stepOrder_idx" ON "SheqJsaStep"("jsaId","stepOrder");

CREATE TABLE "SheqPermitToWork" (
  "id" TEXT NOT NULL,
  "permitNumber" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "type" "SheqPermitType" NOT NULL,
  "status" "SheqPermitStatus" NOT NULL DEFAULT 'DRAFT',
  "title" TEXT NOT NULL,
  "jobDescription" TEXT NOT NULL,
  "siteId" TEXT,
  "departmentId" TEXT,
  "location" TEXT,
  "contractorId" TEXT,
  "relatedVehicleId" TEXT,
  "relatedTripId" TEXT,
  "riskAssessmentId" TEXT,
  "jsaId" TEXT,
  "requestedById" TEXT,
  "areaOwnerId" TEXT,
  "sheqReviewerId" TEXT,
  "issuerId" TEXT,
  "receiverId" TEXT,
  "validFrom" TIMESTAMP(3),
  "validTo" TIMESTAMP(3),
  "activatedAt" TIMESTAMP(3),
  "suspendedAt" TIMESTAMP(3),
  "closedAt" TIMESTAMP(3),
  "isolationRequired" BOOLEAN NOT NULL DEFAULT false,
  "isolationDetails" TEXT,
  "gasTestRequired" BOOLEAN NOT NULL DEFAULT false,
  "gasTestResult" TEXT,
  "ppeRequirements" JSONB,
  "specialPrecautions" TEXT,
  "emergencyArrangements" TEXT,
  "handbackCondition" TEXT,
  "rejectionReason" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqPermitToWork_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SheqPermitToWork_permitNumber_key" ON "SheqPermitToWork"("permitNumber");
CREATE INDEX "SheqPermitToWork_companyId_status_idx" ON "SheqPermitToWork"("companyId","status");
CREATE INDEX "SheqPermitToWork_companyId_type_idx" ON "SheqPermitToWork"("companyId","type");
CREATE INDEX "SheqPermitToWork_validTo_idx" ON "SheqPermitToWork"("validTo");
CREATE INDEX "SheqPermitToWork_contractorId_idx" ON "SheqPermitToWork"("contractorId");
CREATE INDEX "SheqPermitToWork_relatedVehicleId_idx" ON "SheqPermitToWork"("relatedVehicleId");

CREATE TABLE "SheqPermitSignoff" (
  "id" TEXT NOT NULL,
  "permitId" TEXT NOT NULL,
  "type" "SheqPermitSignoffType" NOT NULL,
  "userId" TEXT,
  "employeeId" TEXT,
  "decision" TEXT NOT NULL DEFAULT 'APPROVED',
  "comment" TEXT,
  "signedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "ipAddress" TEXT,
  "deviceInfo" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SheqPermitSignoff_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SheqPermitSignoff_permitId_fkey" FOREIGN KEY ("permitId") REFERENCES "SheqPermitToWork"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "SheqPermitSignoff_permitId_type_key" ON "SheqPermitSignoff"("permitId","type");
CREATE INDEX "SheqPermitSignoff_userId_idx" ON "SheqPermitSignoff"("userId");

CREATE TABLE "SheqDriverCoaching" (
  "id" TEXT NOT NULL,
  "coachingNumber" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "driverId" TEXT NOT NULL,
  "relatedTripId" TEXT,
  "relatedVehicleId" TEXT,
  "relatedReportId" TEXT,
  "reason" "SheqCoachingReason" NOT NULL DEFAULT 'OTHER',
  "status" "SheqCoachingStatus" NOT NULL DEFAULT 'ASSIGNED',
  "severity" "ReportSeverity" NOT NULL DEFAULT 'MODERATE',
  "title" TEXT NOT NULL,
  "summary" TEXT,
  "assignedById" TEXT,
  "coachId" TEXT,
  "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "dueDate" TIMESTAMP(3),
  "acknowledgedAt" TIMESTAMP(3),
  "sessionAt" TIMESTAMP(3),
  "actionPlan" TEXT,
  "trainingCourseId" TEXT,
  "trainingRequirementId" TEXT,
  "managementAction" TEXT,
  "driverCommitment" TEXT,
  "followUpDate" TIMESTAMP(3),
  "verificationNotes" TEXT,
  "verifiedById" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "escalatedAt" TIMESTAMP(3),
  "escalationReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqDriverCoaching_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SheqDriverCoaching_coachingNumber_key" ON "SheqDriverCoaching"("coachingNumber");
CREATE INDEX "SheqDriverCoaching_companyId_status_idx" ON "SheqDriverCoaching"("companyId","status");
CREATE INDEX "SheqDriverCoaching_driverId_status_idx" ON "SheqDriverCoaching"("driverId","status");
CREATE INDEX "SheqDriverCoaching_coachId_idx" ON "SheqDriverCoaching"("coachId");
CREATE INDEX "SheqDriverCoaching_dueDate_idx" ON "SheqDriverCoaching"("dueDate");

CREATE TABLE "SheqSafetyMeeting" (
  "id" TEXT NOT NULL,
  "meetingNumber" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "type" "SheqMeetingType" NOT NULL,
  "status" "SheqMeetingStatus" NOT NULL DEFAULT 'PLANNED',
  "title" TEXT NOT NULL,
  "siteId" TEXT,
  "location" TEXT,
  "scheduledFor" TIMESTAMP(3),
  "conductedAt" TIMESTAMP(3),
  "chairId" TEXT,
  "secretaryId" TEXT,
  "agenda" TEXT,
  "minutes" TEXT,
  "nextMeetingAt" TIMESTAMP(3),
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqSafetyMeeting_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SheqSafetyMeeting_meetingNumber_key" ON "SheqSafetyMeeting"("meetingNumber");
CREATE INDEX "SheqSafetyMeeting_companyId_status_idx" ON "SheqSafetyMeeting"("companyId","status");
CREATE INDEX "SheqSafetyMeeting_companyId_type_idx" ON "SheqSafetyMeeting"("companyId","type");

CREATE TABLE "SheqMeetingAttendance" (
  "id" TEXT NOT NULL,
  "meetingId" TEXT NOT NULL,
  "userId" TEXT,
  "employeeId" TEXT,
  "driverId" TEXT,
  "attendeeName" TEXT,
  "present" BOOLEAN NOT NULL DEFAULT true,
  "confirmedAt" TIMESTAMP(3),
  "signatureKey" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SheqMeetingAttendance_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SheqMeetingAttendance_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "SheqSafetyMeeting"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "SheqMeetingAttendance_meetingId_idx" ON "SheqMeetingAttendance"("meetingId");
CREATE INDEX "SheqMeetingAttendance_employeeId_idx" ON "SheqMeetingAttendance"("employeeId");
CREATE INDEX "SheqMeetingAttendance_driverId_idx" ON "SheqMeetingAttendance"("driverId");

CREATE TABLE "SheqMeetingAction" (
  "id" TEXT NOT NULL,
  "actionNumber" TEXT NOT NULL,
  "meetingId" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "responsibleUserId" TEXT,
  "dueDate" TIMESTAMP(3),
  "status" "SheqMeetingActionStatus" NOT NULL DEFAULT 'OPEN',
  "evidenceKey" TEXT,
  "completionComment" TEXT,
  "completedById" TEXT,
  "completedAt" TIMESTAMP(3),
  "verifiedById" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "correctiveActionId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqMeetingAction_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SheqMeetingAction_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "SheqSafetyMeeting"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "SheqMeetingAction_actionNumber_key" ON "SheqMeetingAction"("actionNumber");
CREATE INDEX "SheqMeetingAction_meetingId_status_idx" ON "SheqMeetingAction"("meetingId","status");
CREATE INDEX "SheqMeetingAction_responsibleUserId_idx" ON "SheqMeetingAction"("responsibleUserId");
CREATE INDEX "SheqMeetingAction_dueDate_idx" ON "SheqMeetingAction"("dueDate");

CREATE TABLE "SheqContractorProfile" (
  "id" TEXT NOT NULL,
  "contractorCode" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "registrationNo" TEXT,
  "contactPerson" TEXT,
  "phone" TEXT,
  "email" TEXT,
  "scopeOfWork" TEXT,
  "status" "SheqContractorStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  "riskLevel" "SheqContractorRisk" NOT NULL DEFAULT 'MEDIUM',
  "sheqScore" INTEGER,
  "inductionRequired" BOOLEAN NOT NULL DEFAULT true,
  "approvedFrom" TIMESTAMP(3),
  "approvedTo" TIMESTAMP(3),
  "insuranceExpiry" TIMESTAMP(3),
  "workersCompExpiry" TIMESTAMP(3),
  "licenceExpiry" TIMESTAMP(3),
  "lastReviewAt" TIMESTAMP(3),
  "nextReviewAt" TIMESTAMP(3),
  "suspendedReason" TEXT,
  "approvedById" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqContractorProfile_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SheqContractorProfile_contractorCode_key" ON "SheqContractorProfile"("contractorCode");
CREATE INDEX "SheqContractorProfile_companyId_status_idx" ON "SheqContractorProfile"("companyId","status");
CREATE INDEX "SheqContractorProfile_companyId_riskLevel_idx" ON "SheqContractorProfile"("companyId","riskLevel");
CREATE INDEX "SheqContractorProfile_approvedTo_idx" ON "SheqContractorProfile"("approvedTo");

CREATE TABLE "SheqContractorDocument" (
  "id" TEXT NOT NULL,
  "contractorId" TEXT NOT NULL,
  "documentType" TEXT NOT NULL,
  "documentNumber" TEXT,
  "issueDate" TIMESTAMP(3),
  "expiryDate" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "fileKey" TEXT,
  "verifiedById" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SheqContractorDocument_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SheqContractorDocument_contractorId_fkey" FOREIGN KEY ("contractorId") REFERENCES "SheqContractorProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "SheqContractorDocument_contractorId_idx" ON "SheqContractorDocument"("contractorId");
CREATE INDEX "SheqContractorDocument_expiryDate_idx" ON "SheqContractorDocument"("expiryDate");

CREATE TABLE "SheqDrillEvaluation" (
  "id" TEXT NOT NULL,
  "drillId" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "scenario" TEXT,
  "objective" TEXT,
  "alarmRaisedAt" TIMESTAMP(3),
  "evacuationStartedAt" TIMESTAMP(3),
  "musterCompletedAt" TIMESTAMP(3),
  "responseMinutes" INTEGER,
  "headcountExpected" INTEGER,
  "headcountActual" INTEGER,
  "equipmentWorked" BOOLEAN,
  "communicationEffective" BOOLEAN,
  "rating" "SheqDrillRating" NOT NULL DEFAULT 'FAIR',
  "strengths" TEXT,
  "gaps" TEXT,
  "lessonsLearned" TEXT,
  "followUpRequired" BOOLEAN NOT NULL DEFAULT false,
  "correctiveActionId" TEXT,
  "evaluatedById" TEXT,
  "approvedById" TEXT,
  "approvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqDrillEvaluation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SheqDrillEvaluation_drillId_key" ON "SheqDrillEvaluation"("drillId");
CREATE INDEX "SheqDrillEvaluation_companyId_rating_idx" ON "SheqDrillEvaluation"("companyId","rating");
