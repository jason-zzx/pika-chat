-- One-time snapshot of FAMILY_RULES (src/lib/image-capabilities.ts, 2026-11-27):
-- known image-generation families become image-only so the routing rule
-- (image without text) keeps them on the image path. Also executed by the
-- PostgreSQL importer, whose rows land after migrations ran.
UPDATE `provider_models`
SET `output_modalities` = '["image"]'
WHERE (
    `model_id` LIKE '%gpt-image%'
    OR `model_id` LIKE '%dall-e-2%'
    OR `model_id` LIKE '%dall-e-3%'
    OR `model_id` LIKE '%nanobanana%'
    OR `model_id` LIKE '%nano-banana%'
    OR (`model_id` LIKE '%gemini%' AND `model_id` LIKE '%image%')
    OR `model_id` LIKE '%seedream%'
    OR `model_id` LIKE '%qwen-image%'
    OR `model_id` LIKE '%wan2.%'
    OR `model_id` LIKE '%wanx%'
  )
  AND (
    `output_modalities` LIKE '%"image"%'
    OR `metadata_source` IS NULL
    OR `metadata_source` = 'default'
  );
