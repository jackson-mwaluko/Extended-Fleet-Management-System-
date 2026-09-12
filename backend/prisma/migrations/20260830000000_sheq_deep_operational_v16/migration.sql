-- IOMS V16 — SHEQ Deep Operational Assurance

CREATE TYPE "SheqEnvironmentalEventType" AS ENUM ('SPILL','LEAK','EMISSION','WATER_CONTAMINATION','SOIL_CONTAMINATION','NOISE','WASTE_NONCONFORMITY','RESOURCE_WASTE','OTHER');
CREATE TYPE "SheqEnvironmentalStatus" AS ENUM ('REPORTED','CONTAINED','CLEANUP_IN_PROGRESS','REMEDIATION_REQUIRED','AWAITING_VERIFICATION','CLOSED');
CREATE TYPE "SheqWasteType" AS ENUM ('USED_OIL','OIL_FILTER','BATTERY','TYRE','CONTAMINATED_MATERIAL','SCRAP_METAL','PLASTIC','GENERAL','HAZARDOUS','OTHER');
CREATE TYPE "SheqQualityRecordType" AS ENUM ('NON_CONFORMITY','CUSTOMER_COMPLAINT','CARGO_DAMAGE','SERVICE_FAILURE','SUPPLIER_NONCONFORMITY','PROCESS_DEVIATION','DOCUMENT_CONTROL','OTHER');
CREATE TYPE "SheqQualityStatus" AS ENUM ('OPEN','CONTAINED','INVESTIGATING','ACTION_REQUIRED','AWAITING_VERIFICATION','CLOSED');
CREATE TYPE "SheqEmergencyEquipmentType" AS ENUM ('FIRE_EXTINGUISHER','FIRST_AID_KIT','SPILL_KIT','FIRE_HOSE','SMOKE_DETECTOR','ALARM','EMERGENCY_LIGHT','EYE_WASH','SAFETY_SHOWER','DEFIBRILLATOR','OTHER');
CREATE TYPE "SheqEquipmentStatus" AS ENUM ('SERVICEABLE','DUE_INSPECTION','EXPIRED','DEFECTIVE','OUT_OF_SERVICE');
CREATE TYPE "SheqInvestigationMemberRole" AS ENUM ('LEAD','MEMBER','TECHNICAL_ADVISOR','WITNESS_LIAISON','MANAGEMENT_REP');
CREATE TYPE "SheqEvidenceType" AS ENUM ('PHOTO','VIDEO','DOCUMENT','CCTV','GPS_TRACK','TELEMATICS','STATEMENT','POLICE_REPORT','MEDICAL_REPORT','WORKSHOP_RECORD','OTHER');

ALTER TABLE "PpeIssue"
  ADD COLUMN IF NOT EXISTS "stockItemId" TEXT,
  ADD COLUMN IF NOT EXISTS "issuedFor" TEXT,
  ADD COLUMN IF NOT EXISTS "acknowledgedAt" TIMESTAMP(3);

ALTER TABLE "SheqTrainingRequirement"
  ADD COLUMN IF NOT EXISTS "driverId" TEXT,
  ADD COLUMN IF NOT EXISTS "courseId" TEXT,
  ADD COLUMN IF NOT EXISTS "competencyLevel" TEXT,
  ADD COLUMN IF NOT EXISTS "score" DECIMAL(6,2),
  ADD COLUMN IF NOT EXISTS "verifiedById" TEXT,
  ADD COLUMN IF NOT EXISTS "verifiedAt" TIMESTAMP(3);
CREATE INDEX IF NOT EXISTS "SheqTrainingRequirement_companyId_driverId_idx" ON "SheqTrainingRequirement"("companyId", "driverId");
CREATE INDEX IF NOT EXISTS "SheqTrainingRequirement_courseId_idx" ON "SheqTrainingRequirement"("courseId");

CREATE TABLE "SheqEnvironmentalEvent" (
  "id" TEXT NOT NULL,
  "eventNumber" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "type" "SheqEnvironmentalEventType" NOT NULL,
  "status" "SheqEnvironmentalStatus" NOT NULL DEFAULT 'REPORTED',
  "severity" "ReportSeverity" NOT NULL DEFAULT 'MODERATE',
  "reportId" TEXT,
  "relatedTripId" TEXT,
  "relatedVehicleId" TEXT,
  "relatedDriverId" TEXT,
  "location" TEXT,
  "gpsLat" DECIMAL(10,6),
  "gpsLng" DECIMAL(10,6),
  "occurredAt" TIMESTAMP(3),
  "substance" TEXT,
  "estimatedQuantity" DECIMAL(16,3),
  "quantityUnit" TEXT,
  "immediateContainment" TEXT,
  "cleanupAction" TEXT,
  "disposalMethod" TEXT,
  "environmentalImpact" TEXT,
  "externalAgency" TEXT,
  "externalReference" TEXT,
  "responsibleUserId" TEXT,
  "correctiveActionId" TEXT,
  "evidenceKey" TEXT,
  "verifiedById" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqEnvironmentalEvent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SheqEnvironmentalEvent_eventNumber_key" ON "SheqEnvironmentalEvent"("eventNumber");
CREATE INDEX "SheqEnvironmentalEvent_companyId_status_idx" ON "SheqEnvironmentalEvent"("companyId", "status");
CREATE INDEX "SheqEnvironmentalEvent_companyId_type_idx" ON "SheqEnvironmentalEvent"("companyId", "type");
CREATE INDEX "SheqEnvironmentalEvent_reportId_idx" ON "SheqEnvironmentalEvent"("reportId");
CREATE INDEX "SheqEnvironmentalEvent_relatedVehicleId_idx" ON "SheqEnvironmentalEvent"("relatedVehicleId");

CREATE TABLE "SheqWasteMovement" (
  "id" TEXT NOT NULL,
  "movementNumber" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "wasteType" "SheqWasteType" NOT NULL,
  "description" TEXT,
  "quantity" DECIMAL(16,3) NOT NULL,
  "unit" TEXT NOT NULL DEFAULT 'kg',
  "sourceLocation" TEXT,
  "storageLocation" TEXT,
  "disposalMethod" TEXT,
  "transporter" TEXT,
  "receiver" TEXT,
  "manifestRef" TEXT,
  "disposalDate" TIMESTAMP(3),
  "certificateKey" TEXT,
  "authorizedById" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqWasteMovement_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SheqWasteMovement_movementNumber_key" ON "SheqWasteMovement"("movementNumber");
CREATE INDEX "SheqWasteMovement_companyId_wasteType_idx" ON "SheqWasteMovement"("companyId", "wasteType");
CREATE INDEX "SheqWasteMovement_companyId_disposalDate_idx" ON "SheqWasteMovement"("companyId", "disposalDate");

CREATE TABLE "SheqQualityNcr" (
  "id" TEXT NOT NULL,
  "ncrNumber" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "type" "SheqQualityRecordType" NOT NULL DEFAULT 'NON_CONFORMITY',
  "status" "SheqQualityStatus" NOT NULL DEFAULT 'OPEN',
  "severity" "ReportSeverity" NOT NULL DEFAULT 'MODERATE',
  "reportId" TEXT,
  "relatedTripId" TEXT,
  "relatedVehicleId" TEXT,
  "relatedDriverId" TEXT,
  "clientName" TEXT,
  "source" TEXT,
  "nonconformity" TEXT NOT NULL,
  "requirementExpected" TEXT,
  "immediateContainment" TEXT,
  "disposition" TEXT,
  "estimatedCost" DECIMAL(16,2),
  "assignedToId" TEXT,
  "dueDate" TIMESTAMP(3),
  "correctiveActionId" TEXT,
  "verifiedById" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqQualityNcr_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SheqQualityNcr_ncrNumber_key" ON "SheqQualityNcr"("ncrNumber");
CREATE INDEX "SheqQualityNcr_companyId_status_idx" ON "SheqQualityNcr"("companyId", "status");
CREATE INDEX "SheqQualityNcr_companyId_type_idx" ON "SheqQualityNcr"("companyId", "type");
CREATE INDEX "SheqQualityNcr_reportId_idx" ON "SheqQualityNcr"("reportId");
CREATE INDEX "SheqQualityNcr_relatedTripId_idx" ON "SheqQualityNcr"("relatedTripId");

CREATE TABLE "SheqPpeStockItem" (
  "id" TEXT NOT NULL,
  "itemCode" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "ppeType" "PpeType" NOT NULL,
  "itemName" TEXT NOT NULL,
  "sizeCode" TEXT,
  "unitOfIssue" TEXT NOT NULL DEFAULT 'piece',
  "quantityOnHand" INTEGER NOT NULL DEFAULT 0,
  "reorderLevel" INTEGER NOT NULL DEFAULT 0,
  "expiryDate" TIMESTAMP(3),
  "batchRef" TEXT,
  "storageLocation" TEXT,
  "costPerUnit" DECIMAL(16,2),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqPpeStockItem_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SheqPpeStockItem_itemCode_key" ON "SheqPpeStockItem"("itemCode");
CREATE INDEX "SheqPpeStockItem_companyId_ppeType_idx" ON "SheqPpeStockItem"("companyId", "ppeType");
CREATE INDEX "SheqPpeStockItem_companyId_isActive_idx" ON "SheqPpeStockItem"("companyId", "isActive");

CREATE TABLE "SheqTrainingCourse" (
  "id" TEXT NOT NULL,
  "courseCode" TEXT NOT NULL,
  "companyId" TEXT,
  "name" TEXT NOT NULL,
  "category" TEXT,
  "description" TEXT,
  "validityMonths" INTEGER,
  "mandatoryForDrivers" BOOLEAN NOT NULL DEFAULT false,
  "mandatoryRoles" JSONB,
  "provider" TEXT,
  "passMark" DECIMAL(6,2),
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqTrainingCourse_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SheqTrainingCourse_courseCode_key" ON "SheqTrainingCourse"("courseCode");
CREATE INDEX "SheqTrainingCourse_companyId_isActive_idx" ON "SheqTrainingCourse"("companyId", "isActive");

CREATE TABLE "SheqEmergencyEquipment" (
  "id" TEXT NOT NULL,
  "equipmentNumber" TEXT NOT NULL,
  "companyId" TEXT NOT NULL,
  "type" "SheqEmergencyEquipmentType" NOT NULL,
  "description" TEXT,
  "siteId" TEXT,
  "location" TEXT,
  "serialNumber" TEXT,
  "status" "SheqEquipmentStatus" NOT NULL DEFAULT 'SERVICEABLE',
  "lastInspectedAt" TIMESTAMP(3),
  "nextInspectionAt" TIMESTAMP(3),
  "expiryDate" TIMESTAMP(3),
  "inspectedById" TEXT,
  "inspectionNotes" TEXT,
  "responsibleUserId" TEXT,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SheqEmergencyEquipment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SheqEmergencyEquipment_equipmentNumber_key" ON "SheqEmergencyEquipment"("equipmentNumber");
CREATE INDEX "SheqEmergencyEquipment_companyId_status_idx" ON "SheqEmergencyEquipment"("companyId", "status");
CREATE INDEX "SheqEmergencyEquipment_companyId_nextInspectionAt_idx" ON "SheqEmergencyEquipment"("companyId", "nextInspectionAt");

CREATE TABLE "SheqInvestigationMember" (
  "id" TEXT NOT NULL,
  "investigationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "role" "SheqInvestigationMemberRole" NOT NULL DEFAULT 'MEMBER',
  "responsibility" TEXT,
  "addedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SheqInvestigationMember_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SheqInvestigationMember_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "SheqInvestigation"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "SheqInvestigationMember_investigationId_userId_key" ON "SheqInvestigationMember"("investigationId", "userId");
CREATE INDEX "SheqInvestigationMember_userId_idx" ON "SheqInvestigationMember"("userId");

CREATE TABLE "SheqWitnessStatement" (
  "id" TEXT NOT NULL,
  "reportId" TEXT NOT NULL,
  "investigationId" TEXT,
  "witnessName" TEXT NOT NULL,
  "witnessEmployeeId" TEXT,
  "witnessDriverId" TEXT,
  "contactRef" TEXT,
  "statement" TEXT NOT NULL,
  "statementAt" TIMESTAMP(3),
  "signedAt" TIMESTAMP(3),
  "signatureKey" TEXT,
  "recordedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SheqWitnessStatement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SheqWitnessStatement_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "SheqInvestigation"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "SheqWitnessStatement_reportId_idx" ON "SheqWitnessStatement"("reportId");
CREATE INDEX "SheqWitnessStatement_investigationId_idx" ON "SheqWitnessStatement"("investigationId");

CREATE TABLE "SheqInvestigationEvidence" (
  "id" TEXT NOT NULL,
  "investigationId" TEXT NOT NULL,
  "reportId" TEXT NOT NULL,
  "type" "SheqEvidenceType" NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "fileKey" TEXT,
  "externalRef" TEXT,
  "gpsLat" DECIMAL(10,6),
  "gpsLng" DECIMAL(10,6),
  "collectedAt" TIMESTAMP(3),
  "collectedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SheqInvestigationEvidence_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SheqInvestigationEvidence_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "SheqInvestigation"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "SheqInvestigationEvidence_investigationId_idx" ON "SheqInvestigationEvidence"("investigationId");
CREATE INDEX "SheqInvestigationEvidence_reportId_idx" ON "SheqInvestigationEvidence"("reportId");
