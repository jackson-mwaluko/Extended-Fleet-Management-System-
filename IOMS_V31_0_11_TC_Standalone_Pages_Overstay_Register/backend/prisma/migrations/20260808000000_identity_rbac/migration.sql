-- Identity & Access re-architecture (Phase 1, additive & backward-compatible).
-- The legacy "User"."role" enum column is intentionally left in place.

-- New enums
CREATE TYPE "AccountType" AS ENUM ('EMPLOYEE','SYSTEM','AUDITOR','CONSULTANT','INTEGRATION');
CREATE TYPE "RoleCategory" AS ENUM ('SYSTEM','OPERATIONAL','AUTHORITY');
CREATE TYPE "PermissionSensitivity" AS ENUM ('NORMAL','SENSITIVE','CRITICAL');
CREATE TYPE "CompanyAccessLevel" AS ENUM ('SELF_ONLY','DEPARTMENT','BRANCH','COMPANY','MULTI_COMPANY','GROUP');
CREATE TYPE "OverrideEffect" AS ENUM ('ALLOW','DENY');
CREATE TYPE "AuthorityType" AS ENUM ('FINANCE_MANAGER','GENERAL_MANAGER','GCFO','GCEO','PAYROLL_FINAL_APPROVER','TREASURY_FINAL_APPROVER','PROCUREMENT_FINAL_APPROVER','HR_EXECUTIVE_AUTHORITY');
CREATE TYPE "AuthorityStatus" AS ENUM ('ACTIVE','PENDING','REVOKED','EXPIRED');

-- New User columns (all nullable / defaulted → safe on existing rows)
ALTER TABLE "User" ADD COLUMN "username" TEXT;
ALTER TABLE "User" ADD COLUMN "accountType" "AccountType" NOT NULL DEFAULT 'EMPLOYEE';
ALTER TABLE "User" ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "passwordChangedAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "accountExpiresAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "failedLoginAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "User" ADD COLUMN "lockedUntil" TIMESTAMP(3);

-- Backfill a unique username from the email local-part (deduplicated).
WITH ranked AS (
  SELECT "id", lower(split_part("email", '@', 1)) AS base,
         row_number() OVER (PARTITION BY lower(split_part("email", '@', 1)) ORDER BY "createdAt", "id") AS rn
  FROM "User"
)
UPDATE "User" u
SET "username" = CASE WHEN r.rn = 1 THEN r.base ELSE r.base || r.rn::text END
FROM ranked r WHERE u."id" = r."id";

CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- Roles / permissions
CREATE TABLE "Role" (
  "id" TEXT NOT NULL, "name" TEXT NOT NULL, "code" TEXT NOT NULL, "description" TEXT,
  "roleCategory" "RoleCategory" NOT NULL DEFAULT 'OPERATIONAL', "companyId" TEXT,
  "isSystemRole" BOOLEAN NOT NULL DEFAULT false, "isAssignableByHR" BOOLEAN NOT NULL DEFAULT false,
  "isApprovalAuthority" BOOLEAN NOT NULL DEFAULT false, "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Role_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Role_code_key" ON "Role"("code");
CREATE INDEX "Role_roleCategory_idx" ON "Role"("roleCategory");

CREATE TABLE "Permission" (
  "id" TEXT NOT NULL, "code" TEXT NOT NULL, "module" TEXT NOT NULL, "action" TEXT NOT NULL, "description" TEXT,
  "sensitivity" "PermissionSensitivity" NOT NULL DEFAULT 'NORMAL', "isActive" BOOLEAN NOT NULL DEFAULT true,
  CONSTRAINT "Permission_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Permission_code_key" ON "Permission"("code");
CREATE INDEX "Permission_module_idx" ON "Permission"("module");

CREATE TABLE "RolePermission" (
  "roleId" TEXT NOT NULL, "permissionId" TEXT NOT NULL,
  CONSTRAINT "RolePermission_pkey" PRIMARY KEY ("roleId","permissionId")
);
CREATE INDEX "RolePermission_permissionId_idx" ON "RolePermission"("permissionId");

CREATE TABLE "UserRole" (
  "id" TEXT NOT NULL, "userId" TEXT NOT NULL, "roleId" TEXT NOT NULL, "companyId" TEXT, "branchId" TEXT, "departmentId" TEXT,
  "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "effectiveTo" TIMESTAMP(3),
  "assignedById" TEXT, "assignmentReason" TEXT, "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UserRole_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "UserRole_userId_roleId_companyId_key" ON "UserRole"("userId","roleId","companyId");
CREATE INDEX "UserRole_userId_isActive_idx" ON "UserRole"("userId","isActive");
CREATE INDEX "UserRole_roleId_idx" ON "UserRole"("roleId");

CREATE TABLE "UserPermissionOverride" (
  "id" TEXT NOT NULL, "userId" TEXT NOT NULL, "permissionId" TEXT NOT NULL, "effect" "OverrideEffect" NOT NULL,
  "companyId" TEXT, "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "effectiveTo" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UserPermissionOverride_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "UserPermissionOverride_userId_idx" ON "UserPermissionOverride"("userId");

CREATE TABLE "AccessTemplate" (
  "id" TEXT NOT NULL, "name" TEXT NOT NULL, "code" TEXT NOT NULL, "companyId" TEXT, "dashboardType" TEXT, "description" TEXT,
  "isAssignableByHR" BOOLEAN NOT NULL DEFAULT true, "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AccessTemplate_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AccessTemplate_code_key" ON "AccessTemplate"("code");

CREATE TABLE "AccessTemplateRole" (
  "accessTemplateId" TEXT NOT NULL, "roleId" TEXT NOT NULL,
  CONSTRAINT "AccessTemplateRole_pkey" PRIMARY KEY ("accessTemplateId","roleId")
);
CREATE INDEX "AccessTemplateRole_roleId_idx" ON "AccessTemplateRole"("roleId");

CREATE TABLE "AccessTemplatePermission" (
  "accessTemplateId" TEXT NOT NULL, "permissionId" TEXT NOT NULL,
  CONSTRAINT "AccessTemplatePermission_pkey" PRIMARY KEY ("accessTemplateId","permissionId")
);
CREATE INDEX "AccessTemplatePermission_permissionId_idx" ON "AccessTemplatePermission"("permissionId");

CREATE TABLE "UserCompanyAccess" (
  "id" TEXT NOT NULL, "userId" TEXT NOT NULL, "companyId" TEXT NOT NULL,
  "accessLevel" "CompanyAccessLevel" NOT NULL DEFAULT 'COMPANY', "isPrimary" BOOLEAN NOT NULL DEFAULT false,
  "canSwitchToCompany" BOOLEAN NOT NULL DEFAULT true, "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "effectiveTo" TIMESTAMP(3), "assignedById" TEXT, "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UserCompanyAccess_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "UserCompanyAccess_userId_companyId_key" ON "UserCompanyAccess"("userId","companyId");
CREATE INDEX "UserCompanyAccess_userId_isActive_idx" ON "UserCompanyAccess"("userId","isActive");

CREATE TABLE "AuthorityAssignment" (
  "id" TEXT NOT NULL, "employeeId" TEXT, "userId" TEXT NOT NULL, "companyId" TEXT NOT NULL, "authorityType" "AuthorityType" NOT NULL,
  "effectiveFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "effectiveTo" TIMESTAMP(3),
  "actingAppointment" BOOLEAN NOT NULL DEFAULT false, "assignmentStatus" "AuthorityStatus" NOT NULL DEFAULT 'ACTIVE',
  "nominatedById" TEXT, "approvedById" TEXT, "supportingDocumentId" TEXT, "assignmentReason" TEXT,
  "revokedAt" TIMESTAMP(3), "revokedById" TEXT, "revocationReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AuthorityAssignment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AuthorityAssignment_userId_companyId_authorityType_idx" ON "AuthorityAssignment"("userId","companyId","authorityType");
CREATE INDEX "AuthorityAssignment_companyId_assignmentStatus_idx" ON "AuthorityAssignment"("companyId","assignmentStatus");

CREATE TABLE "DashboardPreference" (
  "id" TEXT NOT NULL, "userId" TEXT NOT NULL, "companyId" TEXT, "defaultDashboard" TEXT NOT NULL, "allowedDashboards" JSONB,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "DashboardPreference_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DashboardPreference_userId_companyId_key" ON "DashboardPreference"("userId","companyId");

-- FKs (join tables only; userId/companyId stay plain strings per codebase convention)
ALTER TABLE "RolePermission" ADD CONSTRAINT "RolePermission_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RolePermission" ADD CONSTRAINT "RolePermission_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "Permission"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AccessTemplateRole" ADD CONSTRAINT "AccessTemplateRole_accessTemplateId_fkey" FOREIGN KEY ("accessTemplateId") REFERENCES "AccessTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AccessTemplateRole" ADD CONSTRAINT "AccessTemplateRole_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AccessTemplatePermission" ADD CONSTRAINT "AccessTemplatePermission_accessTemplateId_fkey" FOREIGN KEY ("accessTemplateId") REFERENCES "AccessTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AccessTemplatePermission" ADD CONSTRAINT "AccessTemplatePermission_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "Permission"("id") ON DELETE CASCADE ON UPDATE CASCADE;
