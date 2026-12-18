-- AlterTable
ALTER TABLE "workflows" ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "workflow_steps"
ADD COLUMN "input_slots" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN "hidden_reference_urls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "requires_special_handling" BOOLEAN NOT NULL DEFAULT false;
