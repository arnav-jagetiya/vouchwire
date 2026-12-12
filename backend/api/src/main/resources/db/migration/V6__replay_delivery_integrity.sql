-- V6: replay-compatible delivery uniqueness (M1) and tenant-composite idempotency
-- linkage (M2). Previously applied migrations V4/V5 are deliberately untouched.
--
-- M1: uq_delivery_once (event_id, endpoint_id) made the approved replay model
-- impossible, because a replay must create a NEW delivery for the same event and
-- endpoint. Replace it with two narrower guarantees:
--   * uq_delivery_original_once - partial unique index over original fanout only
--     (replay_of_delivery_id IS NULL), so ingestion can never persist two
--     originals for one (event, endpoint), including under concurrent fanout;
--   * uq_delivery_replay_child - unique index on the replay parent, so two
--     concurrent replays cannot both branch from the same delivery. Repeated
--     replays chain through the previous replay, preserving a single lineage.
--
-- M2: event_idempotency.event_id referenced event(id) without tenant scope.
-- Replace it with the composite (event_id, workspace_id, application_id) FK
-- that every sibling constraint already uses. MATCH SIMPLE leaves unclaimed
-- rows (event_id IS NULL) unaffected.

DROP INDEX IF EXISTS nexora.uq_delivery_once;

CREATE UNIQUE INDEX IF NOT EXISTS uq_delivery_original_once
    ON nexora.delivery (event_id, endpoint_id)
    WHERE replay_of_delivery_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_delivery_replay_child
    ON nexora.delivery (replay_of_delivery_id)
    WHERE replay_of_delivery_id IS NOT NULL;

ALTER TABLE nexora.event_idempotency
    DROP CONSTRAINT fk_event_idempotency_event;

ALTER TABLE nexora.event_idempotency
    ADD CONSTRAINT fk_event_idempotency_event
    FOREIGN KEY (event_id, workspace_id, application_id)
    REFERENCES nexora.event (id, workspace_id, application_id);