ALTER TABLE "AssetRequest" ADD COLUMN "approvalProgress" JSONB;
ALTER TABLE "WorkshopJob" ADD COLUMN "releaseApproval" JSONB;
ALTER TABLE "WorkshopStockRequest" ADD COLUMN "approvalProgress" JSONB;
ALTER TABLE "ControlledDocumentRevision" ADD COLUMN "approvalProgress" JSONB;
ALTER TABLE "MaterialRequisition" ADD COLUMN "approvalProgress" JSONB;
ALTER TABLE "PayrollRun" ADD COLUMN "approvalSeparation" BOOLEAN;
