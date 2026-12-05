-- DuoFrame schema. Only metadata is stored here: photo and strip binaries live in file storage
-- (duoframe.storage-dir) and are referenced by storage_key columns.

CREATE TABLE rooms (
    id                      BIGINT       NOT NULL AUTO_INCREMENT,
    code                    VARCHAR(8)   NOT NULL,
    status                  VARCHAR(24)  NOT NULL,
    revision                BIGINT       NOT NULL,
    strip_title             VARCHAR(40)  NULL,
    strip_date              DATE         NULL,
    strip_theme             VARCHAR(16)  NOT NULL,
    strip_layout            VARCHAR(16)  NOT NULL,
    strip_filter            VARCHAR(16)  NOT NULL,
    settings_revision       INT          NOT NULL,
    settings_updated_by     VARCHAR(8)   NULL,
    strip_rendered_revision INT          NULL,
    strip_storage_key       VARCHAR(255) NULL,
    strip_width             INT          NULL,
    strip_height            INT          NULL,
    strip_bytes             BIGINT       NULL,
    strip_updated_at        DATETIME(6)  NULL,
    created_at              DATETIME(6)  NOT NULL,
    updated_at              DATETIME(6)  NOT NULL,
    completed_at            DATETIME(6)  NULL,
    CONSTRAINT pk_rooms PRIMARY KEY (id),
    CONSTRAINT uk_rooms_code UNIQUE (code)
);

CREATE INDEX idx_rooms_updated_at ON rooms (updated_at);

CREATE TABLE participants (
    id           BIGINT      NOT NULL AUTO_INCREMENT,
    room_id      BIGINT      NOT NULL,
    role         VARCHAR(8)  NOT NULL,
    display_name VARCHAR(24) NOT NULL,
    token_hash   VARCHAR(64) NOT NULL,
    joined_at    DATETIME(6) NOT NULL,
    last_seen_at DATETIME(6) NULL,
    submitted_at DATETIME(6) NULL,
    CONSTRAINT pk_participants PRIMARY KEY (id),
    CONSTRAINT uk_participants_room_role UNIQUE (room_id, role),
    CONSTRAINT uk_participants_token UNIQUE (token_hash),
    CONSTRAINT fk_participants_room FOREIGN KEY (room_id) REFERENCES rooms (id) ON DELETE CASCADE
);

CREATE TABLE photos (
    id             BIGINT       NOT NULL AUTO_INCREMENT,
    participant_id BIGINT       NOT NULL,
    slot           INT          NOT NULL,
    revision       INT          NOT NULL,
    storage_key    VARCHAR(255) NOT NULL,
    content_type   VARCHAR(32)  NOT NULL,
    content_hash   VARCHAR(64)  NOT NULL,
    size_bytes     BIGINT       NOT NULL,
    width          INT          NOT NULL,
    height         INT          NOT NULL,
    created_at     DATETIME(6)  NOT NULL,
    updated_at     DATETIME(6)  NOT NULL,
    CONSTRAINT pk_photos PRIMARY KEY (id),
    CONSTRAINT uk_photos_participant_slot UNIQUE (participant_id, slot),
    CONSTRAINT fk_photos_participant FOREIGN KEY (participant_id) REFERENCES participants (id) ON DELETE CASCADE
);
