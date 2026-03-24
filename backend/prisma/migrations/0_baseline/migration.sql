-- CreateEnum
CREATE TYPE "ModerationTargetType" AS ENUM ('CAPTURE', 'PROFILE');

-- CreateEnum
CREATE TYPE "ModerationReason" AS ENUM ('INAPPROPRIATE', 'SPAM', 'IMPERSONATION', 'COPYRIGHT', 'OTHER');

-- CreateEnum
CREATE TYPE "ModerationStatus" AS ENUM ('OPEN', 'REVIEWED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'FAILED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "BlockchainStatus" AS ENUM ('PENDING', 'SUBMITTED', 'CONFIRMED', 'FAILED', 'DISABLED');

-- CreateTable
CREATE TABLE "profiles" (
    "id" UUID NOT NULL,
    "username" TEXT,
    "display_name" TEXT,
    "avatar_url" TEXT,
    "role" TEXT NOT NULL DEFAULT 'user',
    "is_anonymous" BOOLEAN NOT NULL DEFAULT false,
    "attribution_default" BOOLEAN NOT NULL DEFAULT true,
    "suspended_at" TIMESTAMP(3),
    "suspension_reason" TEXT,
    "deleted_at" TIMESTAMP(3),
    "username_changed_at" TIMESTAMP(3),
    "display_name_changed_at" TIMESTAMP(3),
    "email_changed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "devices" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "device_id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "device_name" TEXT,
    "device_model" TEXT,
    "os_version" TEXT,
    "app_version" TEXT,
    "build_number" TEXT,
    "public_key" TEXT,
    "attest_key_id" TEXT,
    "attest_public_key" TEXT,
    "attest_counter" INTEGER NOT NULL DEFAULT 0,
    "attested" BOOLEAN NOT NULL DEFAULT false,
    "registered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_active_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "captures" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "device_id" UUID,
    "file_path" TEXT NOT NULL,
    "file_hash" TEXT NOT NULL,
    "file_size" INTEGER NOT NULL,
    "mime_type" TEXT NOT NULL,
    "captured_at" TIMESTAMP(3) NOT NULL,
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "signature" TEXT NOT NULL,
    "signature_algorithm" TEXT NOT NULL DEFAULT 'SHA256withECDSA',
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "verification_status" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "c2pa_enabled" BOOLEAN NOT NULL DEFAULT true,
    "c2pa_manifest_path" TEXT,
    "c2pa_manifest_hash" TEXT,
    "c2pa_claim_generator" TEXT,
    "c2pa_timestamp" TIMESTAMP(3),
    "c2pa_cert_issuer" TEXT,
    "c2pa_ingredients" JSONB,
    "blockchain_enabled" BOOLEAN NOT NULL DEFAULT false,
    "blockchain_tx_hash" TEXT,
    "blockchain_block_num" INTEGER,
    "blockchain_timestamp" TIMESTAMP(3),
    "blockchain_network" TEXT,
    "blockchain_status" "BlockchainStatus" NOT NULL DEFAULT 'PENDING',
    "blockchain_retries" INTEGER NOT NULL DEFAULT 0,
    "show_attribution" BOOLEAN NOT NULL DEFAULT false,
    "perceptual_hash" TEXT,
    "word_code" TEXT,
    "hidden_at" TIMESTAMP(3),
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,

    CONSTRAINT "captures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_logs" (
    "id" UUID NOT NULL,
    "capture_id" UUID NOT NULL,
    "check_name" TEXT NOT NULL,
    "passed" BOOLEAN NOT NULL,
    "details" JSONB,
    "checked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verification_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "moderation_items" (
    "id" UUID NOT NULL,
    "target_type" "ModerationTargetType" NOT NULL,
    "target_id" UUID NOT NULL,
    "reason" "ModerationReason" NOT NULL,
    "details" TEXT,
    "status" "ModerationStatus" NOT NULL DEFAULT 'OPEN',
    "reporter_id" UUID,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMP(3),
    "action_taken" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "moderation_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_sessions" (
    "id" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "email" TEXT,
    "role" TEXT NOT NULL,
    "supabase_token" TEXT NOT NULL,
    "csrf_token" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_activity_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admin_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "profiles_username_key" ON "profiles"("username");

-- CreateIndex
CREATE UNIQUE INDEX "devices_user_id_device_id_key" ON "devices"("user_id", "device_id");

-- CreateIndex
CREATE INDEX "captures_user_id_idx" ON "captures"("user_id");

-- CreateIndex
CREATE INDEX "captures_captured_at_idx" ON "captures"("captured_at");

-- CreateIndex
CREATE INDEX "captures_verification_status_idx" ON "captures"("verification_status");

-- CreateIndex
CREATE INDEX "captures_blockchain_status_idx" ON "captures"("blockchain_status");

-- CreateIndex
CREATE INDEX "captures_file_hash_idx" ON "captures"("file_hash");

-- CreateIndex
CREATE INDEX "captures_verified_captured_at_idx" ON "captures"("verified", "captured_at");

-- CreateIndex
CREATE INDEX "captures_word_code_idx" ON "captures"("word_code");

-- CreateIndex
CREATE INDEX "verification_logs_capture_id_idx" ON "verification_logs"("capture_id");

-- CreateIndex
CREATE INDEX "moderation_items_status_idx" ON "moderation_items"("status");

-- CreateIndex
CREATE INDEX "moderation_items_target_type_target_id_idx" ON "moderation_items"("target_type", "target_id");

-- CreateIndex
CREATE INDEX "moderation_items_reporter_id_idx" ON "moderation_items"("reporter_id");

-- CreateIndex
CREATE INDEX "admin_sessions_user_id_idx" ON "admin_sessions"("user_id");

-- CreateIndex
CREATE INDEX "admin_sessions_expires_at_idx" ON "admin_sessions"("expires_at");

-- AddForeignKey
ALTER TABLE "devices" ADD CONSTRAINT "devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "captures" ADD CONSTRAINT "captures_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "captures" ADD CONSTRAINT "captures_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_logs" ADD CONSTRAINT "verification_logs_capture_id_fkey" FOREIGN KEY ("capture_id") REFERENCES "captures"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_items" ADD CONSTRAINT "moderation_items_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "moderation_items" ADD CONSTRAINT "moderation_items_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

