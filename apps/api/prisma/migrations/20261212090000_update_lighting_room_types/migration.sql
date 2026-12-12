INSERT INTO lighting_rules (room_type, lumen_per_m2, notes, updated_at)
SELECT 'nha-bep', lumen_per_m2, notes, now()
FROM lighting_rules
WHERE room_type = 'ban-an'
ON CONFLICT (room_type) DO NOTHING;

DELETE FROM lighting_rules
WHERE room_type IN ('ban-an', 'quan-ca-phe');
