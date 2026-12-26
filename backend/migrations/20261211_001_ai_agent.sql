-- ==========================================================================
-- คุณขวัญใจ: agent แบบ tool-calling + text-to-SQL
--
-- 1. pg_trgm + expression index สำหรับค้นชื่อคน/บริษัทแบบ fuzzy
-- 2. schema ai: view ที่ AI อ่านได้ (เห็นเฉพาะ column ที่เลือกไว้)
--    (ai/services/tools.py เรียก public.word_similarity: pg_trgm ต้องอยู่ใน public
--     ซึ่งเป็นค่าปกติของ CREATE EXTENSION)
-- 3. role ai_reader: อ่านได้เฉพาะ view ใน schema ai, read-only, มี timeout
--    รหัสผ่านไม่อยู่ในไฟล์นี้ - operator ตั้งด้วย scripts/setup_ai_reader.py
-- 4. chat_threads + chat_histories ใหม่ (ลบ chat_histories เดิมทิ้ง)

CREATE EXTENSION IF NOT EXISTS pg_trgm;

DO $mig$
DECLARE
    base TEXT := current_schema();
    ai   TEXT := CASE WHEN current_schema() = 'public' THEN 'ai' ELSE current_schema() || '_ai' END;
    trgm TEXT;
BEGIN
    SELECT n.nspname INTO trgm
    FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
    WHERE e.extname = 'pg_trgm';

    -- ── 1. ค้นชื่อ ─────────────────────────────────────────────────────────
    -- รวมชื่อหลายช่องเป็นข้อความเดียว ตัวพิมพ์เล็ก (array_to_string ข้าม NULL ให้เอง)
    -- ต้องเป็น IMMUTABLE จึงใช้ใน index ได้ ถ้าแก้ body ต้อง REINDEX 3 index นี้
    EXECUTE format($q$
        CREATE OR REPLACE FUNCTION %I.nl_search_text(parts text[])
        RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE
        AS $f$ SELECT lower(array_to_string(parts, ' ')) $f$
    $q$, base);

    EXECUTE format('CREATE INDEX IF NOT EXISTS idx_employees_search_trgm ON %1$I.employees
                    USING gin (%1$I.nl_search_text(ARRAY[name_th, name_en, nickname]) %2$I.gin_trgm_ops)', base, trgm);
    EXECUTE format('CREATE INDEX IF NOT EXISTS idx_companies_search_trgm ON %1$I.companies
                    USING gin (%1$I.nl_search_text(ARRAY[company_th, company_en] || aliases) %2$I.gin_trgm_ops)', base, trgm);
    EXECUTE format('CREATE INDEX IF NOT EXISTS idx_contacts_search_trgm ON %1$I.contacts
                    USING gin (%1$I.nl_search_text(ARRAY[name, nickname]) %2$I.gin_trgm_ops)', base, trgm);

    -- ── 2. view ───────────────────────────────────────────────────────────
    EXECUTE format('CREATE SCHEMA IF NOT EXISTS %I', ai);
    EXECUTE format('REVOKE ALL ON SCHEMA %I FROM PUBLIC', ai);
    -- notebook ต้นแบบอาจสร้าง view ชุดเดียวกันไว้แล้ว
    EXECUTE format('DROP VIEW IF EXISTS %1$I.companies, %1$I.people, %1$I.contacts, %1$I.mous, %1$I.notes', ai);

    EXECUTE format($v$
        CREATE VIEW %1$I.companies AS
        SELECT c.id AS company_id,
               c.company_th,
               c.company_en,
               c.aliases,
               %2$I.nl_search_text(ARRAY[c.company_th, c.company_en] || c.aliases) AS search_text
        FROM %2$I.companies c
    $v$, ai, base);

    -- ai.people รวมพนักงาน (employees) กับผู้ติดต่อ (contacts) ด้วย UNION ALL ให้
    -- search_person ค้นทั้งสองกลุ่มในครั้งเดียว PostgreSQL ส่งเงื่อนไขค้นชื่อลงไปใช้
    -- index ของแต่ละตารางเอง ตารางจริงยังแยกกันเหมือนเดิม
    --   person_type   'employee' = พนักงานของบริษัท / 'contact' = ผู้ติดต่อที่เชื่อมกับบริษัท
    --                 (อาจารย์ รุ่นพี่ ศิษย์เก่า ฯลฯ) ไม่ใช่พนักงาน
    --   employee_id   มีค่าเฉพาะพนักงาน (ใช้ join notes.employee_id) / contact_id เฉพาะผู้ติดต่อ
    --   name          ชื่อที่ใช้แสดง: พนักงาน = ชื่อไทย/อังกฤษ/ชื่อเล่น ตัวแรกที่มี, ผู้ติดต่อ = contacts.name
    --   name_th/en    มีเฉพาะพนักงาน (contacts มีชื่อช่องเดียว)
    --   job_title     ตำแหน่งงานของพนักงาน / contact_role บทบาทของผู้ติดต่อ
    --   search_text   expression เดียวกับ index ของแต่ละตาราง ห้ามแก้ให้ต่างกัน ไม่งั้น index ไม่ถูกใช้
    -- ไม่มี employees.user_id: AI ไม่จำเป็นต้องรู้ว่าพนักงานคนไหนผูกกับบัญชีผู้ใช้
    EXECUTE format($v$
        CREATE VIEW %1$I.people AS
        SELECT 'employee'::text                                   AS person_type,
               e.id                                               AS employee_id,
               NULL::bigint                                       AS contact_id,
               e.company_id,
               c.company_th,
               c.company_en,
               coalesce(e.name_th, e.name_en, e.nickname)         AS name,
               e.name_th,
               e.name_en,
               e.nickname,
               e.job_title,
               NULL::text                                         AS contact_role,
               e.phone,
               e.email,
               e.status,
               e.relevant,
               %2$I.nl_search_text(ARRAY[e.name_th, e.name_en, e.nickname]) AS search_text
        FROM %2$I.employees e
        JOIN %2$I.companies c ON c.id = e.company_id
        UNION ALL
        SELECT 'contact'::text,
               NULL::bigint,
               k.id,
               k.company_id,
               c.company_th,
               c.company_en,
               k.name,
               NULL::text,
               NULL::text,
               k.nickname,
               NULL::text,
               k.role,
               k.phone,
               k.email,
               k.status,
               NULL::text,
               %2$I.nl_search_text(ARRAY[k.name, k.nickname])
        FROM %2$I.contacts k
        JOIN %2$I.companies c ON c.id = k.company_id
    $v$, ai, base);

    EXECUTE format($v$
        CREATE VIEW %1$I.mous AS
        SELECT m.company_id,
               c.company_th,
               c.company_en,
               m.document_status,
               CASE m.document_status
                    WHEN 'under_revision_by_chula_legal_counsel' THEN 'แก้ไขที่นิติกรจุฬา'
                    WHEN 'under_review_by_company_legal_counsel' THEN 'นิติกรบริษัท'
                    WHEN 'authorization'                         THEN 'มอบอำนาจ'
                    WHEN 'awaiting_mou_signing'                  THEN 'รอลงนาม'
                    WHEN 'signed'                                THEN 'ลงนามแล้ว'
                    WHEN 'signed_at_university_level'            THEN 'ลงนามกับมหาวิทยาลัย'
                    WHEN 'signed_affiliated_company'             THEN 'ลงนามแล้ว (บ.ในเครือ)'
                    WHEN 'internal_chula_unit'                   THEN 'หน่วยงานจุฬาฯ'
                    WHEN 'declined_to_sign'                      THEN 'ปฏิเสธการลงนาม'
                    WHEN 'not_yet_signed'                        THEN 'ยังไม่ได้ลงนาม'
                    ELSE m.document_status
               END AS document_status_th,
               CASE WHEN m.is_authorized IS NULL THEN 'ไม่มีข้อมูล'
                    WHEN m.is_authorized THEN 'มอบอำนาจแล้ว'
                    ELSE 'ยังไม่มอบอำนาจ'
               END AS authorization_th,
               m.mou_template,
               m.legal_review_result, m.legal_review_date,
               m.pre_auth_approval_doc, m.pre_auth_approval_date,
               m.power_of_attorney_date,
               m.updated_at
        FROM %2$I.mous m
        JOIN %2$I.companies c ON c.id = m.company_id
    $v$, ai, base);

    EXECUTE format($v$
        CREATE VIEW %1$I.notes AS
        SELECT n.id AS note_id,
               n.company_id,
               c.company_th,
               c.company_en,
               n.employee_id,
               n.type, n.sentiment, n.source,
               n.academic_year, n.semester,
               n.content,
               n.created_at, n.updated_at
        FROM %2$I.notes n
        JOIN %2$I.companies c ON c.id = n.company_id
    $v$, ai, base);

    -- ── 3. role ai_reader ─────────────────────────────────────────────────
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_reader') THEN
        CREATE ROLE ai_reader LOGIN;
    END IF;
    -- ALTER ROLE ai_reader WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT
    --                           NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 5;
    ALTER ROLE ai_reader WITH LOGIN NOCREATEDB NOCREATEROLE NOINHERIT CONNECTION LIMIT 5;

    -- ล้างสิทธิ์เดิม (เผื่อเคยมีใคร grant ไว้) แล้วให้เท่าที่จำเป็น
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA %I FROM ai_reader', base);
    EXECUTE format('REVOKE ALL ON SCHEMA %I FROM ai_reader', base);
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO ai_reader', current_database());
    EXECUTE format('GRANT USAGE ON SCHEMA %I TO ai_reader', ai);
    EXECUTE format('GRANT SELECT ON ALL TABLES IN SCHEMA %I TO ai_reader', ai);
    EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA %I GRANT SELECT ON TABLES TO ai_reader', ai);

    -- ค่าตั้งต้นทุก session ของ role นี้
    ALTER ROLE ai_reader SET default_transaction_read_only = on;
    ALTER ROLE ai_reader SET statement_timeout = '5s';
    ALTER ROLE ai_reader SET idle_in_transaction_session_timeout = '15s';
    ALTER ROLE ai_reader SET lock_timeout = '2s';
    IF ai = 'ai' THEN
        ALTER ROLE ai_reader SET search_path = ai;
    END IF;
END
$mig$;


CREATE TABLE IF NOT EXISTS chat_threads (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title      TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_chat_threads_title_not_blank CHECK (btrim(title) <> '')
);
-- รายการแชทของ user เรียงล่าสุดก่อน
CREATE INDEX IF NOT EXISTS idx_chat_threads_user_updated ON chat_threads (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS chat_histories (
    id            BIGSERIAL PRIMARY KEY,
    thread_id     UUID   NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
    user_id       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role          TEXT   NOT NULL,
    message       TEXT   NOT NULL,
    status        TEXT   NOT NULL DEFAULT 'ok',
    input_tokens  INTEGER NULL,
    output_tokens INTEGER NULL,
    total_tokens  INTEGER NULL,
    model         TEXT    NULL,
    latency_ms    INTEGER NULL,
    tool_calls    JSONB   NULL,
    refs          JSONB   NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_chat_histories_role   CHECK (role IN ('user', 'ai')),
    CONSTRAINT ck_chat_histories_status CHECK (status IN ('ok', 'error')),
    CONSTRAINT ck_chat_histories_ai_only CHECK (
        role = 'ai' OR (total_tokens IS NULL AND tool_calls IS NULL AND refs IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_chat_histories_thread ON chat_histories (thread_id, id);                   -- โหลดประวัติของ thread ตามลำดับ
CREATE INDEX IF NOT EXISTS idx_chat_histories_user_created ON chat_histories (user_id, created_at DESC);  -- สรุป token ราย user
