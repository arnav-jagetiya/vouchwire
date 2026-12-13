-- B0.3 claim/lease/reaper: append-only attempt history must be able to record
-- every event the approved contract lists for one ownership period.
--
-- V5 documents one row per claim (CLAIM_RESULT), one per final outcome
-- (SUCCEEDED / FAILED), one per abandoned lease (ABANDONED) and one per late
-- worker result (LATE_SEND). All of those rows belong to the same
-- (delivery_id, claim_version) ownership period and therefore share the same
-- attempt_number. uq_delivery_attempt_number (delivery_id, attempt_number)
-- made ABANDONED and LATE_SEND for that period impossible to coexist, so a
-- reaper/worker race could never preserve both facts.
--
-- Ownership-scoped uniqueness already exists as
-- uq_delivery_attempt_outcome (delivery_id, claim_version, outcome). It keeps
-- at most one row per outcome per ownership period, which is the guarantee the
-- history needs; the per-attempt number constraint is dropped so the documented
-- history is representable. Applied migrations V4/V5/V6 are untouched.

ALTER TABLE nexora.delivery_attempt
    DROP CONSTRAINT uq_delivery_attempt_number;
