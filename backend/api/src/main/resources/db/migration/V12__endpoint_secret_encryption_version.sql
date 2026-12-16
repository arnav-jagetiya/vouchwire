-- Separate AES-GCM SecretCipher wrapping key version from per-endpoint rotation sequence.
-- Historical endpoint_secret rows (including pre-V12 rotated rows where key_version > 1) were all
-- encrypted using SecretCipher.CURRENT_KEY_VERSION = 1, so defaulting existing rows to 1 keeps all
-- persisted signing secrets decryptable while freeing key_version for monotonic per-endpoint sequence.
ALTER TABLE nexora.endpoint_secret
    ADD COLUMN encryption_key_version integer NOT NULL DEFAULT 1 CHECK (encryption_key_version > 0);

COMMENT ON COLUMN nexora.endpoint_secret.key_version
    IS 'Per-endpoint monotonic rotation sequence (1, 2, 3...) surfaced in secret metadata APIs.';

COMMENT ON COLUMN nexora.endpoint_secret.encryption_key_version
    IS 'AES-256-GCM SecretCipher key version used to seal nonce and ciphertext.';
