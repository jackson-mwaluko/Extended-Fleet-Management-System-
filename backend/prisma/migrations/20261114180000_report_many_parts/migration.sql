-- A report can name several parts of the truck (an accident takes a tyre, a mirror
-- and the bumper at once), each part once. Existing links keep working as they are.
DROP INDEX IF EXISTS "VehicleComponentReport_reportId_key";
CREATE UNIQUE INDEX "VehicleComponentReport_reportId_componentCode_key" ON "VehicleComponentReport"("reportId", "componentCode");
CREATE INDEX "VehicleComponentReport_reportId_idx" ON "VehicleComponentReport"("reportId");
