-- AlterTable
ALTER TABLE "Route" ADD COLUMN     "plannedFuelLitres" DECIMAL(10,2);

-- AlterTable
ALTER TABLE "RouteRefuelPoint" ADD COLUMN     "currency" TEXT,
ADD COLUMN     "pricePerLitre" DECIMAL(12,2);

