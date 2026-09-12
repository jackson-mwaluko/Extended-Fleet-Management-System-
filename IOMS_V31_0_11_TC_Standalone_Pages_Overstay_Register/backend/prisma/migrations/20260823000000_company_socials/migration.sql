-- Company social profiles surfaced on the public QR / verification pages.
ALTER TABLE "Company" ADD COLUMN "facebookUrl" TEXT;
ALTER TABLE "Company" ADD COLUMN "instagramUrl" TEXT;
ALTER TABLE "Company" ADD COLUMN "linkedinUrl" TEXT;
