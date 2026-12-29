CREATE TABLE IF NOT EXISTS rules_release (
    version integer PRIMARY KEY CHECK (version > 0),
    published_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS pack_release (
    pack_id uuid PRIMARY KEY,
    rules_version integer NOT NULL REFERENCES rules_release(version),
    locale text NOT NULL CHECK (locale IN ('id', 'en')),
    release_no integer NOT NULL CHECK (release_no > 0),
    artifact_sha256 bytea NOT NULL CHECK (octet_length(artifact_sha256) = 32),
    pair_count integer NOT NULL CHECK (pair_count > 0),
    active boolean NOT NULL DEFAULT false,
    published_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (rules_version, locale, release_no)
);
CREATE UNIQUE INDEX IF NOT EXISTS pack_one_active
    ON pack_release (rules_version, locale) WHERE active;
