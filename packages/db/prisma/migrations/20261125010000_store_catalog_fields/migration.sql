-- AlterTable
ALTER TABLE "store_products" ADD COLUMN     "base_asset_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "pro_asset_count" INTEGER NOT NULL DEFAULT 0;
