CREATE TABLE IF NOT EXISTS candidates(
 id TEXT PRIMARY KEY, access_hash TEXT NOT NULL, name TEXT NOT NULL, district TEXT NOT NULL,
 preferences TEXT[] NOT NULL, accessibility INT NOT NULL CHECK(accessibility BETWEEN 0 AND 3),
 waived BOOLEAN NOT NULL DEFAULT FALSE, applied_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 dob DATE NOT NULL, exam TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS candidates_exam ON candidates(exam,applied_at,id);
CREATE TABLE IF NOT EXISTS payment_intents(
 candidate_id TEXT PRIMARY KEY REFERENCES candidates(id), reference UUID NOT NULL UNIQUE DEFAULT gen_random_uuid()
);
CREATE TABLE IF NOT EXISTS gateway_charges(
 reference UUID PRIMARY KEY REFERENCES payment_intents(reference), amount INT NOT NULL CHECK(amount=500)
);
CREATE TABLE IF NOT EXISTS exam_eligibility(
 candidate_id TEXT PRIMARY KEY REFERENCES candidates(id)
);
CREATE TABLE IF NOT EXISTS payments(
 id TEXT PRIMARY KEY, candidate_id TEXT NOT NULL REFERENCES candidates(id),
 gateway_reference TEXT NOT NULL UNIQUE, status TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS one_exam_fee_per_candidate ON payments(candidate_id) WHERE status='paid';
CREATE TABLE IF NOT EXISTS centres(
 exam TEXT NOT NULL, id TEXT NOT NULL, district TEXT NOT NULL,
 shift INT NOT NULL CHECK(shift BETWEEN 1 AND 3), PRIMARY KEY(exam,id,shift)
);
CREATE TABLE IF NOT EXISTS seats(
 exam TEXT NOT NULL, centre_id TEXT NOT NULL, shift INT NOT NULL, seat_no INT NOT NULL CHECK(seat_no>0),
 features INT NOT NULL CHECK(features BETWEEN 0 AND 3),
 PRIMARY KEY(exam,centre_id,shift,seat_no), FOREIGN KEY(exam,centre_id,shift) REFERENCES centres(exam,id,shift)
);
CREATE TABLE IF NOT EXISTS allocations(
 candidate_id TEXT PRIMARY KEY REFERENCES candidates(id), exam TEXT NOT NULL,
 centre_id TEXT NOT NULL, shift INT NOT NULL, seat_no INT NOT NULL,
 UNIQUE(exam,centre_id,shift,seat_no),
 FOREIGN KEY(exam,centre_id,shift,seat_no) REFERENCES seats(exam,centre_id,shift,seat_no)
);
CREATE TABLE IF NOT EXISTS jobs(
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload JSONB NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
 priority INT NOT NULL DEFAULT 0, available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 attempts INT NOT NULL DEFAULT 0, last_error TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_ready ON jobs(kind,priority DESC,available_at,id) WHERE status='queued';
CREATE TABLE IF NOT EXISTS cards(
 candidate_id TEXT PRIMARY KEY REFERENCES allocations(candidate_id), token UUID NOT NULL UNIQUE, object_key TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS card_crash_faults(
 candidate_id TEXT PRIMARY KEY REFERENCES allocations(candidate_id), fired BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE TABLE IF NOT EXISTS uploads(
 id TEXT PRIMARY KEY, exam TEXT NOT NULL, digest TEXT NOT NULL,
 bytes INT NOT NULL CHECK(bytes BETWEEN 1 AND 8388608), received INT NOT NULL DEFAULT 0, finished BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE TABLE IF NOT EXISTS upload_parts(
 upload_id TEXT NOT NULL REFERENCES uploads(id), offset_bytes INT NOT NULL, size_bytes INT NOT NULL,
 digest TEXT NOT NULL, object_key TEXT NOT NULL, PRIMARY KEY(upload_id,offset_bytes)
);
CREATE TABLE IF NOT EXISTS answer_sheets(
 candidate_id TEXT PRIMARY KEY REFERENCES allocations(candidate_id), exam TEXT NOT NULL,
 digest TEXT NOT NULL, object_key TEXT NOT NULL, answers JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS sheets_exam ON answer_sheets(exam,candidate_id);
CREATE TABLE IF NOT EXISTS answer_keys(
 exam TEXT NOT NULL, version INT NOT NULL, answers JSONB NOT NULL, reason TEXT NOT NULL,
 publish_at TIMESTAMPTZ, scored_at TIMESTAMPTZ, PRIMARY KEY(exam,version)
);
CREATE TABLE IF NOT EXISTS results(
 exam TEXT NOT NULL, version INT NOT NULL, candidate_id TEXT NOT NULL REFERENCES answer_sheets(candidate_id),
 raw NUMERIC NOT NULL, wrong INT NOT NULL, normalized NUMERIC, rank INT,
 marks JSONB NOT NULL, sheet_digest TEXT NOT NULL, PRIMARY KEY(exam,version,candidate_id),
 FOREIGN KEY(exam,version) REFERENCES answer_keys(exam,version)
);
CREATE INDEX IF NOT EXISTS results_candidate ON results(candidate_id,version DESC);
CREATE TABLE IF NOT EXISTS normalization(
 exam TEXT NOT NULL, version INT NOT NULL, shift INT NOT NULL, mean NUMERIC NOT NULL, sd NUMERIC NOT NULL,
 PRIMARY KEY(exam,version,shift), FOREIGN KEY(exam,version) REFERENCES answer_keys(exam,version)
);
CREATE TABLE IF NOT EXISTS outbox(
 id BIGSERIAL PRIMARY KEY, topic TEXT NOT NULL, payload JSONB NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
