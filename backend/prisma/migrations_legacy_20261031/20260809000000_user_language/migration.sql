-- Per-user preferred language for i18n (en | sw). Nullable → safe on existing rows.
ALTER TABLE "User" ADD COLUMN "preferredLanguage" TEXT;
