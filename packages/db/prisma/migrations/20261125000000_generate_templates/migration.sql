-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "template_id" TEXT;

-- CreateTable
CREATE TABLE "generate_templates" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "system_prompt" TEXT,
    "recommended_model" TEXT,
    "recommended_aspect_ratio" TEXT NOT NULL,
    "recommended_image_size" TEXT NOT NULL,
    "reference_image_slots" INTEGER NOT NULL DEFAULT 0,
    "required_reference_images" INTEGER NOT NULL DEFAULT 0,
    "hide_system_prompt" BOOLEAN NOT NULL DEFAULT true,
    "requires_reference_image" BOOLEAN NOT NULL DEFAULT false,
    "allow_user_prompt_input" BOOLEAN NOT NULL DEFAULT true,
    "lock_model" BOOLEAN NOT NULL DEFAULT false,
    "lock_aspect_ratio" BOOLEAN NOT NULL DEFAULT false,
    "lock_image_size" BOOLEAN NOT NULL DEFAULT false,
    "prompt_placeholder" TEXT,
    "cover_image" TEXT,
    "scope" TEXT NOT NULL DEFAULT 'system',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sort_weight" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generate_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generate_template_prompts" (
    "id" TEXT NOT NULL,
    "template_id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "sort_weight" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "generate_template_prompts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "generate_template_prompts_template_id_sort_weight_idx" ON "generate_template_prompts"("template_id", "sort_weight");

-- AddForeignKey
ALTER TABLE "generate_template_prompts" ADD CONSTRAINT "generate_template_prompts_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "generate_templates"("id") ON DELETE CASCADE ON UPDATE CASCADE;
