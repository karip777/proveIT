-- Add depth / anti-recapture columns to captures table
ALTER TABLE "captures" ADD COLUMN "depth_capability" TEXT;
ALTER TABLE "captures" ADD COLUMN "depth_variance" REAL;
ALTER TABLE "captures" ADD COLUMN "flat_surface_ratio" REAL;
ALTER TABLE "captures" ADD COLUMN "screen_detected" BOOLEAN;
