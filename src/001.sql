CREATE TABLE IF NOT EXISTS exams (id text PRIMARY KEY, data jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS inbox (event uuid PRIMARY KEY, processed timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS history (
 seq bigserial PRIMARY KEY, run text NOT NULL, target text NOT NULL,
 event uuid UNIQUE NOT NULL, payload jsonb NOT NULL, sent boolean DEFAULT false
);
CREATE INDEX IF NOT EXISTS relay_pending ON history(seq) WHERE NOT sent;
